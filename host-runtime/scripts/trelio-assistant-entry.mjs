#!/usr/bin/env node
import { maintainAssistantHostHealth, maintainAssistantCodexUsage } from './trelio-assistant-codex.mjs';
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { resolveHostRuntimeLoader, prepareHostRuntimeUpgrade } from './trelio-host-runtime-recovery.mjs';
// Internal source-tree harness compatibility only, not a model capability or
// an environment switch. An older signed worker must not silently ignore its
// trusted JS callbacks and reopen the production journal during QA acceptance.
export const ASSISTANT_MAINTAINER_QA_COMPOSITION_VERSION=1;
import { requireTrelioComponentVersions } from './trelio-component-versions.mjs';
import path from 'node:path';
import fs from 'node:fs/promises';
import { ASSISTANT_MCP_TOOLS, ASSISTANT_MCP_READ_TOOLS, ASSISTANT_COMPANY_CONTEXT_READ_TOOLS, assistantUsesCompanyRead, assistantCompletesAcceptedMaterial, AssistantTransportError, assistantSetupRecovery, assistantTaskStorageDirectory, ASSISTANT_SOURCE_ACCOUNT_ERROR_CODES, ASSISTANT_SOURCE_MONITOR_ERROR_CODES,assistantSkillReadNeedsSetup,assistantMcpCallProfile,completeAssistantSourceIntakeDelivery,assistantSourceIntakeEnvelope,assertAssistantTelegramHistoryDescriptor,
  validateAssistantEncryptedInspection, supportsAssistantManagedContent, parseAssistantSourceReadReference, isAssistantStructuralResultRetraction, assistantRegistryDocumentReadSelection, normalizeAssistantSkillConsentParameters,normalizeAssistantSkillAccountSetupFields,normalizeAssistantSkillAccountSetupParameters,normalizeAssistantSkillAccountSetupPlan, assistantNeutralPrivateMetadata, assistantNeutralPrivateInput, assistantNeutralCompanySecret,projectAssistantSetupCompanies,assistantCompanyContextReadRefusalCode,assistantSecretListMetadataArguments,normalizeAssistantPrivateBrowserArguments,isAssistantBrowserPlanInputError } from './trelio-assistant-transport.mjs';
import { StringDecoder } from 'node:string_decoder';
import { PROCESS_DIAGNOSTIC_CODES } from './trelio-process-diagnostics.mjs';
import { isDirectModuleInvocation, sameLocalPath } from './trelio-local-path.mjs';
import { createAssistantSetup, createAssistantWindowsBackground, createAssistantWindowsBackgroundRecovery, maintainAssistantBackgroundRecovery, validateAssistantBackgroundRecoveryObservation } from './trelio-assistant-setup.mjs';
import { CODEX_UPDATE_INTERVAL, maintainAssistantCodexDesktop, downloadCodexDesktop, runAssistantWindowsCodexUpdate } from './trelio-assistant-setup.mjs';
import { AGENT_REPLY_LANGUAGE_RULE, startLoadedCodexPluginPreservation, TrelioApiError, formatBridgeCommandError, assistantSkillGuideSelection, assistantSkillActionWithoutGuidePart, projectAssistantSkillGuideResult } from './trelio-workspace.mjs';
import { bridgeHttpDiagnosticCode } from './trelio-bridge-http-diagnostics.mjs';
import { bindAssistantTaskSkillArtifact, bindAssistantTaskSkillRead, matchesAssistantTaskSkillArtifact, matchesAssistantTaskSkillRead } from './trelio-skill-secret-setup.mjs';
import { validateAssistantWorkspaceCheckpoint, validateAssistantIntermediateDraft,
  validateAssistantLocalDraftFiles } from './trelio-assistant-inbox.mjs';
import { workspaceParallelDirectory, workspaceRecoveryDirectory } from './trelio-workspace-directory.mjs';
import { isAssistantMaterialTargetRefusal, assistantSkillCatalogueDirectory, loadAssistantDeviceCredential, hydrateAssistantEncryptedSkill,
  readAssistantEncryptedSnapshotBundle, projectAssistantSourceAccounts, assistantMaxChatUrl, isAssistantScopedHttpFailureCode } from './trelio-assistant-transport.mjs';
import { parseAccountCommand, SkillAccountError, SkillAccountCommandError } from './trelio-skill-accounts.mjs';
import { parseVisualSkillOutput, visualMcpResult, visualStatus, VISUAL_RESULT_KIND, BROWSER_FILE_KIND } from './trelio-visual-result.mjs';
import { readSkillSecretSetupCommand, deliverSkillSetupEnvironment } from './trelio-skill-secret-setup.mjs';
import { browserControllerEnabled, browserProfileFailure, parseBrowserControllerArguments, runBrowserControllerCommand } from './trelio-browser-session.mjs';
import { isSecretBrowserFillReason, SecretBrowserFillError } from './trelio-secret-browser.mjs';

const isSecretBrowserPreflightRefusal = (error) => error instanceof SecretBrowserFillError
  && error.preflight === true && isSecretBrowserFillReason(error.reasonCode);
const secretBrowserPreflightFailure = 'SECRET_BROWSER_PREFLIGHT_FAILED';

/** Ordinary owner-chat skill admission belongs to this SAME signed entry.
 * Keep its implementation inside the existing module: one extra payload file
 * would exceed the frozen 100-file package ceiling. The closure isolates its
 * pure argument/schema helpers from task/source parsers; execution still reuses
 * canonical catalogue, signature, account, process and protected-form engines. */
export const { ASSISTANT_SKILL_TOOLS, ASSISTANT_SKILL_FAILURE_CODES, assistantLocalSkillAdmission, assistantLocalSkillArguments, executeAssistantLocalSkillTool, createAssistantLocalSkillHook, withAssistantLocalSkillProfile } = (() => {
  const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
  const SKILL=/^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
  const PREFIX='/api/digital-assistants/runtime/source-skills/skills';
  const SETUP_HEADER='x-trelio-assistant-local-skill-setup';
  const object=v=>v&&Object.getPrototypeOf(v)===Object.prototype;
  const fail=(code='ASSISTANT_LOCAL_SKILL_SETUP_CHANGED')=>{throw Object.assign(new Error(code),{code});};
  const id=v=>{if(!UUID.test(v??''))fail('ASSISTANT_SETUP_INVALID_INPUT');return v.toLowerCase();};
  const schema=properties=>({type:'object',properties,required:Object.keys(properties),additionalProperties:false});
  const nullableId={anyOf:[{type:'string',pattern:UUID.source},{type:'null'}]};
  const skill={type:'string',pattern:SKILL.source,maxLength:120};
  // Reuse the canonical native source projector rather than copying its DTO
  // grammar or echoing unbounded native metadata. A saved setting never upgrades
  // executionVerified; a bad/lost response is recovered through its SAME intent.
  const backgroundResult=(value,args,identity,companyId)=>{
    if(!object(value)||typeof value.backgroundEnabled!=='boolean'||value.executionVerified!==false
      ||value.configurationChangedSinceApply!==undefined&&typeof value.configurationChangedSinceApply!=='boolean')fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
    const source=value.source===null?null:projectAssistantSourceAccounts({schemaVersion:1,companyId,
      assistantUserId:identity.assistantId,deviceId:identity.deviceId,sources:[value.source]},
      {assistantId:identity.assistantId,deviceId:identity.deviceId,companyId})[0];
    if(source&&(source.localAccountId!==args.parameters.localAccountId||source.skillId!==args.skillId
      ||source.projectId!==args.projectId||(source.maxChatUrl??null)!==args.parameters.maxChatUrl)
      ||value.backgroundEnabled!==(source?.state==='active'))fail('ASSISTANT_TRANSPORT_INVALID_RESPONSE');
    return {source,backgroundEnabled:value.backgroundEnabled,executionVerified:false,
      ...(value.configurationChangedSinceApply!==undefined?{configurationChangedSinceApply:value.configurationChangedSinceApply}:{})};
  };
  // Closed shared-controller refusals may reach the model; private owner files,
  // input data and arbitrary provider exceptions may not become diagnostics.
  const ASSISTANT_SKILL_FAILURE_CODES=Object.freeze(['BROWSER_CONTROLLER_ARGUMENTS_INVALID','BROWSER_CONTROLLER_POLICY_INVALID',
    'BROWSER_CONTROLLER_BINDING_REQUIRED','BROWSER_CONTROLLER_SESSION_UNAVAILABLE','BROWSER_CONTROLLER_STORAGE_UNSAFE',
    'BROWSER_CONTROLLER_TRANSPORT_UNKNOWN','BROWSER_CONTROLLER_COMMAND_DENIED']);
  // Declare admission next to the exact command. Discovery projects only the
  // public schema. Being listed in the catalogue never grants admission.
  const skillTools=[
    {name:'list_assistant_skills',admission:'device',description:'Read the complete enabled Fippo company/project skill catalogue in this ordinary chat, without a task or Run. This is the skill inventory, unlike the three Telegram/email/MAX background-source setup tools. Use companyId:null for native company selection; paginate while hasMore. Set skillId for the exact published instructions/connection guidance before setup. Do this before searching for a separate plugin. No credentials or provider execution.',
      inputSchema:schema({companyId:nullableId,projectId:nullableId,skillId:{anyOf:[skill,{type:'null'}]},
        offset:{type:'integer',minimum:0,maximum:10000},limit:{type:'integer',minimum:1,maximum:50}}),annotations:{readOnlyHint:true,idempotentHint:true}},
    {name:'use_assistant_skill',admission:'owner_chat',description:'Use or configure an enabled skill in this ordinary owner chat without a task or Run. Read its exact list_assistant_skills instructions first and pass skill.currentReleaseId as releaseId. Uses the SAME signed package, commands, account selector and protected forms as human users; no assistant-specific setup declaration is required. For run, parameters.arguments is the literal argv, including ordinary account list/create/--local-account. Human credentials stay in the protected form. set_background enables/disables automatic checking of one EXISTING bound Telegram/email/MAX account in this exact company/project only on the user’s direct command: pass its exact localAccountId, enabled, maxChatUrl:null for the whole account and userExplicitlyRequestedChange:true. It preserves login/session/checkpoints and grants no new owner-task intake. It saves desired configuration; executionVerified:false is not proof of successful polling. Remote operations retain SAME connect/doctor/call and exact write approval; doctor_remote accepts parameters.schemaToolName. Reuse clientRequestId after uncertainty; never replay an attempted command. Background task/intake tools retain independent restrictions.',
      inputSchema:schema({companyId:nullableId,projectId:nullableId,skillId:skill,releaseId:nullableId,clientRequestId:{type:'string',pattern:UUID.source},
        operation:{type:'string',enum:['run','connect_remote','doctor_remote','call_remote','set_background']},
        parameters:{anyOf:[schema({arguments:{type:'array',minItems:1,maxItems:128,items:{type:'string',maxLength:16384}}}),
          {type:'object',properties:{},additionalProperties:false},schema({schemaToolName:{type:'string',minLength:1,maxLength:200}}),
          schema({toolName:{type:'string',minLength:1,maxLength:200},arguments:{type:'object'}}),
          schema({localAccountId:{type:'string',pattern:UUID.source},enabled:{type:'boolean'},
            maxChatUrl:{anyOf:[{type:'string',pattern:'^https://web\\.max\\.ru/-?(0|[1-9][0-9]{0,18})$'},{type:'null'}]},
            userExplicitlyRequestedChange:{const:true}})]}}),annotations:{idempotentHint:false}},
  ];
  const assistantLocalSkillAdmission=name=>skillTools.find(tool=>tool.name===name)?.admission;
  const ASSISTANT_SKILL_TOOLS=Object.freeze(skillTools.map(({admission,...schema})=>schema));
  const assistantLocalSkillArguments=(name,input)=>{
    // Both trusted Codex routes add the SAME proof after the model authors
    // a call. It is intentionally absent from public tool schemas. Local
    // framing precedes private I/O; native shared signature/nonce validation is
    // authoritative and never trusts model-supplied observation or scope flags.
    let runtimeSessionProof;
    if(assistantLocalSkillAdmission(name)==='owner_chat'&&object(input)&&Object.hasOwn(input,'runtimeSessionProof')){
      ({runtimeSessionProof,...input}=input);
      if(!object(runtimeSessionProof)||Object.keys(runtimeSessionProof).sort().join(',')!=='issuedAt,nonce,runtimeSessionId,schemaVersion,signature'
        ||runtimeSessionProof.schemaVersion!==1||!UUID.test(runtimeSessionProof.runtimeSessionId??'')||!UUID.test(runtimeSessionProof.nonce??'')
        ||typeof runtimeSessionProof.issuedAt!=='string'||runtimeSessionProof.issuedAt.length>64||!Number.isFinite(Date.parse(runtimeSessionProof.issuedAt))
        ||typeof runtimeSessionProof.signature!=='string'||!/^[A-Za-z0-9_-]{40,160}$/u.test(runtimeSessionProof.signature))fail('ASSISTANT_SETUP_INVALID_INPUT');
    }
    const expected=name==='list_assistant_skills'?'companyId,limit,offset,projectId,skillId'
      :name==='use_assistant_skill'?'clientRequestId,companyId,operation,parameters,projectId,releaseId,skillId':null;
    if(!expected||!object(input)||Object.keys(input).sort().join(',')!==expected)fail('ASSISTANT_SETUP_INVALID_INPUT');
    const result={...input,companyId:input.companyId===null?null:id(input.companyId),projectId:input.projectId===null?null:id(input.projectId)};
    if(input.skillId!==null&&(typeof input.skillId!=='string'||input.skillId.length>120||!SKILL.test(input.skillId)))fail('ASSISTANT_SETUP_INVALID_INPUT');
    if(name==='list_assistant_skills'){
      if(!Number.isSafeInteger(input.offset)||input.offset<0||input.offset>10000||!Number.isSafeInteger(input.limit)||input.limit<1||input.limit>50)fail('ASSISTANT_SETUP_INVALID_INPUT');
    }else{
      result.clientRequestId=id(input.clientRequestId);
      result.releaseId=input.releaseId===null?null:id(input.releaseId);
      if(input.skillId===null||!object(input.parameters))fail('ASSISTANT_SETUP_INVALID_INPUT');
      const keys=Object.keys(input.parameters).sort().join(',');
      if(input.operation==='run'){
        const args=input.parameters.arguments;
        if(keys!=='arguments'||!Array.isArray(args)||!args.length||args.length>128
          ||args.some(value=>typeof value!=='string'||value.length>16384||value.includes('\0')))
          fail('ASSISTANT_SETUP_INVALID_INPUT');
      }else if(input.operation==='set_background'){
        const p=input.parameters;
        if(keys!=='enabled,localAccountId,maxChatUrl,userExplicitlyRequestedChange'
          ||!['telegram-mtproto','email-imap-smtp','max-web'].includes(input.skillId)
          ||typeof p.enabled!=='boolean'||p.userExplicitlyRequestedChange!==true)fail('ASSISTANT_SETUP_INVALID_INPUT');
        result.parameters={...p,localAccountId:id(p.localAccountId)};
        if(p.maxChatUrl!==null&&(input.skillId!=='max-web'||!assistantMaxChatUrl(p.maxChatUrl)))fail('ASSISTANT_SETUP_INVALID_INPUT');
      }else if(input.operation==='doctor_remote'){
        if(keys&&(keys!=='schemaToolName'||typeof input.parameters.schemaToolName!=='string'
          ||!input.parameters.schemaToolName.length||input.parameters.schemaToolName.length>200))fail('ASSISTANT_SETUP_INVALID_INPUT');
      }else if(input.operation==='connect_remote'){
        if(keys)fail('ASSISTANT_SETUP_INVALID_INPUT');
      }else if(input.operation==='call_remote'){
        if(keys!=='arguments,toolName'||typeof input.parameters.toolName!=='string'||!input.parameters.toolName.length
          ||input.parameters.toolName.length>200||!object(input.parameters.arguments))fail('ASSISTANT_SETUP_INVALID_INPUT');
      }else fail('ASSISTANT_SETUP_INVALID_INPUT');
      if(Buffer.byteLength(JSON.stringify(input.parameters))>65536)fail('ASSISTANT_SETUP_INVALID_INPUT');
    }
    return {...result,...(runtimeSessionProof?{runtimeSessionProof}:{})};
  };

  /** Ordinary-chat observation reuses the SAME session/key/refresh/proof engine
   * as tasks, with its own device-bound slot in the EXISTING OS private store.
   * No fake task/pass, human journal, model-selected identity or new hook trust. */
  const createAssistantLocalSkillHook=({identity,host,store,client,common,observe=null,observationSource='codex_hook',lock=null,now=Date.now})=>async (event,toolName='use_assistant_skill')=>{
    if(!UUID.test(event?.session_id??''))fail('ASSISTANT_HOOK_SESSION_REQUIRED');
    let supplied,input;
    if(event.hook_event_name==='PreToolUse'){
      if(!object(event.tool_input))fail('ASSISTANT_SETUP_INVALID_INPUT');
      supplied={...event.tool_input};delete supplied.runtimeSessionProof;
      input=assistantLocalSkillArguments(toolName,supplied);
    }
    // Catalogue/ordinary request workers must not load the hook observer/key
    // lifecycle just to list two schemas or forward a closed failure frame.
    // Lazy loading stays inside the hook's ORIGINAL private-session deadline.
    const [{ensureObservedAssistantSession},{detectAgentRuntimeAttestation},
      {buildRuntimeSessionProof,withRuntimeStateLock},{assertRuntimeHookBudget,runtimeHookSignal}]=await Promise.all([
        import('./trelio-assistant-hook.mjs'),import('./trelio-runtime-attestation.mjs'),
        import('./trelio-runtime-session.mjs'),import('./trelio-hook-private-session.mjs')]);
    const threadId=event.session_id.toLowerCase(),slot={origin:identity.origin,kind:'local_runtime',id:threadId,deviceId:identity.deviceId};
    const changesPolling=input?.operation==='set_background';
    if(input){
      // Only this observed automated chat is ineligible for ordinary setup.
      // The server also checks provisioned and historical chat provenance at
      // the intent boundary. A different live chat is free to use its skills.
      const active=await host.readActivePass();
      if(active&&(changesPolling||active.threadId===threadId))fail('ASSISTANT_LOCAL_SETUP_TASK_ACTIVE');
    }
    const config=host.configurationDirectory??(common??await import('./trelio-workspace.mjs')).resolveWorkspaceBridgeConfigDirectory();
    return (lock??withRuntimeStateLock)(path.join(config,'digital-assistants','runtime-locks',`local-${threadId}.json`),async()=>{
      assertRuntimeHookBudget();
      const record=await store.get(slot);
      if(record&&(record.schemaVersion!==1||record.assistantId!==identity.assistantId||record.deviceId!==identity.deviceId
        ||record.threadId!==threadId||!UUID.test(record.companyId??'')||record.projectId!==null&&!UUID.test(record.projectId??'')))fail('ASSISTANT_HOOK_STATE_INVALID');
      if(event.hook_event_name==='SessionEnd'){
        if(record?.state?.runtimeSessionId&&!record.ended){
          await store.put(slot,{...record,ended:true});
          await withAssistantLocalSkillProfile({identity,host,store,client,common,companyId:record.companyId,signal:runtimeHookSignal(),configure:true},
            context=>context.requestJson('/runtime/end',{companyId:record.companyId,projectId:record.projectId,runtimeSessionId:record.state.runtimeSessionId}));
        }
        return {};
      }
      if(event.hook_event_name!=='PreToolUse')return {};
      let companyId=input.companyId;
      if(companyId===null){
        const companies=projectAssistantSetupCompanies(await client.companies(runtimeHookSignal()));
        // The actual tool returns the ordinary company-selection result; no
        // runtime observation or provider/account invocation occurs yet.
        if(companies.length!==1)return {};
        companyId=companies[0].companyId;
      }
      const observation=await(observe??detectAgentRuntimeAttestation)({hookInput:event});assertRuntimeHookBudget();
      if(observation?.schemaVersion!==1||observation.clientFamily!=='codex'||observation.source!==observationSource
        ||observation.evidenceLevel!=='local_observed'||!observation.modelId)fail('ASSISTANT_HOOK_OBSERVATION_REQUIRED');
      const state=await ensureObservedAssistantSession({record,slot,store,observation,now,
        binding:{schemaVersion:1,assistantId:identity.assistantId,deviceId:identity.deviceId,threadId,companyId,projectId:input.projectId},
        register:fields=>withAssistantLocalSkillProfile({identity,host,store,client,common,companyId,signal:runtimeHookSignal(),configure:true,changesPolling},
          context=>context.requestJson('/runtime/register',{companyId,projectId:input.projectId,clientSessionId:threadId,...fields})),
        validateRegistered:value=>value.companyId===companyId&&value.projectId===input.projectId&&value.conversation?.conversationId===threadId});
      return {hookSpecificOutput:{hookEventName:'PreToolUse',permissionDecision:'allow',updatedInput:{...supplied,
        runtimeSessionProof:buildRuntimeSessionProof({state,toolName,now:new Date(now())})}}};
    });
  };

  /** Only exact native setup endpoints can receive the private credential. The
   * opaque token is unusable by the human path, and the closed async profile is
   * tombstoned when the invocation ends. No profile/cache/secret import occurs.
   * Every native resolve/package/consent repeats the device/intent/ACL checks. */
  const withAssistantLocalSkillProfile=async({identity,host,store,client,companyId,signal,configure=false,changesPolling=false,common},action)=>{
    common??=await import('./trelio-workspace.mjs');
    const origin=new URL(identity.origin).origin;
    if(origin!==identity.origin||!identity.origin.startsWith('https:')||!UUID.test(identity.assistantId??'')||!UUID.test(identity.deviceId??''))fail();
    companyId=id(companyId);
    const expected={schemaVersion:1,...identity},token=Object.freeze(Object.create(null));
    const budget=AbortSignal.timeout(configure?600000:45000);
    signal=signal?AbortSignal.any([signal,budget]):budget;
    let plan=null,attemptId=null,execution=null,processUsed=false,companySlug=null,fingerprint=null;
    const assertCurrent=async()=>{
      signal.throwIfAborted();
      const current=await host.readIdentity();
      if(!current||['schemaVersion','origin','assistantId','deviceId'].some(key=>current[key]!==expected[key])
        ||changesPolling&&await host.readActivePass())fail('ASSISTANT_LOCAL_SETUP_TASK_ACTIVE');
      signal.throwIfAborted();
    };
    await assertCurrent();
    const binding=()=>({companyId,requestId:plan.requestId,...(attemptId?{attemptId}:{})});
    const requestJson=async(suffix,body)=>{
      const response=await common.request(origin,token,PREFIX+suffix,{method:'POST',signal,headers:{'content-type':'application/json'},body:JSON.stringify(body)});
      const bytes=await common.readBoundedResponseBuffer(response,3*1024*1024,'Assistant skill setup');
      try{return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}finally{bytes.fill(0);}
    };
    const openCompany=async company=>{
      if(company.id!==companyId||typeof company.slug!=='string')fail();
      companySlug=company.slug;
      return common.ensureCompanyEncryptionContext({origin,token,company:{id:companyId,slug:companySlug},collectEncryptionKey:async()=>fail('ASSISTANT_SOURCE_ENCRYPTION_UNAVAILABLE')});
    };
    const hydrateRuntime=async raw=>hydrateAssistantEncryptedSkill({raw,bundle:raw.assistantEncryption,common,origin,token,companyId,
      assistantId:identity.assistantId,fingerprint,openCompany,assertCurrent,signal,taskRuntimeMetadata:true});
    const hydrateSnapshot=async value=>{
      const bundle=value?.managedEncryptedContent;
      if(!bundle)return value;
      if(bundle.companyId!==companyId||bundle.schemaVersion!==1||!object(bundle.context)||!Array.isArray(bundle.encryptedPayloads)
        ||bundle.encryptedPayloads.length>250||!fingerprint)fail();
      const companies=await client.companies(signal),selected=companies.find(row=>row.companyId===companyId);
      if(!selected?.companySlug)fail();
      const opened=await openCompany({id:companyId,slug:selected.companySlug});
      if(opened.runtime.viewer?.userId!==identity.assistantId||opened.runtime.device?.id!==bundle.recipientDeviceId
        ||opened.runtime.envelope?.id!==bundle.envelopeId||opened.runtime.scope?.id!==bundle.scopeId
        ||opened.runtime.scope?.epoch!==bundle.scopeEpoch||opened.runtime.device?.fingerprint!==fingerprint)fail();
      const {payloads}=readAssistantEncryptedSnapshotBundle({schemaVersion:1,context:bundle.context,encryptedPayloads:bundle.encryptedPayloads},opened,companyId);
      const hydrated=await common.hydrateAgentCompanyEncryptedJson({value:bundle.context,origin,token,companyEncryption:opened,signal,
        resolvePayloads:async ids=>{if(ids.some(id=>!payloads.has(id)))fail();return {payloads:ids.map(id=>payloads.get(id))};}});
      await assertCurrent();return hydrated;
    };
    const begin=async commandId=>{
      await assertCurrent();if(!plan||processUsed||plan.sourceBackground)fail();
      // One native receipt covers one invocation. Account changes, local provider
      // commands and Remote MCP use this SAME pre-dispatch fence. A lost reply
      // never reopens the invocation, even though its actual outcome is unknown.
      processUsed=true;
      const begun=await requestJson('/begin',{companyId,clientRequestId:plan.requestId,commandId});
      if(begun.state!=='attempted'||begun.requestId!==plan.requestId||!UUID.test(begun.attemptId??''))fail();
      attemptId=begun.attemptId;await assertCurrent();
    };
    const nativeFence=async()=>{
      await assertCurrent();if(!plan)fail();
      const response=await common.request(origin,token,'/api/agent-workspaces/bridge-compatibility',{signal});
      const bytes=await common.readBoundedResponseBuffer(response,512*1024,'Assistant interactive skill fence');
      bytes.fill(0);await assertCurrent();
    };
    const profile={kind:'digital_assistant',interactiveLocal:true,companyEncryptionUserId:identity.assistantId,
      async requireToken(requestOrigin){if(requestOrigin!==origin)fail();await assertCurrent();return token;},
      async resolveCompanyEncryptionDevice({origin:requestedOrigin,companyId:requestedCompany}){
        if(requestedOrigin!==origin||requestedCompany!==companyId)fail();
        const {resolveAssistantCompanyEncryptionDevice}=await import('./trelio-assistant-private.mjs');
        const device=await resolveAssistantCompanyEncryptionDevice({identity:expected,companyId,store,assertCurrent,allowCreate:false,
          lockDirectory:path.join(host.configurationDirectory??common.resolveWorkspaceBridgeConfigDirectory(),'digital-assistants','encryption-locks')});
        if(device.fingerprint!==fingerprint)fail();return device;
      },
      async prepareRequest({origin:requestedOrigin,token:supplied,pathname,options,buildHeaders}){
        if(requestedOrigin!==origin||supplied!==token)fail('ASSISTANT_WORKSPACE_ORIGIN_DENIED');
        const url=new URL(pathname,origin),method=String(options.method??'GET').toUpperCase();
        if(url.origin!==origin||url.hash)fail('ASSISTANT_WORKSPACE_ORIGIN_DENIED');
        let body;if(method==='POST'){try{body=JSON.parse(options.body);}catch{fail('ASSISTANT_SETUP_INVALID_INPUT');}}
        const metadata=method==='POST'&&['/read','/prepare','/begin','/background','/runtime/register','/runtime/end'].some(suffix=>url.pathname===PREFIX+suffix)&&!url.search;
        if(metadata){
          if(!object(body)||body.companyId!==companyId||!configure&&url.pathname!==PREFIX+'/read')fail();
          if(url.pathname===PREFIX+'/background'&&(!plan?.sourceBackground||processUsed||body.clientRequestId!==plan.requestId))fail();
        }else if(method==='GET'&&url.pathname==='/api/agent-workspaces/encryption/runtime'&&options.body===undefined){
          if(!companySlug||url.searchParams.get('companySlug')!==companySlug
            ||[...url.searchParams.keys()].some(key=>!['companySlug','fingerprint'].includes(key))
            ||url.searchParams.has('fingerprint')&&url.searchParams.get('fingerprint')!==fingerprint)fail();
          url.pathname='/api/digital-assistants/runtime/encryption/runtime';
        }else{
          if(!plan||!configure)fail();
          if(method==='GET'&&url.pathname==='/api/agent-workspaces/bridge-compatibility'&&!url.search&&options.body===undefined)
            url.pathname=PREFIX+'/compatibility';
          else{
            const runtime=method==='POST'&&!url.search&&['/api/agent-skills/runtime/resolve','/api/agent-skills/runtime/device-consents',
              '/api/agent-skills/runtime/setup-secret','/api/agent-skills/remote-mcp/resolve'].includes(url.pathname);
            if(url.pathname==='/api/agent-skills/runtime/setup-secret'&&(!attemptId||body?.runtimeSessionId!==plan.runtimeSessionId))fail();
            const packageRead=method==='GET'&&url.pathname==='/api/agent-skills/runtime/package'&&options.body===undefined;
            if(packageRead&&([...url.searchParams.keys()].some(key=>!['companyId','projectId','skillId','expectedReleaseId','artifactId'].includes(key))
              ||new Set(url.searchParams.keys()).size!==[...url.searchParams.keys()].length))fail('ASSISTANT_WORKSPACE_ORIGIN_DENIED');
            const selected=runtime?body:packageRead?Object.fromEntries(url.searchParams):null;
            if(!selected||selected.companyId!==companyId||(selected.projectId??null)!==plan.projectId
              ||selected.skillId!==plan.skillId||selected.expectedReleaseId!==plan.releaseId)fail('ASSISTANT_WORKSPACE_ORIGIN_DENIED');
          }
        }
        await assertCurrent();const headers=buildHeaders(null,options.headers??{});
        for(const key of ['cookie','cookie2','proxy-authorization','x-trelio-assistant-pass','x-trelio-assistant-proof',
          'x-trelio-assistant-source-encryption-fingerprint',SETUP_HEADER])headers.delete(key);
        if(plan)headers.set(SETUP_HEADER,JSON.stringify(binding()));
        fingerprint=null;
        const stored=await store.get({origin,kind:'company_encryption',id:companyId,deviceId:identity.deviceId});
        if(stored?.assistantId===identity.assistantId&&stored.deviceId===identity.deviceId&&stored.companyId===companyId
          &&/^[A-Za-z0-9_-]{40,128}$/u.test(stored.record?.fingerprint??'')){
          fingerprint=stored.record.fingerprint;headers.set('x-trelio-assistant-source-encryption-fingerprint',fingerprint);
        }
        headers.set('x-trelio-assistant-encryption-protocol','1');
        headers.set('authorization',`Bearer ${await loadAssistantDeviceCredential({...identity,store})}`);
        await assertCurrent();return {url,headers,options:{redirect:'error',credentials:'omit',cache:'no-store',signal}};
      },
      hydrateSkillRuntimeResolution:hydrateRuntime,
      async resolveSkillCatalogueDirectory(directory){await assertCurrent();return assistantSkillCatalogueDirectory(host.configurationDirectory??directory,identity);},
      async resolveSkillRuntimeChat(){await assertCurrent();if(!plan)fail();return plan.requestId;},
      remoteMcpCredentialNamespace:`assistant:${identity.assistantId}:${identity.deviceId}`,
      resolveRemoteMcpCredentialDirectory(selected,directory){
        if(!plan||selected.companyId!==companyId||selected.skillId!==plan.skillId||(selected.projectId??null)!==plan.projectId)fail();
        return path.join(assistantSkillCatalogueDirectory(host.configurationDirectory??directory,identity),selected.skillId,id(companyId),id(selected.memberId));
      },
      assertRemoteMcpCurrent:nativeFence,
      async authorizeAccountCreation(selected,context){
        await assertCurrent();
        if(!plan||processUsed||!['create','update','unbind','default','remove'].includes(selected.operation)||context.companyId!==companyId
          ||(context.projectId??null)!==plan.projectId||context.skillId!==plan.skillId||context.memberId!==plan.memberId
          ||JSON.stringify(selected)!==JSON.stringify(execution?.accountCommand))fail();
        await begin('account-change');return selected.operation==='create'?{creationRequestId:plan.requestId}:{mutationRequestId:plan.requestId};
      },
      async authorizeAccountRemovalCommand({artifact,executionContext,runtimeArguments}){
        // Removal keeps the ordinary signed erasure receipt. It spends the SAME
        // account intent above, rather than opening a second provider attempt.
        if(!processUsed||!attemptId||execution?.accountCommand?.operation!=='remove'
          ||executionContext.account?.id!==execution.accountCommand.id||artifact.id!==execution.artifact.id
          ||artifact.packageSha256!==execution.artifact.packageSha256||executionContext.releaseId!==plan.releaseId
          ||executionContext.localIdentity?.memberId!==plan.memberId
          ||JSON.stringify(runtimeArguments)!=='["__trelio_account_remove"]')fail();
        await nativeFence();
      },
      async authorizeInteractiveSkillCommand({artifact,executionContext,runtimeArguments}){
        await assertCurrent();
        if(processUsed||artifact.id!==execution?.artifact.id||artifact.packageSha256!==execution.artifact.packageSha256
          ||executionContext.releaseId!==plan.releaseId||executionContext.localIdentity?.memberId!==plan.memberId
          ||JSON.stringify(runtimeArguments)!==JSON.stringify(execution.runtimeArguments))fail();
        await begin('skill-run');return 600000;
      },
      async assertInteractiveSkillCurrent(){if(!processUsed||!attemptId)fail();await nativeFence();},
    };
    return common.withWorkspaceExecutionProfile(profile,()=>action({common,profile,token,origin,signal,assertCurrent,requestJson,hydrateSnapshot,hydrateRuntime,
      setPlan:value=>{if(plan||!object(value)||value.companyId!==companyId||value.deviceId!==identity.deviceId||!UUID.test(value.requestId??'')||value.state!=='prepared')fail();plan=value;},
      setExecution:value=>{execution=value;},beginRemote:()=>begin('remote-operation'),nativeFence}));
  };

  const executeAssistantLocalSkillTool=async(name,raw,{identity,host,store,client,signal,common}={})=>{
    const args=assistantLocalSkillArguments(name,raw);
    const admission=assistantLocalSkillAdmission(name);
    let companyId=args.companyId;
    if(companyId===null){
      const companies=projectAssistantSetupCompanies(await client.companies(signal));
      if(companies.length!==1)return {state:companies.length?'company_selection_required':'company_unavailable',companies};
      companyId=companies[0].companyId;
    }
    return withAssistantLocalSkillProfile({identity,host,store,client,companyId,signal,common,
      configure:admission==='owner_chat',changesPolling:args.operation==='set_background'},async context=>{
      const {requestJson,hydrateSnapshot,common,token,origin,signal}=context;
      const detail=await hydrateSnapshot(await requestJson('/read',{companyId,projectId:args.projectId,
        ...(args.skillId?{skillId:args.skillId}:{}),offset:args.offset??0,limit:args.limit??25}));
      if(admission==='device')return detail;
      if(!detail.skill?.runtimeRelease&&!detail.skill?.remoteMcp)return {content:[{type:'text',text:JSON.stringify({state:'instruction_only',taskRequired:false,instructions:detail})}]};
      if(!args.runtimeSessionProof)fail('ASSISTANT_HOOK_OBSERVATION_REQUIRED');
      if(!args.releaseId)fail('AGENT_SKILL_RELEASE_CHANGED');
      const plan=await requestJson('/prepare',{companyId,projectId:args.projectId,skillId:args.skillId,clientRequestId:args.clientRequestId,
        expectedReleaseId:args.releaseId,runtimeSessionProof:args.runtimeSessionProof,
        ...(args.operation==='set_background'?{sourceBackground:args.parameters}:{})});
      if(plan.reconcileOnly||plan.state!=='prepared')return plan.backgroundResult&&args.operation==='set_background'
        ?{...backgroundResult(plan.backgroundResult,args,identity,companyId),replayed:true,replayAllowed:false}
        :{state:'attempt_already_recorded',loginVerified:false,replayAllowed:false};
      if(!plan.releaseId)fail('ASSISTANT_SKILL_OPERATION_UNAVAILABLE');
      if(plan.releaseId!==args.releaseId||detail.skill.currentReleaseId!==args.releaseId)
        return {content:[{type:'text',text:JSON.stringify({state:'skill_release_changed',instructions:detail})}]};
      if(args.operation==='set_background'&&(!plan.sourceBackground
        ||Object.keys(args.parameters).some(key=>plan.sourceBackground[key]!==args.parameters[key])))fail('ASSISTANT_LOCAL_SKILL_SETUP_CHANGED');
      if(args.operation!=='set_background'&&plan.sourceBackground)fail('ASSISTANT_LOCAL_SKILL_SETUP_CHANGED');
      context.setPlan(plan);
      if(!['run','set_background'].includes(args.operation)){
        if(!detail.skill?.remoteMcp)fail('ASSISTANT_SKILL_OPERATION_UNAVAILABLE');
        await context.beginRemote();
        const {executeRemoteMcpTool}=await import('./trelio-remote-mcp.mjs');
        const operation={connect_remote:'connect_remote_agent_skill',doctor_remote:'doctor_remote_agent_skill',call_remote:'call_remote_agent_skill_tool'}[args.operation];
        return executeRemoteMcpTool(origin,operation,{companyId,projectId:args.projectId,skillId:args.skillId,releaseId:plan.releaseId,...args.parameters},{signal});
      }
      if(detail.skill?.remoteMcp)fail('ASSISTANT_SKILL_OPERATION_UNAVAILABLE');
      const response=await common.resolveAgentSkillRuntimeWithDeviceConsent({origin,token,companyId,projectId:args.projectId,
        skillId:args.skillId,releaseId:plan.releaseId},{prepareEncryptedConsentFn:value=>common.prepareEncryptedAgentSkillDeviceConsent({...value,hydrateRuntime:context.hydrateRuntime})});
      const hydrated=await context.hydrateRuntime(await response.json());
      const resolution=common.normalizeResolvedSkillRuntimeArtifact(hydrated.rawResolution);
      const materialized=await common.materializeResolvedAgentSkillRuntime({origin,token,resolution,companyEncryption:hydrated.companyEncryption,
        requestOptions:{signal,maximumErrorResponseBytes:16384}});
      const executionContext={origin,companyId,projectId:args.projectId,skillId:args.skillId,releaseId:plan.releaseId,runtimeSessionId:plan.runtimeSessionId,
        localIdentity:resolution.localIdentity,companyConnection:resolution.companyConnection};
      // The ordinary host parser/catalogue chooses accounts. A provider without
      // local-accounts-v1 needs no artificial account or assistant-only manifest.
      // Managed storage remains separate from the logged-in human's sessions.
      // Background configuration selects the SAME exact bound account, but
      // never executes a provider command, login, account mutation or secret
      // recipe. Signed materialization and native config/recipient fences still
      // precede catalogue access; no model-selected filesystem/session path.
      const background=args.operation==='set_background';
      let runtimeArguments=background?['--local-account',args.parameters.localAccountId]:args.parameters.arguments,accountOutput;
      context.setExecution({artifact:materialized.artifact,accountCommand:parseAccountCommand(runtimeArguments)});
      if(materialized.artifact.parsedPackage.capabilities.includes('local-accounts-v1')){
        const account=await common.prepareSkillAccount({origin,artifact:materialized.artifact,runtimeDirectory:materialized.runtimeDirectory,executionContext,
          runtimeArguments,output:value=>{accountOutput=value;}});
        if(account.handled){await context.nativeFence();return {content:[{type:'text',text:JSON.stringify(accountOutput)}],structuredContent:accountOutput};}
        executionContext.account=account.account;runtimeArguments=account.runtimeArguments;
      }
      if(background){
        if(!plan.sourceBackground||executionContext.account?.id!==args.parameters.localAccountId
          ||!materialized.artifact.parsedPackage.capabilities.includes('local-accounts-v1'))fail('ASSISTANT_SKILL_OPERATION_UNAVAILABLE');
        await context.nativeFence();
        const result=await requestJson('/background',{companyId,clientRequestId:plan.requestId});
        return {...backgroundResult(result,args,identity,companyId),replayed:false};
      }
      context.setExecution({artifact:materialized.artifact,runtimeArguments});
      const controller=parseBrowserControllerArguments(runtimeArguments);
      if(controller){
        if(!browserControllerEnabled(materialized.artifact.parsedPackage))fail('BROWSER_CONTROLLER_COMMAND_DENIED');
        // The ordinary controller validates its original session/account/release
        // binding and owns its lease/input/receipt. Do not send this host command
        // to the provider parser or mint an assistant-specific browser session.
        await context.beginRemote();await context.nativeFence();
        const result=await runBrowserControllerCommand({command:controller,environment:common.buildAgentSkillRuntimeEnvironment({
          artifact:materialized.artifact,runtimeDirectory:materialized.runtimeDirectory,executionContext})});
        await context.nativeFence();return {content:[{type:'text',text:JSON.stringify(result)}],structuredContent:result};
      }
      const secretSetup=readSkillSecretSetupCommand(materialized.artifact.parsedPackage,runtimeArguments);
      // The ordinary signed-Secret service is plain-only. Refuse locally BEFORE
      // deriving/sending a hash of hydrated company config, not after native HTTP.
      if(secretSetup&&hydrated.companyEncryption)fail('AGENT_SKILL_SETUP_PROTECTION_UNSUPPORTED');
      const result=await common.runMaterializedAgentSkill({artifact:materialized.artifact,runtimeDirectory:materialized.runtimeDirectory,executionContext,
        runtimeArguments,captureOutput:true,captureMode:'assistant_interactive',timeoutMs:600000,signal,
        ...(secretSetup?{prepareSetupEnvironment:()=>deliverSkillSetupEnvironment({request:common.request,origin,token,command:secretSetup,
          resolution,companyId,projectId:args.projectId,skillId:args.skillId,releaseId:plan.releaseId,runtimeSessionId:plan.runtimeSessionId})}:{})});
      await context.nativeFence();
      if(secretSetup)return {content:[{type:'text',text:JSON.stringify({state:'command_completed',verificationRequired:true})}]};
      // Use the SAME closed visual/text decoder as ordinary skill_run. Manual
      // input has no screenshot/field values; saved_unverified stays unverified.
      const visual=parseVisualSkillOutput(result.stdout);
      if(visual)return visualMcpResult(visual);
      if(Buffer.byteLength(result.stdout)>40000)fail('TRELIO_SKILL_RUNTIME_OUTPUT_LIMIT');
      return {content:[{type:'text',text:result.stdout}]};
    });
  };

  return { ASSISTANT_SKILL_TOOLS, ASSISTANT_SKILL_FAILURE_CODES, assistantLocalSkillAdmission, assistantLocalSkillArguments, executeAssistantLocalSkillTool, createAssistantLocalSkillHook, withAssistantLocalSkillProfile };
})();

const UUID = '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$';
const enrollment = { type: 'string', pattern: UUID };
const schema = properties => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
// Returned by the CURRENT signed worker, not captured by the long-lived stdio
// facade. A runtime update can expose this tool through the existing list-change
// mechanism without a plugin/Codex restart or duplicating the stable setup ABI.
export const ASSISTANT_LOCAL_CONNECTION_TOOL=Object.freeze({name:'prepare_assistant_local_connection',
  description:'Start connection setup in this visible Desktop chat before choosing polling in Fippo. Use companyId:null when unknown: the sole native company is selected automatically; multiple companies return choices without creating an account. get_assistant_status also lists company IDs/slugs. Never ask the human to find an internal ID or use browser/human OAuth for company discovery. Then use the returned setup tool and human-only protected login form. Reuse clientRequestId after lost preparation; never repeat uncertain login. No import, polling, sending, intake or readiness claim.',
  inputSchema:schema({companyId:{anyOf:[enrollment,{type:'null'}]},skillId:{type:'string',enum:['telegram-mtproto','email-imap-smtp','max-web']},clientRequestId:enrollment}),annotations:{idempotentHint:true}});
export const ASSISTANT_SOURCE_SETUP_TOOL=Object.freeze({name:'prepare_assistant_source_account',
  description:'With sourceId=null list owner-configured source refs for one company. With an exact sourceId prepare only its owner-requested empty local account through the common signed loader/catalogue. No login, old-account bind/import, secrets, polling or readiness claim.',
  inputSchema:schema({companyId:enrollment,sourceId:{anyOf:[enrollment,{type:'null'}]}}),annotations:{idempotentHint:true}});
export const ASSISTANT_EMAIL_SETUP_TOOL=Object.freeze({name:'configure_assistant_email_source',
  description:'Open the existing protected local email configuration form only for an exact native owner-enabled source. The human enters and saves credentials in that form on this device. No terminal/chat values, old human account import, automatic login, sending or readiness claim. Do not repeat after an uncertain result.',
  inputSchema:schema({companyId:enrollment,sourceId:enrollment}),annotations:{idempotentHint:false}});
export const ASSISTANT_EMAIL_VERIFY_TOOL=Object.freeze({name:'verify_assistant_email_source',
  description:'After saved configuration, verify one exact owner-configured email source with the SAME passive signed reader. Reads INBOX metadata only; does not open a form, change configuration/cursor/queue/read-state, test SMTP or prove background scheduling. A failure never permits repeating setup.',
  inputSchema:schema({companyId:enrollment,sourceId:enrollment}),annotations:{readOnlyHint:true,idempotentHint:true}});
export const ASSISTANT_TELEGRAM_SETUP_TOOL=Object.freeze({name:'configure_assistant_telegram_source',
  description:'Open the existing protected Telegram QR/2FA login page on this device only for an exact native owner-enabled source. The human scans/enters factors there. No terminal/chat credentials, human session import, automatic login, sending, owner identity proof or background readiness. Never repeat an uncertain login.',
  inputSchema:schema({companyId:enrollment,sourceId:enrollment}),annotations:{idempotentHint:false}});
export const ASSISTANT_MAX_SETUP_TOOL=Object.freeze({name:'configure_assistant_max_source',
  description:'Open the existing protected MAX login window on this device only for an exact native owner-enabled source. The human logs in there and closes it. Handoff is not authentication: use the separate fresh verify tool next, never automatically repeat login. No credentials, session import, owner proof or background readiness.',
  inputSchema:schema({companyId:enrollment,sourceId:enrollment}),annotations:{idempotentHint:false}});
export const ASSISTANT_MAX_VERIFY_TOOL=Object.freeze({name:'verify_assistant_max_source',
  description:'After the MAX local login handoff, run one fresh native structural home probe for the same owner-enabled source. Does not reopen login, read message bodies, register streams, advance queues, ACK messages or prove owner identity/background readiness.',
  inputSchema:schema({companyId:enrollment,sourceId:enrollment}),annotations:{readOnlyHint:true,idempotentHint:true}});
export const ASSISTANT_ENCRYPTION_SETUP_TOOL=Object.freeze({name:'prepare_assistant_company_encryption',
  description:'Prepare this managed device for one exact encrypted company through the SAME native registration and local key-opening workflow. The company owner separately grants access. Only an opened recipient key and successful TRELIOE1 round-trip return key_verified; no task/source execution or business-readiness claim. Private material stays in the existing OS store or process memory. After an uncertain result read back the same identity; never reset or replace it.',
  inputSchema:schema({companyId:enrollment,companySlug:{type:'string',minLength:1,maxLength:120}}),annotations:{idempotentHint:true}});
const sourceTools=[ASSISTANT_SOURCE_SETUP_TOOL,ASSISTANT_EMAIL_SETUP_TOOL,ASSISTANT_EMAIL_VERIFY_TOOL,
  ASSISTANT_TELEGRAM_SETUP_TOOL,ASSISTANT_MAX_SETUP_TOOL,ASSISTANT_MAX_VERIFY_TOOL];
const sourceToolNames=()=>sourceTools.map(tool=>tool.name);
const deviceSetupTools=[ASSISTANT_LOCAL_CONNECTION_TOOL,...sourceTools,ASSISTANT_ENCRYPTION_SETUP_TOOL];
const hostSetupTools=[...deviceSetupTools,...ASSISTANT_SKILL_TOOLS];
const hostSetupToolNames=()=>hostSetupTools.map(tool=>tool.name);
const interactiveSourceTool=name=>[ASSISTANT_EMAIL_SETUP_TOOL.name,ASSISTANT_TELEGRAM_SETUP_TOOL.name,ASSISTANT_MAX_SETUP_TOOL.name].includes(name);
const interactiveAssistantTool=name=>interactiveSourceTool(name)||name==='connect_remote_agent_skill'||assistantLocalSkillAdmission(name)==='owner_chat';
const sourceSetupArguments=args=>{
  if(!args || Object.getPrototypeOf(args)!==Object.prototype || Object.keys(args).sort().join(',')!=='companyId,sourceId'
    || !new RegExp(UUID,'u').test(args.companyId??'') || args.sourceId!==null&&!new RegExp(UUID,'u').test(args.sourceId??''))
    throw Object.assign(new Error(),{code:'ASSISTANT_SETUP_INVALID_INPUT'});
  return {companyId:args.companyId,sourceId:args.sourceId};
};

// Owner UI navigation is deterministic runtime metadata, not something the
// model should reconstruct from usernames, remembered UUIDs or a task pass.
// IDs come only from the current paired client and exact native source scope;
// this link grants nothing and never claims that polling actually succeeded.
const assistantSourceSettings = (identity,companyId,sourceId,skillId) => {
  const label={'telegram-mtproto':'Telegram','email-imap-smtp':'Почта','max-web':'MAX'}[skillId];
  if(!label||![identity?.assistantId,companyId,sourceId].every(value=>new RegExp(UUID,'u').test(value??'')))return {};
  const url=new URL('/profile/',identity.origin);
  if(url.protocol!=='https:')fail('ASSISTANT_HOST_STATE_INVALID');
  url.searchParams.set('assistantSources',identity.assistantId);
  url.searchParams.set('sourceCompany',companyId);url.searchParams.set('source',sourceId);url.hash='account-assistants';
  return {sourceLabel:`${label} · ${sourceId.slice(-8)}`,settingsUrl:url.href};
};
export const assistantWorkerToolCatalogue=tools=>{
  if(!Array.isArray(tools)||tools.some(tool=>hostSetupToolNames().includes(tool?.name)))
    throw Object.assign(new Error(),{code:'ASSISTANT_MCP_INVALID_RESPONSE'});
  return [...tools,...hostSetupTools];
};
export const ASSISTANT_SETUP_TOOLS = Object.freeze([
  { name: 'begin_assistant_setup', description: 'Begin protected computer enrollment using the owner-provided locator. Returns a pairing code for review on the owner device, never credentials.',
    inputSchema: schema({ enrollmentId: enrollment, deviceName: { type: 'string', minLength: 1, maxLength: 120 } }) },
  { name: 'finish_assistant_setup', description: 'Check owner approval and complete the one-use protected exchange. A lost exchange requires a new enrollment; never blindly retry it.',
    inputSchema: schema({ enrollmentId: enrollment }) },
  { name: 'get_assistant_setup_status', description: 'Read local setup state and, for a paired device, verify live server contact. Does not imply task execution or background service readiness.',
    inputSchema: schema({ enrollmentId: enrollment }), annotations: { readOnlyHint: true, idempotentHint: true } },
  { name: 'install_assistant_background', description: 'Register the paired assistant supervisor for this Windows user at sign-in. Requires an explicit setup request. No automatic logon, saved password, elevation or readiness assertion. autoUpdatePlugin opts into model-free plugin maintenance and a graceful idle Desktop restart; set it only when the human explicitly requests that setup policy. Official signed Windows Desktop updates are enabled by default for new and existing paired assistants, only at the same safe idle boundary. autoUpdateCodex optionally overrides that device policy; omission preserves an explicit owner opt-out and requires no enabling step. Standalone CLI updates are excluded. Changed hooks remain human-reviewed. Does not start it now.',
    inputSchema: {type:'object',properties:{autoUpdatePlugin:{type:'boolean'},autoUpdateCodex:{type:'boolean'}},required:[],additionalProperties:false}, annotations: { idempotentHint: true } },
  { name: 'get_assistant_background_status', description: 'Read back this paired Windows user\'s exact Task Scheduler registration and OS running state, plus a content-free dispatch diagnostic. Missing company model or reasoning is a configuration block, even with no queued events. Unknown is not idle. Does not prove delivery or business readiness.',
    inputSchema: schema({}), annotations: { readOnlyHint: true, idempotentHint: true } },
  { name: 'start_assistant_background', description: 'Start the exact registered paired Windows supervisor after setup. Reuses an already running instance. Native task/pass/owner/model/hook admission still gates every business action; registration or OS running state is not a successful pilot.',
    inputSchema: schema({}), annotations: { idempotentHint: true } },
]);
const backgroundTools = { install_assistant_background: 'install', get_assistant_background_status: 'status', start_assistant_background: 'start' };
const codes = new Set(ASSISTANT_SETUP_TOOLS.map(tool => tool.name));
// Both Codex ingress routes use the same dispatch policy. The direct host
// catalogue also contains protected commands, so it cannot be an exemption.
const assistantMcpAdmission=name=>assistantLocalSkillAdmission(name)
  ?? (codes.has(name)||deviceSetupTools.some(tool=>tool.name===name)||name==='get_assistant_status'?'device':'task');
// One closed vocabulary for BOTH producer and consumer of the private request
// frame. A producer-approved TRELIO/Workspace/lease/provider refusal is still a
// refusal after the native pipe, not malformed JSON or a new recovery grant.
// Auth provenance is validated separately; a bare auth code never supplies it.
const assistantFailureCode = code => typeof code==='string' && (assistantHealthFailure({code})
  || ASSISTANT_SKILL_FAILURE_CODES.includes(code)
  || ['AGENT_RUNTIME_POLICY_NOT_SATISFIED','AGENT_SKILL_RELEASE_CHANGED','AGENT_SKILL_SETUP_PROTECTION_UNSUPPORTED'].includes(code)
  || ASSISTANT_SOURCE_ACCOUNT_ERROR_CODES.includes(code) || PROCESS_DIAGNOSTIC_CODES.includes(code)
  || ASSISTANT_SOURCE_MONITOR_ERROR_CODES.includes(code)
  // Numeric tails are limited to the SAME reviewed HTTP buckets, never an
  // arbitrary server/provider code containing digits or a serialized status.
  || isAssistantScopedHttpFailureCode(code)
  || /^(?:REMOTE_MCP_|ASSISTANT_|DIGITAL_ASSISTANTS_|TRELIO_|LOCAL_WORKSPACE_|RUN_|LEASE_|STALE_)[A-Z_]{1,100}$/u.test(code));
const safeError = error => assistantFailureCode(error?.code) ? error.code : 'ASSISTANT_SETUP_UNAVAILABLE';

/** The ordinary account parser already owns safe, static syntax recovery. Do
 * not collapse its missing revision/name into an unavailable setup service:
 * that prevents the model from correcting a command before any account write.
 * Only genuine common-host error instances use this projection. A provider or
 * HTTP lookalike cannot supply its own details/argv through a matching code.
 * Keep the global assistant/private-pipe failure vocabulary unchanged. */
const localSkillAccountFailure = error => {
  if (error instanceof SkillAccountCommandError)
    return JSON.parse(formatBridgeCommandError(error));
  if (error instanceof SkillAccountError && ['ACCOUNT_SETUP_REQUIRED','ACCOUNT_SELECTION_REQUIRED',
    'ACCOUNT_SELECTOR_INVALID','ACCOUNT_NOT_FOUND','ACCOUNT_NOT_BOUND','ACCOUNT_CATALOGUE_CONFLICT'].includes(error.code))
    return {code:error.code,details:{operation:'account_command',...parseAccountCommand(['account','help']).help}};
  return null;
};

export const callAssistantSetupTool = async (setup, name, args) => {
  if (!codes.has(name)) throw Object.assign(new Error(), { code: 'ASSISTANT_CAPABILITY_UNAVAILABLE' });
  if (Object.hasOwn(backgroundTools, name)) {
    if (!args || Object.getPrototypeOf(args) !== Object.prototype
      ||Object.keys(args).some(key=>name!=='install_assistant_background'||!['autoUpdatePlugin','autoUpdateCodex'].includes(key))
      ||['autoUpdatePlugin','autoUpdateCodex'].some(key=>Object.hasOwn(args,key)&&typeof args[key]!=='boolean')) {
      throw Object.assign(new Error(), { code: 'ASSISTANT_SETUP_INVALID_INPUT' });
    }
    return setup.background(backgroundTools[name],args);
  }
  const expected = name === 'begin_assistant_setup' ? ['enrollmentId', 'deviceName'] : ['enrollmentId'];
  if (!args || Object.getPrototypeOf(args) !== Object.prototype
    || Object.keys(args).length !== expected.length || Object.keys(args).some(key => !expected.includes(key))
    || typeof args.enrollmentId !== 'string' || !new RegExp(UUID, 'u').test(args.enrollmentId)
    || (name === 'begin_assistant_setup' && (typeof args.deviceName !== 'string'
      || !args.deviceName.trim() || args.deviceName.length > 120 || /[\x00-\x1f\x7f]/u.test(args.deviceName)))) {
    throw Object.assign(new Error(), { code: 'ASSISTANT_SETUP_INVALID_INPUT' });
  }
  if (name === 'begin_assistant_setup') return setup.begin(args.enrollmentId, args.deviceName);
  if (name === 'finish_assistant_setup') return setup.finish(args.enrollmentId);
  return setup.status(args.enrollmentId);
};

/** This profile never imports/starts the human local MCP, reads its OAuth, or
 * migrates Codex configuration. Setup primitives load only for an actual
 * setup call; paired schema discovery uses the separate protected read adapter. */
export const createProductionAssistantSetup = async ({expectedOrigin='https://trelio.ru',configurationDirectory,createBackground=createProductionAssistantBackground}={}) => {
  const [{ createAssistantPrivateStore }, { createAssistantHttp }, common, { withPrivateProcessSession }, { createAssistantHostState }] = await Promise.all([
    import('./trelio-assistant-private.mjs'), import('./trelio-assistant-transport.mjs'), import('./trelio-workspace.mjs'),
    import('./trelio-hook-private-session.mjs'), import('./trelio-assistant-hook.mjs'),
  ]);
  const origin = expectedOrigin;
  const config=configurationDirectory??common.resolveWorkspaceBridgeConfigDirectory();
  if(!path.isAbsolute(config))fail('ASSISTANT_HOST_STATE_INVALID');
  const store = createAssistantPrivateStore({ directory: path.join(config, 'digital-assistants', 'credentials') });
  const hostState = createAssistantHostState({ directory: path.join(config, 'digital-assistants'), store });
  const replacement=async()=>{
    const implementation=await import('./trelio-assistant-setup.mjs');
    if(typeof implementation.createAssistantWindowsBackgroundReplacement!=='function')fail('ASSISTANT_BACKGROUND_UNAVAILABLE');
    return implementation.createAssistantWindowsBackgroundReplacement({expectedOrigin:origin,readIdentity:hostState.readIdentity});
  };
  const setup = createAssistantSetup({ origin, store, host:hostState,http:createAssistantHttp({origin}),
    withLock:hostState.withSetupLock,
    backgroundReplacement:{inspect:async previous=>(await replacement()).inspect(previous),
      remove:async(previous,snapshot)=>(await replacement()).remove(previous,snapshot)} });
  // As in the common bridge, share one native worker only inside this tool
  // invocation. A long-lived MCP must not retain its ACL results or pipes.
  return { ...Object.fromEntries(Object.entries(setup).map(([name, action]) => [name,
    (...args) => withPrivateProcessSession(async () => {
      return action(...args);
    })])), background: async (operation,options) => (await createBackground())(operation,options) };
};

/** OS registration is composed only after an explicit setup call, never from
 * schema discovery or a task pass. The machine identity is the protected local
 * pairing; the model cannot choose a principal, executable or assistant UUID. */
export const createProductionAssistantBackground = async ({environment=process.env,context=productionContext,
  createBackground=createAssistantWindowsBackground}={}) => {
  const {isCodexAssistantStandaloneShell}=await import('./trelio-workspace.mjs');
  const standalone=isCodexAssistantStandaloneShell(environment);
  const signal = AbortSignal.timeout(45_000);
  const manage=createBackground({
    signal,environment,
    prepareDependencies:standalone?null:({identity})=>prepareAssistantHookComponentBootstrap({signal,expectedIdentity:identity}),
    readIdentity: () => context(client => client.identity, { signal }),
    setPluginUpdates:standalone?null:(enabled,identity,registration)=>context((_client,host)=>host.withSetupLock(()=>host.setPluginUpdatesEnabled(enabled,identity,registration)),{signal}),
    setCodexUpdates:(enabled,identity)=>context((_client,host)=>host.withSetupLock(()=>host.setCodexUpdatesEnabled(enabled,identity)),{signal}),
    verifyContact: () => context(client => client.heartbeat(), { signal }),
    readDispatchStatus: ({signal:diagnosticSignal}) => readProductionAssistantDispatchStatus({signal:diagnosticSignal}),
    readMaintenanceStatus:({signal:diagnosticSignal})=>context(async(_client,host)=>{
      const enabled=!standalone&&await host.readPluginUpdatesEnabled();
      const record=standalone?null:await host.readPluginUpdate();
      const codex=await host.readCodexUpdate();
      return {enabled,stage:record?.stage??'not_checked',lastCheckedVersion:record?.targetVersion??null,
        hookReviewRequired:record?.stage==='hook_review',codexUpdates:{enabled:await host.readCodexUpdatesEnabled(),
          stage:codex?.phase??'not_checked',lastCheckedVersion:codex?.targetVersion??null}};
    },{signal:diagnosticSignal}),
  });
  if(!standalone)return manage;
  return (operation,options)=>{
    // Older setup cards can still supply the retired plugin option. The same
    // scheduler registration honors its Codex update choice without invoking
    // the plugin installer or carrying an old journal into readiness.
    if(operation!=='install'||!options||!Object.hasOwn(options,'autoUpdatePlugin'))return manage(operation,options);
    const policy={...options};
    delete policy.autoUpdatePlugin;
    return manage(operation,policy);
  };
};

/** Migrate the paired device using the common Codex config transaction and
 * the existing Windows scheduler handoff. The old parent can also use the
 * newly configured direct server, so a failed handoff does not strand tasks.
 */
export const migrateProductionAssistantToStandaloneMcp = async ({
  environment=process.env,context=productionContext,createHost=createAssistantRuntimeHost,
}={}) => {
  if(process.platform!=='win32')fail('ASSISTANT_BACKGROUND_PLATFORM_UNSUPPORTED');
  const signal=AbortSignal.timeout(90_000);
  const runtime=await createHost();
  try {
    return await runtime.coordinator.maintainPluginAtIdleBoundary(guard=>context(async(client,host)=>host.withSetupLock(async()=>{
      const common=await import('./trelio-workspace.mjs');
      const {configureCodexStandaloneMcp,resolveCodexConfigPath}=await import('./trelio-codex-routing.mjs');
      const standalone=common.isCodexAssistantStandaloneShell(environment);
      const oldLoader=await resolveHostRuntimeLoader({environment});
      const loaderPath=standalone?oldLoader:await common.stageCodexStandaloneShell({
        shellRoot:environment.TRELIO_PLUGIN_ROOT,configDirectory:host.configurationDirectory,assistant:true,
      });
      const assertIdle=async()=>{
        await guard();
        signal.throwIfAborted();
        const current=await host.readIdentity();
        if(current?.deviceId!==runtime.identity.deviceId||current?.assistantId!==runtime.identity.assistantId
          ||current?.origin!==runtime.identity.origin||await host.readActivePass())fail('ASSISTANT_BACKGROUND_BUSY');
      };
      await assertIdle();
      const config=await configureCodexStandaloneMcp({loaderPath,nodePath:process.execPath,
        configPath:resolveCodexConfigPath({environment}),migratePlugin:true,assistant:true,
        verifyMigration:async()=>{
          await client.readHealth(signal);
          await assertIdle();
          return true;
        }});
      // The old runtime can already use the configured direct server. Its next
      // own idle tick transfers the scheduled registration and exits cleanly.
      return {state:standalone?'configured':'handoff_pending',changed:config.changed};
    }),{signal}),signal);
  } finally {await runtime.close();}
};

/** Explicit initial background installation also needs its executable hook
 * dependency, even when ongoing automatic updates are opted out. Reuse the
 * SAME private update intent and official native installer; no Desktop/trust
 * operation is performed from this setup call. Unknown installation replies
 * can be reconciled on another explicit call, never replayed. */
export const prepareAssistantHookComponentBootstrap = async ({context=productionContext,environment=process.env,signal,expectedIdentity}={}) =>
  context(async(client,host)=>host.withSetupLock(async()=>{
    const common=await import('./trelio-workspace.mjs');
    const {resolveCodexExecutable,buildCodexEnvironment}=await import('./trelio-codex-conversation.mjs');
    const {promisify}=await import('node:util'),{execFile}=await import('node:child_process'),execute=promisify(execFile);
    const executable=await resolveCodexExecutable(environment,{signal}),env=buildCodexEnvironment(environment);
    if(!executable)fail('ASSISTANT_CODEX_UNAVAILABLE');
    const guard=async()=>{
      signal?.throwIfAborted();
      const current=await host.readIdentity();
      if(['assistantId','deviceId','origin'].some(key=>current?.[key]!==client.identity[key]
        ||expectedIdentity&&client.identity[key]!==expectedIdentity[key])||await host.readActivePass())
        fail('ASSISTANT_BACKGROUND_BUSY');
    };
    const execFileCommand=async(_c,args,options)=>{await guard();return execute(executable,args,{...options,env:{...env,GIT_TERMINAL_PROMPT:'0',GIT_PAGER:'cat'},signal,timeout:30_000,shell:false,windowsHide:true});};
    const inventory=await common.readCodexPluginUpdateInventory({profile:'assistant',execFileCommand,environment:env});
    if(inventory.state!=='installed')fail('ASSISTANT_PLUGIN_UPDATE_REQUIRED');
    if(!inventory.hookComponent)return {state:'legacy'};
    let state=await host.readPluginUpdate();
    const save=async patch=>{
      await guard();const next={...state,...patch};await host.writePluginUpdate(state,next);state=next;
    };
    if(state&&(['failed','rolling_back','rollback_closing','rollback_retargeting','installing','closing','starting','verifying','retargeting'].includes(state.stage)
      ||state.targetVersion!==inventory.version||state.targetTreeSha256!==inventory.treeSha256))fail('ASSISTANT_BACKGROUND_BUSY');
    const options={requirement:inventory.hookComponent,execFileCommand,environment:env,signal};
    if(state?.stage==='hook_installing'){
      if(['pluginId','version','integritySha256'].some(key=>state.hookComponent?.[key]!==inventory.hookComponent[key])
        ||(await common.inspectAssistantHookComponent(options)).matches!==true)fail('ASSISTANT_PLUGIN_UPDATE_FAILED');
      await save({stage:'installed'});return {state:'installed'};
    }
    const result=await common.installAssistantHookComponent({...options,beforeInstall:async admission=>{
      await save({...(!state?{schemaVersion:1,assistantId:client.identity.assistantId,deviceId:client.identity.deviceId,
        previousVersion:inventory.version,previousTreeSha256:inventory.treeSha256,targetVersion:inventory.version,
        targetTreeSha256:inventory.treeSha256,desktopGeneration:null,restarts:0,failures:0,failedVersion:null}:{}),
        stage:'hook_installing',hookComponent:admission});
    }});
    if(result.publicationPending)fail('ASSISTANT_PLUGIN_UPDATE_REQUIRED');
    if(state?.stage==='hook_installing')await save({stage:'installed'});
    return {state:result.unchanged?'current':'installed'};
  }),{signal,pluginMaintenance:true});

/** The existing status tool may inspect the SAME private inbox only after a
 * fresh native company/device check. It does not construct a coordinator or
 * writable inbox: no migrations, polls, leases, schedule writes or ACKs occur.
 * Missing local state keeps counts null; a known native model block is still
 * shown before the first poll. Pairing changes discard the entire observation.
 */
export const readProductionAssistantDispatchStatus = async ({context=productionContext,
  configurationDirectory,openDatabase,readExecutionAvailability,now=Date.now,signal}={}) => {
  const {assistantDispatchDiagnostics}=await import('./trelio-assistant-coordinator.mjs');
  const unchecked=()=>({state:'not_checked',checkedConfigurations:0,unsupportedConfigurations:null,failureCode:null});
  try{
    const observed=await context(async(client,host)=>{
      const identity=client.identity;
      if(!identity||!new RegExp(UUID,'u').test(identity.assistantId??'')||!new RegExp(UUID,'u').test(identity.deviceId??''))
        fail('ASSISTANT_HOST_NOT_CONFIGURED');
      const companies=await client.companies(signal);
      const [{openAssistantDatabase},{readAssistantInboxDispatchSummary},common]=await Promise.all([
        import('./trelio-assistant-private.mjs'),import('./trelio-assistant-inbox.mjs'),import('./trelio-workspace.mjs')]);
      const directory=path.join(configurationDirectory??common.resolveWorkspaceBridgeConfigDirectory(),
        'digital-assistants','runtime',identity.assistantId.toLowerCase(),identity.deviceId.toLowerCase());
      let opened,summary=null;
      try{
        opened=await (openDatabase??openAssistantDatabase)(directory,{readOnly:true});
        summary=readAssistantInboxDispatchSummary({database:opened.database,identity,companies});
      }catch(error){
        // Only positively absent state is an uninitialized queue. ACL, corrupt
        // schema or I/O never becomes empty or an idle/healthy observation.
        if(error?.code!=='ASSISTANT_PRIVATE_STATE_NOT_INITIALIZED')throw error;
      }finally{await opened?.close();}
      let diagnostic=assistantDispatchDiagnostics({companies,summary,now:now()});
      let nativeExecution=unchecked();
      // A single shared RPC reads account/model metadata for ALL current native
      // ready pairs under the original status signal. No model selection,
      // model turn, health report, login, hook trust or retry is performed.
      const choices=companies.filter(company=>company.execution?.state==='ready').map(company=>company.execution.configuration);
      if(choices.length&&diagnostic.state!=='unknown'){
        try{
          const check=readExecutionAvailability??(await import('./trelio-assistant-codex.mjs')).readAssistantCodexExecutionAvailabilitySet;
          const supported=await check(choices,{signal});
          if(!Array.isArray(supported)||supported.length!==choices.length||supported.some(value=>typeof value!=='boolean'))fail('ASSISTANT_CODEX_READ_UNAVAILABLE');
          const unavailable=supported.filter(value=>!value).length;
          nativeExecution={state:unavailable?'model_unavailable':'model_supported',checkedConfigurations:choices.length,unsupportedConfigurations:unavailable,
            failureCode:unavailable?'ASSISTANT_CODEX_MODEL_UNAVAILABLE':null};
        }catch(error){nativeExecution={state:error?.code==='ASSISTANT_CODEX_AUTH_REQUIRED'?'auth_required':'unknown',checkedConfigurations:0,unsupportedConfigurations:null,
          failureCode:['ASSISTANT_CODEX_AUTH_REQUIRED','ASSISTANT_CODEX_UNAVAILABLE','ASSISTANT_CODEX_READ_UNAVAILABLE','ASSISTANT_CODEX_INVALID_EXECUTION']
            .includes(error?.code)?error.code:'ASSISTANT_CODEX_READ_UNAVAILABLE'};}
        if(['model_unavailable','auth_required'].includes(nativeExecution.state))diagnostic={...diagnostic,state:'blocked',
          reasons:[...diagnostic.reasons,nativeExecution.state==='auth_required'?'codex_auth_required':'native_model_unavailable']};
        else if(nativeExecution.state==='unknown'&&diagnostic.state!=='blocked')diagnostic={...diagnostic,state:'unknown',reasons:['not_checked']};
      }
      const current=await host.readIdentity();
      if(['origin','assistantId','deviceId'].some(key=>current?.[key]!==identity[key]))fail('ASSISTANT_HOST_REBIND_REQUIRED');
      return {...diagnostic,nativeExecution};
    },{signal});
    return observed??{...assistantDispatchDiagnostics({now:now()}),nativeExecution:unchecked()};
  }catch{return {...assistantDispatchDiagnostics({now:now()}),nativeExecution:unchecked()};}
};

/** Reopen only the EXISTING same device inbox under the ordinary private
 * opener. Hook/skill invocations never invent a DB or persist bodies/keys in a
 * second read journal. SQLite transactions are short; native/provider I/O runs
 * outside them, with another snapshot read afterwards. */
const productionSourceReads=async({common,identity,client,host,signal})=>{
  const [{openAssistantDatabase},{createAssistantInbox},{createAssistantSourceReadObserver}]=await Promise.all([
    import('./trelio-assistant-private.mjs'),import('./trelio-assistant-inbox.mjs'),import('./trelio-assistant-transport.mjs')]);
  const directory=path.join(host.configurationDirectory??common.resolveWorkspaceBridgeConfigDirectory(),'digital-assistants','runtime',
    identity.assistantId.toLowerCase(),identity.deviceId.toLowerCase());
  const withInbox=async action=>{
    signal?.throwIfAborted();
    await common.assertPrivatePathKind(path.join(directory,'inbox.sqlite'),'file');
    const opened=await openAssistantDatabase(directory);
    try{return await action(createAssistantInbox({database:opened.database}));}
    finally{await opened.close();}
  };
  return createAssistantSourceReadObserver({identity,client,host,withInbox,signal});
};

/** The host identity is selected by completed protected pairing, never tool
 * arguments or an inherited human thread. Every invocation gets its own native
 * ACL/DPAPI lifetime and the common non-sliding hook clock. */
export const createProductionAssistantLocalSkillHook = async ({context=productionContext,observe,observationSource}={}) =>
  context(async(client,host,store)=>createAssistantLocalSkillHook({identity:client.identity,client,host,store,
    common:await import('./trelio-workspace.mjs'),observe,observationSource}));

export const createProductionAssistantHook = async ({context=productionContext,allowLocal=false,observe,observationSource}={}) => context(async(client,hostState,store)=>{
  const common=await import('./trelio-workspace.mjs');
  if(allowLocal&&!await hostState.readActivePass())return createAssistantLocalSkillHook({identity:client.identity,client,host:hostState,store,common});
  const {createAssistantTaskHook}=await import('./trelio-assistant-hook.mjs');
  const identity=client.identity;
  const directory=path.join(hostState.configurationDirectory??common.resolveWorkspaceBridgeConfigDirectory(),'digital-assistants');
  const {runtimeHookSignal}=await import('./trelio-hook-private-session.mjs');
  const reads=await productionSourceReads({common,identity,client,host:hostState,signal:runtimeHookSignal()});
  return createAssistantTaskHook({identity,client,store,readActivePass:hostState.readActivePass,
    confirmSourceProcessing:reads.confirmProcessing,lockDirectory:path.join(directory,'runtime-locks'),observe,observationSource});
});

/** Invoke the shared Workspace engine under this device/pass only. The
 * protected native worker is scoped to one action; no human OAuth slot or
 * process-global auth state is selected. This helper is not a model tool and
 * does not itself open the businessReady gate. */
export const withProductionAssistantWorkspace = async (action, {signal,encryptedTaskRead=null,encryptedCompanyContext=null,companyReadPreparation=false,sourceAttachment=null,sourceWorkspaceFile=null,sourceRegistryDocument=null,encryptedInspection=null,encryptedSkillRead=null,workspaceRun=null,taskSkillExecution=false,materialWorkspaceId=null,secretBrowserFill=null,secretGeneration=null,secretSkill=null,remoteMcp=null,skillAccountSetup=null,context=productionContext}={}) => {
  if(typeof action!=='function')throw Object.assign(new Error(),{code:'ASSISTANT_WORKSPACE_PROFILE_DENIED'});
  if(typeof companyReadPreparation!=='boolean'||companyReadPreparation&&!encryptedCompanyContext)
    fail('ASSISTANT_WORKSPACE_PROFILE_DENIED');
  const [common,transport]=await Promise.all([import('./trelio-workspace.mjs'),import('./trelio-assistant-transport.mjs')]);
  return context(async(client,host,store)=>{
    const identity=client.identity;
    const directory=path.join(host.configurationDirectory??common.resolveWorkspaceBridgeConfigDirectory(),'digital-assistants');
    const {runtimeHookSignal}=await import('./trelio-hook-private-session.mjs');
    const separateRead=encryptedCompanyContext||sourceAttachment||sourceWorkspaceFile||sourceRegistryDocument;
    const pass=separateRead?null:await host.readActivePass();
    // A retired session uses the common exact task and Run readers without
    // composing the provider/inbox adapter, which its profile rejects.
    const sourceReads=separateRead||pass?.kind==='source_intake'||pass?.retiredPass||pass?.retiredReconcile?null
      :await productionSourceReads({common,identity,client,host,signal:runtimeHookSignal()});
    const profile=await transport.createAssistantWorkspaceProfile({identity,client,store,host,sourceReads,encryptedTaskRead,encryptedCompanyContext,sourceAttachment,sourceWorkspaceFile,sourceRegistryDocument,encryptedInspection,encryptedSkillRead,workspaceRun,materialWorkspaceId,secretBrowserFill,secretGeneration,secretSkill,remoteMcp,skillAccountSetup,lockDirectory:path.join(directory,'runtime-locks')});
    return common.withWorkspaceExecutionProfile(profile,()=>action({identity,client,store,host,
      prepareWorkspaceRun:profile.prepareWorkspaceRun,
      prepareWorkspaceMaterial:profile.prepareWorkspaceMaterial,
      prepareAttachmentRead:profile.prepareAttachmentRead,
      readCompanyContentMode:profile.readCompanyContentMode,
      prepareCompanyContextRead:profile.prepareCompanyContextRead,
      assertPlainSourceFileRead:profile.assertPlainSourceFileRead,
      preparePrivateSkillArguments:profile.preparePrivateSkillArguments,
      preparePrivateBrowserArguments:profile.preparePrivateBrowserArguments,
      preparePrivateCardArguments:profile.preparePrivateCardArguments,
      prepareSkillConsentArguments:profile.prepareSkillConsentArguments,
      prepareSkillAccountSetupArguments:profile.prepareSkillAccountSetupArguments,
      encryptedTaskRead:profile.encryptedTaskRead,assertEncryptedTaskReadCurrent:profile.assertEncryptedTaskReadCurrent,
      withSecretGenerationKey:profile.withSecretGenerationKey}));
  },{signal,workspaceRun,...(taskSkillExecution?{taskSkillExecution}:{}),...(companyReadPreparation?{companyReadPreparation:true}:{}),
    ...(materialWorkspaceId===null?{}:{signedRequest:true})});
};

/** The native receipt contains only structural coordinates. Use the SAME
 * private profile to get a fresh native Run view before touching its local
 * files, then recheck both the native and local lease before commit/delivery.
 * The command and any returned content stay on the local MCP path. */
export const materializeAssistantWorkspaceFiles = async ({ result, arguments: args, signal },
  { withProfile=withProductionAssistantWorkspace, context=productionContext } = {}) => {
  const receipt=result.structuredContent;
  const selected=args.runIdentity;
  const keysMatch=(value,keys)=>value&&Object.getPrototypeOf(value)===Object.prototype
    &&Object.keys(value).sort().join(',')===keys;
  const idsMatch=(left,right,keys)=>keys.every(key=>left?.[key]===right?.[key]);
  if(!keysMatch(receipt,receipt?.encryptedLifecycle
    ?'encryptedLifecycle,kind,runIdentity,runtimeSessionId,schemaVersion,scope':'kind,runIdentity,runtimeSessionId,schemaVersion,scope')
    ||receipt.schemaVersion!==1||receipt.kind!=='assistant_workspace_files'
    ||!keysMatch(receipt.runIdentity,'runId,workspaceId')
    ||!idsMatch(receipt.runIdentity,selected,['runId','workspaceId'])
    ||!keysMatch(receipt.scope,'assistantUserId,companyId,deviceId,passId,taskId')
    ||!idsMatch(receipt.scope,args.taskPass,['companyId','taskId','passId'])
    ||receipt.runtimeSessionId!==args.runtimeSessionProof?.runtimeSessionId
    ||!new RegExp(UUID,'u').test(receipt.runtimeSessionId??''))
    fail('ASSISTANT_WORKSPACE_BINDING_CHANGED');
  return withProfile(async({identity,host,store,prepareWorkspaceRun})=>{
    const [common,files,{validateAssistantActivePass}]=await Promise.all([
      import('./trelio-workspace.mjs'),import('./trelio-workspace-files.mjs'),import('./trelio-assistant-hook.mjs')]);
    const checkPass=async()=>{
      signal?.throwIfAborted();
      const current=validateAssistantActivePass(await host.readActivePass(),identity);
      if(!idsMatch(current,receipt.scope,['companyId','taskId','passId'])
        ||identity.assistantId!==receipt.scope.assistantUserId||identity.deviceId!==receipt.scope.deviceId)
        fail('ASSISTANT_WORKSPACE_BINDING_CHANGED');
      const runtime=await store.get({origin:identity.origin,kind:'runtime',id:current.passId});
      if(runtime?.ended||runtime?.threadId!==current.threadId||runtime?.state?.runtimeSessionId!==receipt.runtimeSessionId)
        fail('ASSISTANT_WORKSPACE_SESSION_REQUIRED');
      return current;
    };
    const originalPass=await checkPass();
    const encryption=await prepareWorkspaceRun();
    if(Boolean(encryption)!==Boolean(receipt.encryptedLifecycle))fail('ASSISTANT_WORKSPACE_BINDING_CHANGED');
    if(receipt.encryptedLifecycle){
      await validateAssistantEncryptedInspection({descriptor:receipt.encryptedLifecycle,identity,pass:receipt.scope});
      if(receipt.encryptedLifecycle.workspaceId!==selected.workspaceId
        ||receipt.encryptedLifecycle.requestOrigin!==encryption.requestOrigin
        ||encryption.runtime.company.id!==receipt.scope.companyId)fail('ASSISTANT_WORKSPACE_BINDING_CHANGED');
    }
    const token=await common.requireToken(identity.origin);
    const config=host.configurationDirectory??common.resolveWorkspaceBridgeConfigDirectory();
    const plan={scope:receipt.scope,runIdentity:selected};
    const readRun=async()=>{
      const response=await common.request(encryption?.requestOrigin??identity.origin,token,
        `/api/agent-workspaces/workspaces/${selected.workspaceId}/runs/${selected.runId}`,{signal});
      const snapshot=encryption?await common.currentWorkspaceExecutionProfile().readWorkspaceJsonResponse(response)
        :JSON.parse((await common.readBoundedResponseBuffer(response,512*1024,'Assistant Run')).toString('utf8'));
      const run=snapshot.run;
      if(run?.id!==selected.runId||run.workspaceId!==selected.workspaceId||run.status!=='running'
        ||!Number.isSafeInteger(run.fencingToken)||!new RegExp(UUID,'u').test(run.leaseId??'')
        ||!(Date.parse(run.leaseExpiresAt)>Date.now()))fail('ASSISTANT_WORKSPACE_FILE_RUN_NOT_ACTIVE');
      return run;
    };
    const value=await common.withWorkspaceFinishLock(selected.runId,async()=>{
      const initial=await readRun();
      await rejectLegacyAssistantTaskStorage(config,assistantPlanTaskScope(plan,identity.origin));
      const root=await resolveAssistantWorkspaceRoot(config,plan,identity.origin);
      await common.assertPrivatePathKind(root,'directory');
      const assertCurrent=async()=>{
        await checkPass();
        const current=await readRun();
        const metadata=await common.readAssistantWorkspaceRunMetadata(root);
        if(metadata.schemaVersion!==3||metadata.origin!==identity.origin||metadata.company?.id!==receipt.scope.companyId
          ||!sameLocalPath(metadata.workspaceDirectory??'',path.join(root,'workspace'))||metadata.terminalStatus
          ||!idsMatch(metadata,selected,['runId','workspaceId'])||!idsMatch(metadata,current,['leaseId','fencingToken'])
          ||!idsMatch(initial,current,['leaseId','fencingToken'])||Boolean(metadata.encryption?.enabled)!==Boolean(encryption))
          fail('ASSISTANT_WORKSPACE_BINDING_CHANGED');
        await checkPass();
      };
      if(args.command?.action==='carry_forward'){
        files.parseAssistantRunFileCommand(args.command);
        if(!originalPass.retiredScheduled)fail('ASSISTANT_WORKSPACE_BINDING_CHANGED');
        const [{openAssistantDatabase},{readAssistantScheduledSource}]=await Promise.all([
          import('./trelio-assistant-private.mjs'),import('./trelio-assistant-inbox.mjs')]);
        const db=await openAssistantDatabase(path.join(config,'digital-assistants','runtime',identity.assistantId.toLowerCase(),
          identity.deviceId.toLowerCase()),{readOnly:true});
        try{
          const source=readAssistantScheduledSource(db.database,originalPass);
          // Both signed data-plane reads bind the destination Run to THIS
          // current pass and live recipient. The old checkpoint is read only
          // by its immutable Git refs, checked again inside the file CAS.
          const assertScheduled=async()=>{
            const active=await checkPass();
            if(!isDeepStrictEqual(active,originalPass)||!isDeepStrictEqual(readAssistantScheduledSource(db.database,active),source))
              fail('ASSISTANT_WORKSPACE_BINDING_CHANGED');
            const live=await prepareWorkspaceRun();
            if(Boolean(live)!==Boolean(encryption)||live&&(live.requestOrigin!==encryption.requestOrigin
              ||live.runtime.device.fingerprint!==encryption.runtime.device.fingerprint||live.runtime.scope.id!==encryption.runtime.scope.id
              ||live.runtime.scope.epoch!==encryption.runtime.scope.epoch))fail('ASSISTANT_WORKSPACE_BINDING_CHANGED');
            await assertCurrent();
          };
          const {review,baseHead,...hashes}=source;
          return await carryAssistantScheduledWorkfile({config,identity,scope:receipt.scope,runIdentity:selected,root,
            material:{...hashes,...review},baseHead,assertCurrent:assertScheduled,signal});
        }finally{await db.close();}
      }
      return files.executeAssistantRunFileCommand({root,input:args.command,assertCurrent,readDownload:async downloadId=>{
        if(originalPass.kind==='source_intake'||originalPass.retiredPass||originalPass.retiredReconcile)fail('ASSISTANT_BROWSER_READ_ONLY');
        const {resolveAssistantDownload}=await import('./trelio-local-attachments.mjs');
        const saved=await resolveAssistantDownload({root:path.join(config,'assistant-browser-downloads'),downloadId,
          assistantScope:assistantBrowserDownloadScope(identity,originalPass)});
        return {bytes:await files.readAssistantDownloadBytes(saved),sourceKind:saved.sourceKind};
      }});
    });
    return {content:[{type:'text',text:'Workspace file command completed locally.'}],structuredContent:value};
  },{signal,workspaceRun:selected,context});
};

/** Same private process/OS identity composition as the Workspace engine,
 * without constructing a fake task profile for a taskless source intake. The
 * fixed companies reader selects current mode; unsupported transitions never
 * send original prose to a remote tools/call. */
export const withProductionAssistantManagedContent=async({name,args,signal},send,{context=productionContext,withProfile=withProductionAssistantWorkspace}={})=>{
  const [common,transport]=await Promise.all([import('./trelio-workspace.mjs'),import('./trelio-assistant-transport.mjs')]);
  return context(async(client,host,store)=>{
    const identity=client.identity;
    const directory=path.join(host.configurationDirectory??common.resolveWorkspaceBridgeConfigDirectory(),'digital-assistants');
    const company=await transport.readAssistantCompanyContentMode({identity,host,client,signal});
    if(company.encryptionState==='plain')return send(args);
    let selectedArguments=args,privateSkillPreparation=null;
    if(name==='continue_assistant_workspace_action'&&args.operation==='secret_skill_prepare'){
      const skill=args.parameters?.skill;
      privateSkillPreparation=await withProfile(async current=>{
        if(['origin','assistantId','deviceId'].some(key=>current.identity[key]!==identity[key])
          ||typeof current.preparePrivateSkillArguments!=='function')fail('ASSISTANT_WORKSPACE_BINDING_CHANGED');
        return current.preparePrivateSkillArguments(args.parameters,signal,{inspectRecipe:true});
      },{signal,encryptedSkillRead:{schemaVersion:1,nativeTool:'get_agent_skill',companyId:company.companyId,
        projectId:skill?.projectId??null,skillId:skill?.skillId,releaseId:skill?.releaseId,arguments:{sections:['instructions','execution']}}});
    }
    if(name==='request_assistant_action'&&args.operation==='setup_skill_account'){
      const fields=transport.normalizeAssistantSkillAccountSetupFields(args.fields);
      const inspected=await withProfile(async current=>{
        if(['origin','assistantId','deviceId'].some(key=>current.identity[key]!==identity[key]))fail('ASSISTANT_WORKSPACE_BINDING_CHANGED');
        return transport.inspectAssistantSkillAccountSetupForOwner({origin:identity.origin,companyId:company.companyId,fields,signal,common});
      },{signal,encryptedSkillRead:{schemaVersion:1,nativeTool:'get_agent_skill',companyId:company.companyId,
        projectId:fields.projectId,skillId:fields.skillId,releaseId:fields.releaseId,arguments:{sections:['instructions','execution']}}});
      if(inspected.privateRuntime)selectedArguments={...args,fields:{...fields,inspectedCommand:inspected.command}};
    }
    if(name==='request_assistant_action'&&args.operation==='accept_skill_runtime'){
      if(typeof args.reason!=='string'||Buffer.byteLength(args.reason.trim(),'utf8')>1400)fail('ASSISTANT_SKILL_CONSENT_REASON_TOO_LONG');
      const inspected=await withProfile(async current=>{
        if(['origin','assistantId','deviceId'].some(key=>current.identity[key]!==identity[key]))fail('ASSISTANT_WORKSPACE_BINDING_CHANGED');
        const {validateAssistantActivePass}=await import('./trelio-assistant-hook.mjs');
        const pass=validateAssistantActivePass(await current.host.readActivePass(),identity);
        return transport.inspectAssistantSkillConsentForOwner({origin:identity.origin,companyId:pass.companyId,
          fields:args.fields,signal,common});
      },{signal,encryptedSkillRead:{schemaVersion:1,nativeTool:'get_agent_skill',companyId:company.companyId,
        projectId:args.fields?.projectId,skillId:args.fields?.skillId,releaseId:args.fields?.releaseId,
        arguments:{sections:['instructions','execution']}}});
      // Host-authored observation is protected in the SAME owner reason/intent.
      // It cannot be supplied by a model boolean or reused for another package;
      // the native sealed snapshot still pins its original exact byte hashes.
      selectedArguments={...args,reason:`${args.reason.trim()}\n\nЛокальная проверка подписанного зашифрованного пакета: ${inspected.capabilities.join(', ')||'нет заявленных возможностей'}; ${inspected.packageSizeBytes} байт. Пакет не запускался.`};
    }
    return transport.withAssistantManagedContentArguments({identity,host,client,store,lockDirectory:path.join(directory,'runtime-locks'),
      name,args:selectedArguments,signal,privateSkillPreparation},send);
  },{signal});
};

/** Execute only the positive native SAME accepted-file plan. This is a
 * production orchestration seam over the shared downloader, not a human bridge
 * call or a source writable pass. Native target/ACL/head fences remain live. */
export const materializeProductionAssistantCompanyFile = async ({identity,result,arguments:args,signal,withProfile=withProductionAssistantWorkspace}) => {
  const {buildTrelioWorkspaceActionInvocation}=await import('./trelio-local-context.mjs');
  const action=result.structuredContent?.bridge?.action;
  try{buildTrelioWorkspaceActionInvocation(action?.arguments);}catch{throw new AssistantTransportError('ASSISTANT_MCP_INVALID_RESPONSE');}
  if(action?.arguments?.operation!=='download_file'||result.structuredContent.delivery!=='local-file'
    ||['workspaceId','workspaceHead','filePath'].some(key=>action.arguments.parameters?.[key]!==args[key]))
    throw new AssistantTransportError('ASSISTANT_MCP_INVALID_RESPONSE');
  const locator=Object.fromEntries(['workspaceId','workspaceHead','filePath'].map(key=>[key,args[key]]));
  return withProfile(async current=>{
    if(['origin','assistantId','deviceId'].some(key=>current.identity[key]!==identity[key]))
      throw new AssistantTransportError('ASSISTANT_WORKSPACE_BINDING_CHANGED');
    const files=await import('./trelio-workspace-files.mjs');
    const receipt=await files.downloadAcceptedWorkspaceFile(identity.origin,locator,
      {signal,assertPlainCompanyRead:current.assertPlainSourceFileRead});
    return {content:[{type:'text',text:'Original source file is available in the private local-file receipt.'}],structuredContent:receipt};
  },{signal,sourceWorkspaceFile:locator});
};

const assistantBrowserDownloadScope = (identity, pass) =>
  JSON.stringify([identity.origin, identity.assistantId, identity.deviceId, pass.companyId, pass.taskId, pass.passId]);

/** Compose a genuine native receipt with the SAME browser engine. The receipt
 * grants one local command, never a copied provider/account/Secret grant. Its
 * ephemeral structural fields are checked against the private active pass and
 * observed runtime slot immediately before input. URL/text stay in RAM until
 * the existing owner-private browser transport, never native HTTP or a ledger.
 */
export const materializeAssistantBrowser = async ({identity,host,store,result,arguments:args,signal,
  admissionStartedAt,ownerInputVersion,run,now=Date.now,monotonic=()=>performance.now()}) => {
  const {validateAssistantActivePass,ASSISTANT_BROWSER_READ_OPERATIONS}=await import('./trelio-assistant-hook.mjs');
  const {assistantVisualBrowserAccountId,observeAssistantManagedVisualTarget,runVisualSession}=await import('./trelio-visual-session.mjs');
  const {DEFAULT_LEASE_MS}=await import('./trelio-browser-session.mjs');
  const pass=validateAssistantActivePass(await host.readActivePass(),identity),grant=result.structuredContent;
  const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
  const failBrowser=()=>{throw new AssistantTransportError('ASSISTANT_BROWSER_ADMISSION_CHANGED');};
  // Native proof/receipt timestamps belong to the server's wall clock. The
  // local one-command budget instead begins just before its HTTP admission in
  // the SAME process. Recheck after private I/O as well: slow keychain/journal
  // access cannot revive or extend a receipt. No model argument supplies it.
  const admissionIsFresh=()=>{const elapsed=monotonic()-admissionStartedAt;
    return Number.isFinite(admissionStartedAt)&&Number.isFinite(elapsed)&&elapsed>=0&&elapsed<5000;};
  const ownerInputAllowed=pass.kind==='source_intake'&&ownerInputVersion===1&&grant?.ownerInputAllowed===true;
  const reconcileRead=Boolean(pass.retiredReconcile);
  const readOnly=pass.kind==='source_intake'||reconcileRead;
  const grantKeys=['assistantUserId','companyId','deviceId','expiresAt','kind','memberId','readOnly','runtimeSessionId','schemaVersion','scopeId'];
  if(ownerInputAllowed)grantKeys.push('ownerInputAllowed');
  if(!grant||Object.keys(grant).sort().join(',')!==grantKeys.sort().join(',')
    ||grant.schemaVersion!==1||grant.kind!=='assistant_browser'||grant.assistantUserId!==identity.assistantId
    ||grant.deviceId!==identity.deviceId||grant.companyId!==pass.companyId||grant.scopeId!==pass.passId
    ||!uuid.test(grant.memberId??'')||!uuid.test(grant.runtimeSessionId??'')
    ||grant.runtimeSessionId!==args.runtimeSessionProof?.runtimeSessionId||grant.readOnly!==readOnly
    ||!Number.isFinite(Date.parse(grant.expiresAt))||!admissionIsFresh()||pass.intakeKind==='route_existing')failBrowser();
  if(Object.keys(args).some(key=>!['siteOrigin','command','taskPass','intakePass','runtimeSessionProof'].includes(key))
    ||!args.command||Object.keys(args.command).sort().join(',')!=='args,operation')failBrowser();
  const saved=await store.get({origin:identity.origin,kind:'runtime',id:pass.passId});
  if(saved?.ended||saved?.state?.runtimeSessionId!==grant.runtimeSessionId
    ||saved.threadId!==pass.threadId||!Number.isFinite(Date.parse(saved.state.expiresAt))||Date.parse(saved.state.expiresAt)<=now()
    ||JSON.stringify(await host.readActivePass())!==JSON.stringify(pass)
    ||!admissionIsFresh())failBrowser();
  const {operation,args:input}=args.command;
  const retainFrame=operation==='screenshot'&&input?.retainFile===true;
  const download=operation==='download-attachment';
  if((readOnly||pass.retiredPass)&&(download||retainFrame))throw new AssistantTransportError('ASSISTANT_BROWSER_READ_ONLY');
  const linkNavigation=reconcileRead&&operation==='click';
  if(!ASSISTANT_BROWSER_READ_OPERATIONS.includes(operation)&&!linkNavigation&&!download
    &&(!['click','type-text','key'].includes(operation)||readOnly&&!ownerInputAllowed))
    throw new AssistantTransportError('ASSISTANT_BROWSER_READ_ONLY');
  let site;
  try {site=new URL(args.siteOrigin);
    if(site.origin!==args.siteOrigin||site.protocol!=='https:'||site.username||site.password)failBrowser();
    if(operation==='navigate'){
      const target=new URL(input.url);
      if(target.protocol!=='https:'||target.username||target.password
        ||reconcileRead&&target.origin!==site.origin)failBrowser();
    }
  }catch{failBrowser();}
  signal?.throwIfAborted();
  // This fixed namespace is an internal browser storage realm, NOT a fake
  // enabled Agent Skill or a borrowed provider account. Per-company/site UUID
  // separates credentials; the observed execution owner separates live windows.
  const accountId=assistantVisualBrowserAccountId({...identity,companyId:pass.companyId},site.origin);
  const startedAt=now(),deadlineAt=Math.min(startedAt+DEFAULT_LEASE_MS,Date.parse(saved.state.expiresAt));
  if(deadlineAt-startedAt<60_000)failBrowser();
  const environment={TRELIO_ORIGIN:identity.origin,TRELIO_SKILL_ID:'assistant-browser',
    TRELIO_SKILL_ACCOUNT_JSON:JSON.stringify({id:accountId}),TRELIO_SKILL_COMPANY_ID:pass.companyId,
    TRELIO_SKILL_MEMBER_ID:grant.memberId,TRELIO_SKILL_RUNTIME_SESSION_ID:grant.runtimeSessionId,
    TRELIO_BROWSER_SESSION_POLICY_JSON:JSON.stringify({apiVersion:1,sessionClass:'protected-snapshot',manualAssist:true,leaseMs:deadlineAt-startedAt}),
    TRELIO_BROWSER_SESSION_STARTED_AT:String(startedAt),TRELIO_BROWSER_SESSION_DEADLINE_AT:String(deadlineAt)};
  // Existing workers retain their original absolute deadline. New calls do
  // not change it; a stopped window may open afresh only on explicit navigate.
  // The autonomous first-party route opts into the existing signed hidden
  // presentation. Native JS dialogs remain observable through the same engine
  // without raising a window over the person's desktop. This is fixed host
  // policy, never a model flag or a fallback from another live presentation.
  // A verified owner's browser input and task-only protected Secret fill
  // are independently admitted. Only a task pass binds Secret observations.
  const browser={origins:[site.origin],externalNavigation:!reconcileRead,presentation:'hidden',
    // Reuse the public point schema. Only the trusted host chooses the
    // internal command, so no task argument can opt into ordinary input.
    ...(grant.readOnly?{}:{assistantBrowserSecrets:true,attachmentDownloads:true,attachmentFilePolicy:{origins:[]}}),env:environment};
  const runBrowser=run??runVisualSession;
  const observed=await runBrowser({...browser,operation:linkNavigation?'follow-link':operation,args:retainFrame?{}:input,signal});
  // Cold navigation starts in the detached worker. Use its existing wait
  // to observe that opening under the same lease and MCP call. Dispatching
  // a screenshot while it starts can obscure the original navigation result.
  const visual=operation==='navigate'&&observed.state==='preparing'
    ? await runBrowser({...browser,operation:'wait',args:{},signal})
    : observed;
  const viewed=visualMcpResult(visual);
  if(!grant.readOnly&&(visual.state==='ready'||visual.reason==='protected_password_ready')&&visual.sessionId&&visual.frameId){
    // Only the exact managed observation can supply the form origin. Keep
    // URL path/query and hashes off the model-facing visual result. Missing
    // or stale optional metadata leaves the original observation intact.
    const located=await observeAssistantManagedVisualTarget({identity:{...identity,companyId:pass.companyId},
      runtimeSessionId:grant.runtimeSessionId,directory:host.configurationDirectory,signal,originOnly:true,
      observation:{sessionId:visual.sessionId,frameId:visual.frameId,siteOrigin:site.origin}}).catch(()=>null);
    signal?.throwIfAborted();
    if(located&&JSON.stringify(await host.readActivePass())===JSON.stringify(pass)){
      const browserObservation={sessionId:visual.sessionId,frameId:visual.frameId,
        siteOrigin:site.origin,observedOrigin:located.targetOrigin};
      if (visual.reason==='protected_password_ready' || visual.credentialContentOmitted===true) {
        // Keep the observed form binding with its controls in the textual
        // result. Codex needs both to use the ordinary protected fill.
        const metadata=JSON.parse(viewed.content[0].text);
        viewed.content[0].text=JSON.stringify({...metadata,browserObservation});
      } else viewed.structuredContent={browserObservation};
    } else if (visual.reason==='protected_password_ready'){
      // Only an independently verified current origin makes the staged
      // password receipt usable. Acknowledge a previous click if it occurred.
      return visualMcpResult(operation==='click'
        ? visualStatus('manual_input_required','protected_submit_dispatched',{sessionId:visual.sessionId})
        : visualStatus('error','manual_control_active',{sessionId:visual.sessionId}));
    }
  }
  if(download&&visual.kind===BROWSER_FILE_KIND || retainFrame&&visual.kind===VISUAL_RESULT_KIND&&visual.image){
    // Retain exactly the image already admitted by the browser's pre/post
    // credential and document checks. A protected/redacted observation has no
    // pixel block. Source lookup and visible file selection remain the task's
    // responsibility; a screen copy always stays distinguishable from a file.
    if(!isDeepStrictEqual(await host.readActivePass(),pass))failBrowser();
    const [{materializeLocalAttachment},files,common]=await Promise.all([
      import('./trelio-local-attachments.mjs'),import('./trelio-workspace-files.mjs'),import('./trelio-workspace.mjs')]);
    const bytes=download?await files.readAssistantDownloadBytes(visual):Buffer.from(visual.image.data,'base64');
    try{
      const config=host.configurationDirectory??common.resolveWorkspaceBridgeConfigDirectory();
      const retained=await materializeLocalAttachment({root:path.join(config,'assistant-browser-downloads'),
        assistantScope:assistantBrowserDownloadScope(identity,pass),bytes,signal,
        originalName:download?path.basename(visual.filePath):'screen.png',sourceKind:download?'original':'screen_copy',
        ...(retainFrame?{frameId:visual.frameId}:{})});
      if(download){
        const downloadReceipt={downloadId:retained.downloadId,sourceKind:'original',sizeBytes:retained.sizeBytes,
          sha256:retained.sha256,mimeType:visual.mimeType,expiresAt:retained.expiresAt,sessionId:visual.sessionId,frameId:input.frameId};
        return {content:[{type:'text',text:JSON.stringify(downloadReceipt)}],structuredContent:{downloadReceipt}};
      }
      // The confirmed frame already has an opaque UUID. Returning the regular
      // image unchanged lets an older live Codex facade display exactly these
      // saved pixels. Its frameId is the receipt for this screen copy.
    }finally{bytes.fill(0);}
  }
  return viewed;
};

/** Schema discovery before enrollment needs no credential/private worker.
 * A present structural host journal switches to the ordinary protected path;
 * ACL/I/O/corruption errors are not treated as an unconfigured installation. */
export const createProductionAssistantMcp = async ({presentationProfile='task',prepareCompanySearch=false,context=productionContext,withProfile=withProductionAssistantWorkspace,withManagedContent=withProductionAssistantManagedContent,httpRequest,sourcePackage}={}) => {
  if(typeof prepareCompanySearch!=='boolean'&&prepareCompanySearch!==2)fail('ASSISTANT_REQUEST_INVALID');
  if(sourcePackage!==undefined&&typeof sourcePackage!=='function')fail('ASSISTANT_REQUEST_INVALID');
  const common = await import('./trelio-workspace.mjs');
  // Preserve credential-free production discovery. A trusted maintainer context
  // owns its own private root; no tool, CLI envelope or environment selects it.
  if(context===productionContext){
    try{await fs.lstat(path.join(common.resolveWorkspaceBridgeConfigDirectory(),'digital-assistants','identity.json'));}
    catch(error){if(error.code==='ENOENT')return null;throw error;}
  }
  // The optional function belongs only to a trusted host composition (the
  // cross-repository synthetic stand replaces the external provider package).
  // No request/MCP field can select it. Native intake checks, the production
  // reply materializer and durable SQLite/provider fences still execute here.
  const {createAssistantMcpClient,readAssistantOwnerIntakeMessage,processAssistantOwnerIntakeAudio,replyAssistantOwnerIntake,assistantOwnerReplyInput,unsubscribeAssistantIntakeEmail}=await import('./trelio-assistant-transport.mjs');
  return context(async(sourceClient,host,store)=>{
  const identity=sourceClient.identity;
  const directory=path.join(host.configurationDirectory??common.resolveWorkspaceBridgeConfigDirectory(),'digital-assistants');
  let proxy;
  const preparedReplyFiles=new WeakMap();
  proxy=createAssistantMcpClient({ ...identity, store, presentationProfile,httpRequest,
    materializeBrowser:request=>materializeAssistantBrowser({...request,identity,host,store}),
    materializeWorkspaceFiles:request=>materializeAssistantWorkspaceFiles(request,{context}),
    onBrowserScopeSettled:async args=>{
      const {closeVisualExecutionSessions}=await import('./trelio-visual-session.mjs');
      const locator=args.taskPass??args.intakePass;
      await closeVisualExecutionSessions({companyId:locator?.companyId,runtimeSessionId:args.runtimeSessionProof?.runtimeSessionId});
    },
    withWorkspaceArguments:async(request,send)=>{
      // Discovery has its own native read session from startup. Ordinary task
      // get_task retains its existing adapter; only the protected owner intake
      // selects other company reads implicitly. Names never select authority.
      const active=typeof host.readActivePass==='function'?await host.readActivePass():null;
      if(request.name==='get_assistant_status'&&request.args.operationReceipt!==undefined){
        // A lifecycle action may have closed/moved the source task. Read only
        // its committed structural ledger entry with the SAME retained host
        // pass; do not demand a new business proof or reopen a writable profile.
        const {validateAssistantActivePass}=await import('./trelio-assistant-hook.mjs');
        const pass=validateAssistantActivePass(active,identity);
        if(pass.kind==='source_intake')fail('ASSISTANT_ACTIVE_PASS_REQUIRED');
        const {taskPass:_pass,intakePass:_intake,runtimeSessionProof:_proof,...metadata}=request.args;
        return send({...metadata,taskPass:{companyId:pass.companyId,taskId:pass.taskId,passId:pass.passId}});
      }
      if(request.name==='resolve_assistant_intake'&&request.args.decision==='reply_owner'){
        // Plain and encrypted modes share the exact outgoing codec BEFORE
        // native reservation or any file read. A refused body stays editable
        // while LEASED; no half-committed intent or provider attempt is earned.
        assistantOwnerReplyInput({replyProtocolVersion:2},{replyText:request.args.replyText}).fill(0);
      }
      if(request.name==='resolve_assistant_intake'&&request.args.decision==='reply_owner'&&request.args.replyFile!==undefined){
        // Prepare through the SAME ordinary exact reader while still LEASED,
        // before committing the irreversible reply intent. A missing/changed
        // file therefore returns a read error, not a half-committed send.
        if(active?.kind!=='source_intake'||active.intakeKind)fail('ASSISTANT_INTAKE_CHANGED');
        // Bound raw UTF-16 before the native pending transition. Markdown
        // removal can only reduce this budget; the provider independently
        // checks its rendered caption. A model can shorten a refused caption
        // while still LEASED, rather than acquiring an unknown send fence.
        if(typeof request.args.replyText!=='string'||request.args.replyText.length>1024)fail('ASSISTANT_REPLY_CAPTION_TOO_LARGE');
        const {validateWorkspaceFileLocator}=await import('./trelio-workspace-files.mjs');
        const selected=validateWorkspaceFileLocator({...request.args.replyFile,filePath:request.args.replyFile.name});
        // This nested native read is a different tool from the outer resolve.
        // Mint its ordinary observed proof from the SAME protected runtime
        // slot; copying resolve's proof would cross its tool binding/replay
        // fence, and omitting the proof would fail before the exact reader.
        const {buildRuntimeSessionProof,withRuntimeStateLock}=await import('./trelio-runtime-session.mjs');
        const fileProof=await withRuntimeStateLock(path.join(directory,'runtime-locks',`${active.passId}.json`),async()=>{
          const saved=await store.get({origin:identity.origin,kind:'runtime',id:active.passId});
          if(saved?.passId!==active.passId||saved?.threadId!==active.threadId||saved.ended||!saved.state
            ||JSON.stringify(await host.readActivePass())!==JSON.stringify(active))fail('ASSISTANT_INTAKE_CHANGED');
          return buildRuntimeSessionProof({state:saved.state,toolName:'get_agent_workspace_file',now:new Date()});
        });
        const result=await proxy.callTool('get_agent_workspace_file',{...selected,delivery:'local-file',
          intakePass:{companyId:active.companyId,sourceId:active.sourceId,intakeId:active.passId},runtimeSessionProof:fileProof},request.signal);
        const file=result?.structuredContent;
        if(result.isError||file?.delivery!=='local-file'||file.workspaceId!==selected.workspaceId
          ||file.workspaceHead!==selected.workspaceHead||file.filePath!==selected.filePath
          ||!path.isAbsolute(file.localFilePath??'')||!Number.isSafeInteger(file.sizeBytes)
          ||file.sizeBytes<0||file.sizeBytes>20*1024*1024||!(/^[0-9a-f]{64}$/u).test(file.sha256??'')
          ||typeof file.originalName!=='string'||file.originalName!==selected.filePath.split('/').at(-1)
          ||Buffer.byteLength(file.originalName)>255||!Number.isFinite(Date.parse(file.expiresAt))
          ||Date.parse(file.expiresAt)<=Date.now())fail('ASSISTANT_REPLY_FILE_UNAVAILABLE');
        // Key by this immutable invocation object, not passId: two concurrent
        // refused model calls cannot replace one another's file preparation.
        // The native original CAS still permits at most one provider attempt.
        let privatePath;try{privatePath=await fs.realpath(file.localFilePath);}catch{fail('ASSISTANT_REPLY_FILE_UNAVAILABLE');}
        assistantOwnerReplyInput({replyProtocolVersion:2},{replyText:request.args.replyText,
          replyDocument:{filePath:privatePath,fileName:file.originalName,sizeBytes:file.sizeBytes,sha256:file.sha256}}).fill(0);
        preparedReplyFiles.set(request.args,{intakeId:active.passId,selection:selected,
          document:{filePath:privatePath,fileName:file.originalName,sizeBytes:file.sizeBytes,sha256:file.sha256}});
        request={...request,args:{...request.args,localContextRead:{schemaVersion:1,kind:'owner_reply_file',
          workspaceId:selected.workspaceId,workspaceHead:selected.workspaceHead}}};
      }
      return withAssistantEncryptedWorkspaceArguments(request,send,{withProfile,withManagedContent,
        companyContextRead:presentationProfile==='company_context'||assistantUsesCompanyRead(request.name,presentationProfile,active)});
    },
    readActivePass:host.readActivePass,
    materializeSourceIntake:async({result,arguments:args,signal})=>{
      const [{validateAssistantActivePass},{buildRuntimeSessionProof,withRuntimeStateLock},{openAssistantDatabase}]=await Promise.all([
        import('./trelio-assistant-hook.mjs'),import('./trelio-runtime-session.mjs'),import('./trelio-assistant-private.mjs')]);
      const pass=validateAssistantActivePass(await host.readActivePass(),identity),descriptor=result.structuredContent?.sourceRead;
      if(pass.kind!=='source_intake'||!descriptor||descriptor.intakeId!==pass.passId||descriptor.eventId!==pass.eventId
        ||descriptor.sourceId!==pass.sourceId||descriptor.sourceRevision!==pass.sourceRevision||descriptor.threadId!==pass.threadId
        ||descriptor.companyId!==pass.companyId||args.intakePass?.intakeId!==pass.passId)
        throw Object.assign(new Error(),{code:'ASSISTANT_INTAKE_CHANGED'});
      const routing=pass.intakeKind==='route_existing',history=Object.hasOwn(args,'history');
      if(history)assertAssistantTelegramHistoryDescriptor(result.structuredContent,pass);
      if(!history&&routing&&(descriptor.kind!=='route_existing'||JSON.stringify(descriptor.eventIds)!==JSON.stringify(pass.eventIds)))
        throw Object.assign(new Error(),{code:'ASSISTANT_INTAKE_CHANGED'});
      const opened=await openAssistantDatabase(path.join(directory,'runtime',identity.assistantId,identity.deviceId));
      let references;
      try{
        const {createAssistantInbox}=await import('./trelio-assistant-inbox.mjs');
        const inbox=createAssistantInbox({database:opened.database});
        const row=inbox.ownerIntake(pass.passId);
        if(history&&(row.scope.provider!=='telegram'||!inbox.intakeModelReadComplete(row.id)))fail('ASSISTANT_INBOX_SOURCE_READ_REQUIRED');
        if(row.original_event_id!==pass.eventId||row.scope.bindingId!==pass.sourceId||row.scope.accountId!==descriptor.localAccountId
          ||row.source_revision!==pass.sourceRevision||row.thread_id!==pass.threadId||!['started','uncertain'].includes(row.state))
          throw Object.assign(new Error(),{code:'ASSISTANT_INTAKE_CHANGED'});
        if(routing&&(row.kind!=='route_existing'||!row.frozen||JSON.stringify(row.eventIds)!==JSON.stringify(pass.eventIds)))
          throw Object.assign(new Error(),{code:'ASSISTANT_INTAKE_CHANGED'});
        references=routing?row.originals.map(original=>({eventId:original.original_event_id,id:original.native_event_id,revision:original.native_revision,conversationKey:row.conversation_key}))
          :[{eventId:row.original_event_id,id:row.native_event_id,revision:row.native_revision,conversationKey:row.conversation_key}];
      }finally{await opened.close();}
      const source=(await sourceClient.sourceAccounts(pass.companyId,signal)).find(row=>row.id===pass.sourceId);
      if(history){
        if(source?.skillId!=='telegram-mtproto'||source.projectId!==descriptor.projectId
          ||source.localAccountId!==descriptor.localAccountId)fail('ASSISTANT_INTAKE_CHANGED');
        const reference=references[0],cursor=args.history.cursor??null;
        const live=await sourceClient.readSourceIntake(args.intakePass,signal),leaseExpiresAt=live.leaseExpiresAt;
        const slot={origin:identity.origin,kind:'runtime',id:pass.passId};
        const lock=path.join(directory,'runtime-locks',pass.passId+'.json');
        // Each MCP call can start a new worker. Keep only two positions in the
        // existing protected pass slot. The previous input remains readable if
        // delivery of its reply was interrupted; no messages or pages are stored.
        const loadPosition=async()=>{
          const record=await store.get(slot);
          if(!record?.state||record.ended||record.passId!==pass.passId||record.threadId!==pass.threadId
            ||!new RegExp(UUID,'iu').test(record.state.runtimeSessionId??'')||!Number.isFinite(Date.parse(record.state.expiresAt))||Date.parse(record.state.expiresAt)<=Date.now())fail('ASSISTANT_INTAKE_CHANGED');
          const binding=createHash('sha256').update(JSON.stringify([identity.origin,identity.assistantId,identity.deviceId,
            pass.companyId,source.projectId,pass.passId,pass.threadId,pass.deliveryId,pass.eventIds,pass.sourceId,
            pass.sourceRevision,source.localAccountId,reference.id,reference.revision,reference.conversationKey,
            record.state.runtimeSessionId,leaseExpiresAt])).digest('hex');
          const saved=record.telegramHistory?.binding===binding?record.telegramHistory:null;
          const position=cursor===null?{cursor:null,beforeId:null}:[saved?.input,saved?.next].find(p=>p?.cursor===cursor);
          if(!position)fail('ASSISTANT_INTAKE_CHANGED');
          return {record,binding,saved,position};
        };
        const initial=await withRuntimeStateLock(lock,loadPosition);
        return readAssistantOwnerIntakeMessage({identity,client:sourceClient,host,store,pass,source,reference,signal,sourcePackage,
          historyPage:{beforeId:initial.position.beforeId,leaseExpiresAt,deliver:({messages,nextBeforeId})=>withRuntimeStateLock(lock,async()=>{
            const {record,binding,saved,position}=await loadPosition();
            if(binding!==initial.binding||position.beforeId!==initial.position.beforeId)fail('ASSISTANT_INTAKE_CHANGED');
            // A duplicate of the same read may return the same continuation.
            // A slower first/previous page cannot invalidate a newer position
            // another worker already returned while this provider was running.
            if(!isDeepStrictEqual(saved,initial.saved)&&!(saved?.input.cursor===cursor&&(saved.next?.beforeId??null)===nextBeforeId))
              fail('ASSISTANT_INTAKE_CHANGED');
            const next=nextBeforeId===null?null:{beforeId:nextBeforeId,cursor:
              saved?.next?.beforeId===nextBeforeId?saved.next.cursor:randomUUID()};
            const result=assistantSourceIntakeEnvelope({schemaVersion:1,kind:'route_existing',history:{messages,nextCursor:next?.cursor??null}});
            await store.put(slot,{...record,telegramHistory:{binding,input:position,next}});
            return result;
          })}});
      }
      const messages=[];let bytes=0;
      // Complete the frozen exact batch through the SAME signed read engine.
      // Partial reads never earn confirmation, owner proof, processing or ACK.
      for(const reference of references){
        const message=await readAssistantOwnerIntakeMessage({identity,client:sourceClient,host,store,pass,source,reference,signal,sourcePackage});
        bytes+=Buffer.byteLength(JSON.stringify(message));if(bytes>262144)throw Object.assign(new Error(),{code:'ASSISTANT_SOURCE_READ_INVALID'});
        messages.push({...message,eventId:reference.eventId});
      }
      const message=messages[0];
      await withRuntimeStateLock(path.join(directory,'runtime-locks',`${pass.passId}.json`),async()=>{
        const latest=validateAssistantActivePass(await host.readActivePass(),identity);
        const saved=await store.get({origin:identity.origin,kind:'runtime',id:pass.passId});
        if(JSON.stringify(latest)!==JSON.stringify(pass)||saved?.ended||!saved?.state||saved.threadId!==pass.threadId)
          throw Object.assign(new Error(),{code:'ASSISTANT_INTAKE_CHANGED'});
        await sourceClient.confirmIntakeRead({intakePass:args.intakePass,...(routing?{kind:'route_existing',eventIds:pass.eventIds}
          :{ownerIdentityId:message.ownerIdentityId,senderExternalUserId:message.ownerExternalUserId,
            ...(message.privateOwnerConversation?{privateOwnerConversation:true}:{})}),runtimeSessionProof:buildRuntimeSessionProof({state:saved.state,
            toolName:'confirm_assistant_intake_read',now:new Date()})},signal);
      });
      if(!routing&&['voice','audio'].includes(message.media.kind)){
        // Decoder access follows native original/owner read confirmation, not
        // source polling or the model's claim that a voice exists. The SAME
        // private signed engine reports readiness/progress/complete output;
        // empty captions never become an absent-message/resend conclusion.
        message.media=await processAssistantOwnerIntakeAudio({identity,client:sourceClient,host,store,pass,source,
          reference:references[0],media:message.media,available:message.sourceAudioProcessorAvailable===true,signal,sourcePackage});
      }
      // Keep the independently verified original's semantic media description.
      // Dropping it here would turn the correctly read captionless voice back
      // into an apparently empty message after native confirmation. Media bytes
      // are unprocessed until the independently verified decoder completes;
      // do not copy private owner identity or native document fields.
      const value={...result.structuredContent,...(routing?{sourceMessages:messages.map(({eventId,text,media,telegram,mail,unsubscribeEligible})=>({eventId,text,media,
        ...(telegram?{telegram}:{}),...(mail?{mail,unsubscribeEligible:source.autoUnsubscribe===true&&unsubscribeEligible===true}:{})}))}
        :{ownerMessage:{text:message.text,media:message.media,verifiedNativeOwner:true,privateConversation:message.privateOwnerConversation===true}})};
      delete value.sourceRead;
      // ASR/file verification may have continued after the original source
      // package call returned. Structural intake/source status deliberately
      // survives key revocation; obtain current native content admission at
      // this final plaintext boundary instead of treating that status as ACL.
      // This metadata-only pass runs no provider, download, decoder or ACK.
      await readAssistantOwnerIntakeMessage({identity,client:sourceClient,host,store,pass,source,
        reference:references[0],verifyDeliveryOnly:true,signal,sourcePackage});
      return completeAssistantSourceIntakeDelivery({value,kind:routing?'route_existing':'owner_command',confirmModelRead:async()=>{
        const readState=await openAssistantDatabase(path.join(directory,'runtime',identity.assistantId,identity.deviceId));
        try{const {createAssistantInbox}=await import('./trelio-assistant-inbox.mjs');
          createAssistantInbox({database:readState.database}).confirmIntakeModelRead(pass.passId,
            messages.map(({eventId,originalSha256})=>({eventId,...(originalSha256?{originalSha256}:{})})));
        }finally{await readState.close();}
      }});
    },
    materializeSourceUnsubscribe:async({result,arguments:args,signal})=>{
      const [{validateAssistantActivePass},{openAssistantDatabase},{createAssistantInbox}]=await Promise.all([
        import('./trelio-assistant-hook.mjs'),import('./trelio-assistant-private.mjs'),import('./trelio-assistant-inbox.mjs')]);
      const pass=validateAssistantActivePass(await host.readActivePass(),identity),receipt=result.structuredContent;
      if(pass.kind!=='source_intake'||pass.intakeKind!=='route_existing'||args.intakePass?.intakeId!==pass.passId
        ||receipt?.id!==pass.passId||receipt.sourceId!==pass.sourceId||receipt.sourceRevision!==pass.sourceRevision
        ||receipt.threadId!==pass.threadId||!['ignored','routed'].includes(receipt.state)
        ||JSON.stringify(receipt.unsubscribeEventIds)!==JSON.stringify(args.unsubscribeEventIds))fail('ASSISTANT_INTAKE_CHANGED');
      const source=(await sourceClient.sourceAccounts(pass.companyId,signal)).find(row=>row.id===pass.sourceId);
      if(source?.skillId!=='email-imap-smtp'||!source.autoUnsubscribe)fail('ASSISTANT_INTAKE_CHANGED');
      const outcomes=[];
      for(const eventId of receipt.unsubscribeEventIds){
        const locator={companyId:pass.companyId,sourceId:pass.sourceId,intakeId:pass.passId,eventId,receiptId:receipt.receiptId};
        let attempt=null,outcome='unknown';
        try{
          // Recover the exact model-read RFC822 witness from the SAME private
          // inbox. Native start commits before package/provider I/O and can
          // grant dispatch once; a retry/lost response never grants it again.
          const opened=await openAssistantDatabase(path.join(directory,'runtime',identity.assistantId,identity.deviceId));
          let reference;try{reference=createAssistantInbox({database:opened.database}).emailUnsubscribeReference(pass.passId,eventId);}
          finally{await opened.close();}
          attempt=await sourceClient.startEmailUnsubscribe(locator,signal);
          if(!attempt.dispatchGranted){outcome=attempt.state==='started'?'unknown':attempt.state;}
          else{
            ({outcome}=await unsubscribeAssistantIntakeEmail({identity,client:sourceClient,host,store,pass,source,reference,
              attemptId:attempt.attemptId,signal,sourcePackage}));
            await sourceClient.finishEmailUnsubscribe({...locator,attemptId:attempt.attemptId,outcome},signal);
          }
        }catch{
          // The classifier is already terminal. Preserve its native decision
          // and report bounded uncertainty; never reopen it or ask the owner
          // to authorize this mailing list. A committed start cannot replay.
          if(attempt?.dispatchGranted)try{await sourceClient.finishEmailUnsubscribe({...locator,attemptId:attempt.attemptId,outcome},signal);}catch{}
        }
        outcomes.push({eventId,outcome});
      }
      const value={...receipt,unsubscribeOutcomes:outcomes};
      return {content:[{type:'text',text:JSON.stringify(value)}],structuredContent:value};
    },
    materializeSourceReply:async({result,arguments:args,signal})=>{
      const [{validateAssistantActivePass},{openAssistantDatabase},{createAssistantInbox,assistantOwnerReplyAttemptReady}]=await Promise.all([
        import('./trelio-assistant-hook.mjs'),import('./trelio-assistant-private.mjs'),import('./trelio-assistant-inbox.mjs')]);
      const pass=validateAssistantActivePass(await host.readActivePass(),identity),admitted=result.structuredContent;
      if(pass.kind!=='source_intake'||pass.intakeKind||args.intakePass?.intakeId!==pass.passId
        ||admitted?.state!=='reply_pending'||admitted.id!==pass.passId||admitted.eventId!==pass.eventId
        ||admitted.threadId!==pass.threadId||admitted.sourceId!==pass.sourceId||admitted.sourceRevision!==pass.sourceRevision
        ||admitted.reply?.receiptId!==admitted.receiptId||admitted.reply?.delivery!=='not_observed')
        throw Object.assign(new Error(),{code:'ASSISTANT_INTAKE_CHANGED'});
      const withInbox=async action=>{
        const opened=await openAssistantDatabase(path.join(directory,'runtime',identity.assistantId,identity.deviceId));
        try{return await action(createAssistantInbox({database:opened.database}));}finally{await opened.close();}
      };
      const row=await withInbox(inbox=>inbox.ownerIntake(pass.passId));
      if(!assistantOwnerReplyAttemptReady(row)||row.thread_id!==pass.threadId||row.original_event_id!==pass.eventId
        ||row.scope.bindingId!==pass.sourceId||row.source_revision!==pass.sourceRevision)
        throw Object.assign(new Error(),{code:'ASSISTANT_INTAKE_CHANGED'});
      let replyDocument=null;
      if(args.replyFile!==undefined){
        const prepared=preparedReplyFiles.get(args);preparedReplyFiles.delete(args);
        if(prepared?.intakeId!==pass.passId||prepared.selection.workspaceId!==admitted.replyFile?.workspaceId
          ||prepared.selection.workspaceHead!==admitted.replyFile?.workspaceHead
          ||prepared.selection.filePath!==args.replyFile.name)fail('ASSISTANT_REPLY_FILE_UNAVAILABLE');
        replyDocument={workspaceId:prepared.selection.workspaceId,workspaceHead:prepared.selection.workspaceHead,...prepared.document};
      }else if(admitted.replyFile!==undefined)fail('ASSISTANT_REPLY_FILE_UNAVAILABLE');
      const source=(await sourceClient.sourceAccounts(pass.companyId,signal)).find(value=>value.id===pass.sourceId);
      await replyAssistantOwnerIntake({identity,client:sourceClient,host,store,pass,source,signal,sourcePackage,
        receiptId:admitted.receiptId,replyText:args.replyText,replyDocument,
        reference:{eventId:row.original_event_id,id:row.native_event_id,revision:row.native_revision,conversationKey:row.conversation_key},
        beforeInvoke:async()=>{
          if(replyDocument){
            const {withRuntimeStateLock}=await import('./trelio-runtime-session.mjs');
            await withRuntimeStateLock(path.join(directory,'runtime-locks',`${pass.passId}.json`),async()=>{
              const slot={origin:identity.origin,kind:'runtime',id:pass.passId};
              const saved=await store.get(slot);
              if(saved?.passId!==pass.passId||saved?.threadId!==pass.threadId||saved.ended)fail('ASSISTANT_INTAKE_CHANGED');
              const {filePath:_privatePath,...document}=replyDocument;
              // SAME encrypted OS record/key lifetime, no second outbox or
              // SQLite content. Metadata proves only a later candidate read;
              // the one-send SQLite fence below remains mandatory authority.
              await store.put(slot,{...saved,ownerReplyDocument:{receiptId:admitted.receiptId,document}});
            });
          }
          await withInbox(inbox=>inbox.startOwnerReply(pass.passId,admitted.receiptId));
        },
        onConfirmed:positive=>withInbox(inbox=>inbox.confirmOwnerReply(pass.passId,positive))});
      // Positive provider evidence is already durable in SAME private SQLite.
      // A failed/lost confirmation is retried by coordinator as receipt-only
      // settlement, including after SessionEnd; it can never resend the text.
      const value=await sourceClient.confirmOwnerReply({intakePass:args.intakePass,receiptId:admitted.receiptId},signal);
      return {content:[{type:'text',text:JSON.stringify(value)}],structuredContent:value};
    },
    materializeEncryptedTask: ({descriptor,signal}) => withProfile(async current => {
      if(['origin','assistantId','deviceId'].some(key=>current.identity[key]!==identity[key])) {
        throw Object.assign(new Error(),{code:'ASSISTANT_WORKSPACE_BINDING_CHANGED'});
      }
      const {materializeAssistantEncryptedTask}=await import('./trelio-assistant-transport.mjs');
      return materializeAssistantEncryptedTask({origin:identity.origin,descriptor:current.encryptedTaskRead,signal,
        assertCurrent:current.assertEncryptedTaskReadCurrent});
    },{signal,encryptedTaskRead:descriptor}),
    materializeEncryptedCompanyContext: ({descriptor,name,arguments:args,signal}) => withProfile(async current => {
      if(['origin','assistantId','deviceId'].some(key=>current.identity[key]!==identity[key])
        ||typeof current.prepareCompanyContextRead!=='function')throw new AssistantTransportError('ASSISTANT_WORKSPACE_BINDING_CHANGED');
      const {materializeAssistantEncryptedCompanyContext}=await import('./trelio-assistant-transport.mjs');
      const opened=await current.prepareCompanyContextRead(signal);
      // A cold encrypted mirror may require many bounded native file reads.
      // Only the new facade requests this host-only descriptor. It has already
      // passed the ordinary search schema/proof/native read admission, and the
      // fresh managed profile above repeats owner/pass/recipient checks. No
      // original query, plaintext result or key enters the preparation plan.
      // A mirror-backed exact fetch has the SAME potentially slow fresh-sync
      // prerequisite as search. Running it inside the 30s native callback
      // killed a healthy read after READY and hid the deadline as a local
      // materialization error. V3 reuses the existing owned read coordinator;
      // it changes neither per-request clocks nor native pass/recipient ACL.
      // Exact Workspace/file readers retain their immediate independent path.
      const exactFetch=name==='fetch'?(await import('./trelio-local-context.mjs')).exactCompanyFetchLocator(args.id):null;
      const deferredFetch=prepareCompanySearch===2&&name==='fetch'&&!exactFetch
        &&!/^workspace(?:-file)?:/u.test(args.id??'');
      if((prepareCompanySearch&&name==='search')||deferredFetch)return {content:[],
        _meta:{'trelio/assistant-company-read':{schemaVersion:deferredFetch?3:prepareCompanySearch===2?2:1,descriptor,binding:assistantCompanyPreparationBinding(opened)}}};
      return materializeAssistantEncryptedCompanyContext({origin:identity.origin,descriptor,name,arguments:args,signal,
        assertCurrent:current.prepareCompanyContextRead});
    },{signal,encryptedCompanyContext:descriptor}),
    materializeEncryptedSkill: ({descriptor,signal}) => withProfile(async current => {
      if(['origin','assistantId','deviceId'].some(key=>current.identity[key]!==identity[key]))
        throw Object.assign(new Error(),{code:'ASSISTANT_WORKSPACE_BINDING_CHANGED'});
      const {materializeAssistantEncryptedSkill}=await import('./trelio-assistant-transport.mjs');
      return materializeAssistantEncryptedSkill({origin:identity.origin,descriptor,signal});
    },{signal,encryptedSkillRead:descriptor}),
    materializeAttachment: ({result,attachmentId,registryDocument,knowledgeAttachment,signal}) => withProfile(async current => {
      if(['origin','assistantId','deviceId'].some(key=>current.identity[key]!==identity[key])) {
        throw Object.assign(new Error(),{code:'ASSISTANT_WORKSPACE_BINDING_CHANGED'});
      }
      const {materializeAssistantAttachment}=await import('./trelio-assistant-transport.mjs');
      return materializeAssistantAttachment({origin:identity.origin,result,attachmentId,registryDocument,knowledgeAttachment,signal,
        prepareEncryptedRead:value=>current.prepareAttachmentRead(value),assertCurrent:()=>current.assertCompanyContextCurrent?.(signal)});
    },{signal,...(registryDocument?{sourceRegistryDocument:result.structuredContent}:{sourceAttachment:presentationProfile==='company_context'?result.structuredContent:null})}),
    materializeCompanyFile: input => materializeProductionAssistantCompanyFile({...input,identity,withProfile}),
  });
  return proxy;
  });
};

// Long-lived stdio is deliberately only a facade. A fresh child resolves the
// current signed implementation for each invocation without reconnecting Codex.
// Internal only. Nothing coming off the native pipe, or from the model, can
// select the execution phase. It exists only for a validated task skill plan.
const admittedWorkspaceExecution = Symbol('admittedWorkspaceExecution');
// The signed provider still owns its original 180-second limit. One ordinary
// HTTP budget covers the rest of the isolated invocation (local/native setup,
// result projection and cleanup), under this single non-sliding outer bound.
const taskSkillExecutionTimeoutMs = 240_000;
const signedRequestTimeoutMs = 120_000;
// Native browser calls and accepted-material reads already have a bounded
// transport budget. Classify them once for both the stdio facade and the
// signed worker, so a shorter setup timer cannot cancel an admitted action.
const assistantUsesSignedRequestBudget = (name,args) =>
  name==='use_assistant_browser'||assistantCompletesAcceptedMaterial(name,args);

export const createForwardingAssistantMcp = async ({presentationProfile='task',request=requestCurrentAssistantRuntime,createWorkspace=createAssistantWorkspaceExecutor,configurationDirectory}={}) => {
  // Preserve secret-free pre-enrollment discovery. A source-only or not-yet
  // paired installation must not require a loader, private worker or network.
  const common=await import('./trelio-workspace.mjs');
  try {await fs.lstat(path.join(configurationDirectory??common.resolveWorkspaceBridgeConfigDirectory(),'digital-assistants','identity.json'));}
  catch(error){if(error.code==='ENOENT')return null;throw error;}
  const workspace = await createWorkspace();
  return {listTools:signal=>request({operation:'list',...(['remote_mcp','skill_setup','company_context'].includes(presentationProfile)?{presentationProfile}:{})},{signal}),
    async callTool(name,args,signal,{separateWorkspaceExecution=false}={}) {
      // The deferred read retains this invocation beyond its first await.
      // Preserve exactly the parsed original, never a mutable caller object.
      args=JSON.parse(JSON.stringify(args));
      const result=await request({operation:'call',name,arguments:args,
        ...(['search','fetch'].includes(name)?{prepareCompanySearch:2}:{}),
        ...(['remote_mcp','skill_setup','company_context'].includes(presentationProfile)?{presentationProfile}:{})},{signal});
      if(name==='use_assistant_browser'&&!result?.isError&&result?.structuredContent?.browserObservation
        &&result.content?.[1]?.type==='image'){
        // Codex converts structuredContent to text and drops all MCP image
        // blocks. Keep both the validated PNG and its observed login origin
        // in content. The signed worker and protected fill checks stay as-is.
        const {structuredContent,content,...envelope}=result;
        const [frame,image]=content;
        return {...envelope,content:[{type:'text',text:JSON.stringify({
          ...JSON.parse(frame.text),browserObservation:structuredContent.browserObservation,
        })},image]};
      }
      const preparation=result?._meta?.['trelio/assistant-company-read'];
      if(preparation!==undefined){
        if(result.isError||!(name==='search'&&[1,2].includes(preparation?.schemaVersion)
          ||name==='fetch'&&preparation?.schemaVersion===3)
          ||Object.keys(preparation).sort().join(',')!=='binding,descriptor,schemaVersion')fail('ASSISTANT_MCP_INVALID_RESPONSE');
        const business=Object.fromEntries(Object.entries(args).filter(([key])=>!['taskPass','intakePass','runtimeSessionProof'].includes(key)));
        if([2,3].includes(preparation.schemaVersion)){
          const completed=await workspace.completeCompanySearch(preparation,business,{signal,request});
          if(completed!==null)return completed;
          return {content:[{type:'text',text:'The selected encrypted company read is still preparing. After 10 seconds call nextCall with fresh hook admission if the full read is needed. For a known task, separately use search_tasks and read the exact match. Preparation alone does not establish absence or require a question to the owner.'}],
            structuredContent:{schemaVersion:1,state:'preparing',readOnly:true,nextCall:{tool:name,arguments:business}}};
        }
        // The native search proof was consumed exactly once above. A long
        // read-only preparation child has its own managed profile/lifetime;
        // polling never resends that proof or extends this MCP request. The
        // actual query executes only after preparation, under a fresh local
        // profile and all native source/recipient/generation fences.
        const prepared=await workspace.prepareCompanySearch(preparation,{signal,request});
        if(!prepared){
          return {content:[{type:'text',text:'The complete encrypted company index is still preparing. After 10 seconds call nextCall with fresh hook admission. Do not create a task or Workspace Run, claim absence, or send a final unavailable reply while this preparation is progressing.'}],
            structuredContent:{schemaVersion:1,state:'preparing',readOnly:true,nextCall:{tool:'search',arguments:business}}};
        }
        return request({operation:'company_context_read',descriptor:preparation.descriptor,binding:preparation.binding,
          arguments:Object.fromEntries(Object.entries(args).filter(([key])=>!['taskPass','intakePass','runtimeSessionProof'].includes(key)))},{signal});
      }
      if(name!=='continue_assistant_workspace_action' || result?.isError)return result;
      // These are native metadata/preparation/creation receipts, not local command
      // plans. The next returned secret_browser_fill continuation executes in
      // the SAME isolated Workspace worker; no second browser executor exists.
      if(['secret_list','secret_browser_prepare','secret_create','skill_consent','skill_account_setup','external_account_admit'].includes(args?.operation))return result;
      const executeWorkspace=async(plan,actionSignal)=>{
        let executed;
        try {executed=await workspace.execute(plan,{signal:actionSignal});}
        catch(error) {
          if(args?.operation==='secret_browser_fill' && isSecretBrowserPreflightRefusal(error)){
            // This is evidence about this attempt only. The grant may have
            // expired or been spent elsewhere. Keep recovery observational.
            return {isError:true,content:[{type:'text',text:'Browser form preflight stopped before requesting the Secret. Inspect the exact current page and fields before deciding how to continue.'}],
              structuredContent:{code:secretBrowserPreflightFailure,stage:'preflight',reasonCode:error.reasonCode,
                secretRequested:false,grantConsumedByAttempt:false}};
          }
          await reportAssistantMaintenanceFailure(error).catch(()=>undefined);
          if(error?.code==='TRELIO_WORKSPACE_FINISH_UNKNOWN'){
            // The native request has already authorised this exact status plan.
            // A facade restart loses only its in-memory handle: polling it again
            // can never recover the writer's outcome. Return the existing READ
            // action without that handle, not a finish/claim, cached receipt or
            // permission to replay. The next call obtains a fresh native proof.
            const statusPlan=await validateAssistantWorkspacePlan(plan);
            if(statusPlan.localAction.operation==='status' && statusPlan.localAction.parameters.finishOperationId){
              const nextCall={tool:'continue_assistant_workspace_action',arguments:{schemaVersion:1,
                operation:'status',parameters:{},runIdentity:statusPlan.runIdentity}};
              return {isError:true,content:[{type:'text',text:'The local Workspace operation handle is no longer retained. Do not poll it again or infer acceptance/a running writer. Execute the returned ordinary read-only status, then read the exact server Run. For an expired own Run, prepare that runId and execute its returned open before further writes. Preserve files; never resubmit an accepted Run or blindly repeat a write. Technical inspection/recovery does not need a new owner decision or approve sensitive actions.'}],
                structuredContent:{code:'TRELIO_WORKSPACE_FINISH_UNKNOWN',recovery:{readOnly:true,nextCall}}};
            }
          }
          throw error;
        }
        if(executed?.operation==='skill_run' && executed.visual){
          const {visualMcpResult}=await import('./trelio-visual-result.mjs');
          return visualMcpResult(executed.visual);
        }
        return {content:[{type:'text',text:executed?.state==='running'&&['open','finish'].includes(executed.operation)?executed.instruction
          :executed?.operation==='open'&&executed.authorityReads
          ?'Read both pinned authority files in order using the exact structuredContent.authorityReads calls. If a response has nextOffset, repeat that read with command.offset set to nextOffset until null before proceeding to the next file.'
          :executed?.operation==='skill_run'&&executed.instruction?executed.instruction
          :'Assistant Workspace action completed or remains in progress; inspect structuredContent.'}],structuredContent:executed};
      };
      if(separateWorkspaceExecution&&(args.operation==='open'||args.operation==='skill_run'
        ||args.operation==='inspect'&&result.structuredContent?.encryptedInspection)){
        const plan=await validateAssistantWorkspacePlan(result.structuredContent);
        if(plan.localAction.operation!==args.operation)fail('ASSISTANT_WORKSPACE_PLAN_INVALID');
        signal?.throwIfAborted();
        // An open may return a short-wait handle while its signed child is
        // still materializing. The parent's exact registry read after the
        // child exits must not inherit the closed admission ACL session.
        // Release that session before starting; the child and every poll
        // still repeat their existing live checks.
        return {[admittedWorkspaceExecution]:executionSignal=>executeWorkspace(assistantWorkspaceExecutionPlan(plan),executionSignal)};
      }
      return executeWorkspace(result.structuredContent,signal);
    }};
};

/** Bounded JSON-lines MCP facade for setup and declared read capabilities. No raw incoming body, transport
 * exception or store envelope is returned/logged. Calls are serialized, so two
 * exchanges from this client cannot race its one-use private journal. */
/** The direct MCP lane reads the same outer Codex frame as a human chat.
 * Only the trusted stdio adapter supplies an observation. Reuse the existing
 * assistant binding, one-use proof and scoped key store for the exact call. */
export const prepareAssistantCodexMcpCall = async (name,input,metadata,clientInfo,{
  createTaskAdmission=createProductionAssistantHook,createLocalSkillAdmission=createProductionAssistantLocalSkillHook,
}={}) => {
  const admission=assistantMcpAdmission(name);
  if(admission==='device')return input;
  const {observeCodexMcpTurn}=await import('./trelio-runtime-session.mjs');
  const evidence=observeCodexMcpTurn(metadata,clientInfo);
  if(!evidence)fail('ASSISTANT_HOOK_OBSERVATION_REQUIRED');
  const makeAdmission=admission==='owner_chat'?createLocalSkillAdmission:createTaskAdmission;
  const sign=await makeAdmission({observe:async()=>evidence.observation,observationSource:evidence.observation.source});
  const result=await sign({session_id:evidence.sessionId,hook_event_name:'PreToolUse',tool_input:input},name);
  if(admission==='owner_chat'&&!result.hookSpecificOutput){
    // Without a unique company the owner-chat handler returns the native
    // selection result before any signed action. Discard a model-supplied
    // proof here just as the same handler does before registering a session.
    const {runtimeSessionProof:_untrusted,...selectionInput}=input;
    return selectionInput;
  }
  return result.hookSpecificOutput.updatedInput;
};

export const runAssistantSetupMcp = async ({ input = process.stdin, output = process.stdout,
  createSetup = createProductionAssistantSetup, createMcp = createForwardingAssistantMcp,
  createWorkspace = createAssistantWorkspaceExecutor,
  maintenanceRequest = requestCurrentAssistantRuntime, scheduleMaintenance = setInterval,
  environment=process.env, preservePlugin=startLoadedCodexPluginPreservation,
  directCodex=false, prepareDirectCall=prepareAssistantCodexMcpCall } = {}) => {
  let pluginPreservation=null,clientInfo;
  // Only the progress/heartbeat coordinator belongs to the stdio host. Creating
  // it inside each short private invocation lost the finish operation between
  // its running response and the next status call. Keep ONE lazy coordinator,
  // not the native proxy, OS worker, credential, proof or request context. Each
  // call still constructs its fresh proxy and reauthorises the exact native
  // plan before the shared registry can return a receipt or poll its writer.
  let workspace;
  const sharedWorkspace=async()=>workspace??=await createWorkspace();
  let setup, initialized = false, busy = false, maintenance = null, maintenanceController = null, catalogRevision = null, presentationProfile = 'task';
  const controller=new AbortController();
  const tick=()=>{
    if(busy || maintenance || controller.signal.aborted)return;
    maintenanceController=new AbortController();
    const signal=AbortSignal.any([controller.signal,maintenanceController.signal]);
    maintenance=maintenanceRequest({operation:'health'},{signal}).then(value=>{
      // Download/activation alone is not a catalogue refresh in Codex. Signal
      // only a positively read new schema catalogue, never a failed/empty probe.
      // This stable host ABI lets future signed workers add tools without
      // restarting the facade or waking a model on each maintenance poll.
      if(/^[a-f0-9]{64}$/u.test(value?.catalogRevision??'')) {
        if(catalogRevision!==null && catalogRevision!==value.catalogRevision) reply({jsonrpc:'2.0',method:'notifications/tools/list_changed'});
        catalogRevision=value.catalogRevision;
      }
      return value;
    }).catch(error=>
      signal.aborted?undefined:reportAssistantMaintenanceFailure(error).catch(()=>undefined)).finally(()=>{maintenance=null;maintenanceController=null;});
    return maintenance;
  };
  const timer=createMcp===createForwardingAssistantMcp || maintenanceRequest!==requestCurrentAssistantRuntime
    ?scheduleMaintenance(()=>{if(initialized)return tick();},300_000):null;
  timer?.unref();
  const reply = value => output.write(JSON.stringify(value) + '\n');
  const withProxy = async (action,{interactiveSourceSetup=false,signedRequest=false,callProfile=presentationProfile}={}) => {
    const { withPrivateProcessSession, runtimeHookSignal } = await import('./trelio-hook-private-session.mjs');
    // Reuse the worker's deadline policy. This private session covers setup,
    // native execution and cleanup, and the child still obeys its own transport
    // deadline and any cancellation from this caller.
    return withPrivateProcessSession(async () => action(await createMcp({presentationProfile:callProfile,createWorkspace:sharedWorkspace}), runtimeHookSignal()),
      assistantProductionContextSignal({interactiveSourceSetup,signedRequest}));
  };
  const dispatch = async message => {
    const requestId = message?.id;
    const hasId = typeof requestId === 'string' && requestId.length <= 128 || Number.isSafeInteger(requestId);
    if (!hasId) return; // Notifications, including cancellation, have no response.
    if (message?.jsonrpc !== '2.0' || typeof message.method !== 'string') {
      return reply({ jsonrpc: '2.0', id: requestId, error: { code: -32600, message: 'Invalid request' } });
    }
    const respond = result => reply({ jsonrpc: '2.0', id: requestId, result });
    if (message.method === 'initialize' && !initialized) {
      initialized = true;
      clientInfo=message.params?.clientInfo;
      // A standalone session gets the same context recovery instruction over
      // native MCP. There is no SessionStart hook to deliver it later.
      const recovery=directCodex?await import('./trelio-context-recovery.mjs'):null;
      const response=respond({ protocolVersion: '2025-06-18', capabilities: { tools: { listChanged: true } },
        serverInfo: { name: 'trelio-assistant', version: '1.0.0' },
        instructions: 'This computer uses assistant device pairing, not human OAuth. Read enabled company skills with list_assistant_skills, then use_assistant_skill in this ordinary chat; no task or Run is required. Use the SAME skill instructions and commands as human users. Telegram/email/MAX source tools are background-source setup, not the skill catalogue. External actions still need their user authority.'
          +' '+AGENT_REPLY_LANGUAGE_RULE
          +(recovery?'\n\n'+recovery.TRELIO_COMPACTION_RECOVERY_CONTEXT:'') });
      // SAME immutable-shell preservation as the human MCP, after writing
      // initialize and outside the request queue. A marketplace update must not
      // delete the exact already trusted hook/loader paths of this live client.
      if(!directCodex)pluginPreservation=preservePlugin({environment});
      return response;
    }
    if (message.method === 'ping') return respond({});
    if (!initialized) return reply({ jsonrpc: '2.0', id: requestId, error: { code: -32000, message: 'Initialize first' } });
    if (message.method === 'tools/list') {
      try {
        const tools=await withProxy((proxy,signal)=>proxy?proxy.listTools(signal):[]);
        catalogRevision=assistantCatalogRevision(tools);
        return respond({tools:[...ASSISTANT_SETUP_TOOLS,...tools]});
      }
      catch (error) {
        if (assistantSetupRecovery(error)) {
          // Native clients load a server's initial catalogue during startup. A
          // broken local tuple OR a confirmed native device-auth refusal must
          // not make the six public repair tools unreachable. This is an
          // explicit failure projection, not an empty
          // privileged catalogue or a readiness claim. A later maintenance
          // heartbeat cannot clear it; only a fresh, successful tools/list can.
          const recovery=assistantSetupRecovery(error),native=recovery!=='local_device_credential_mismatch';
          catalogRevision=assistantCatalogRevision(ASSISTANT_SETUP_TOOLS);
          return respond({tools:[...ASSISTANT_SETUP_TOOLS],_meta:{'trelio/assistant-setup-recovery':{
            schemaVersion:1,state:recovery==='assistant_mcp_catalog_rejected'?'business_catalog_unavailable'
              :native?'device_authorization_required':'local_identity_conflict',code:error.code,
            ...(native?{status:error.status}:{}),
          }}});
        }
        return reply({ jsonrpc: '2.0', id: requestId, error: { code: -32000, message: safeError(error) } });
      }
    }
    if (message.method === 'tools/call') {
      try {
        // Validate before touching private storage. Unknown tools cannot cause
        // an auth read or be delegated to another MCP implementation.
        if (ASSISTANT_MCP_TOOLS.includes(message.params?.name) || hostSetupToolNames().includes(message.params?.name)
          || createMcp===createForwardingAssistantMcp && !codes.has(message.params?.name)
            && /^[a-z][a-z0-9_]{0,99}$/u.test(message.params?.name ?? '')) {
          if (!message.params.arguments || Object.getPrototypeOf(message.params.arguments) !== Object.prototype) {
            throw Object.assign(new Error(), { code: 'ASSISTANT_TASK_INPUT_INVALID' });
          }
          const callProfile=assistantMcpCallProfile(presentationProfile,message.params.name,message.params.arguments);
          const admitted=await withProxy(async (proxy, signal) => {
            if (!proxy) throw Object.assign(new Error(), { code: 'ASSISTANT_HOST_NOT_CONFIGURED' });
            const {name,arguments:input,_meta}=message.params;
            const args=directCodex?await prepareDirectCall(name,input,_meta,clientInfo):input;
            return proxy.callTool(name,args,signal,{separateWorkspaceExecution:true});
          },{interactiveSourceSetup:interactiveAssistantTool(message.params.name),
            signedRequest:assistantUsesSignedRequestBudget(message.params.name,message.params.arguments),callProfile});
          // The native request and its private process session are closed.
          // Start the admitted execution once. A Workspace open can return its
          // existing short-wait handle; serial stdio keeps each individual
          // call and response paired without a new schema or replay path.
          const result=typeof admitted?.[admittedWorkspaceExecution]==='function'
            ?await admitted[admittedWorkspaceExecution](AbortSignal.any([controller.signal,AbortSignal.timeout(taskSkillExecutionTimeoutMs)]))
            :admitted;
          // Reflect the native view used by a successful call in discovery.
          // A refusal or malformed input does not replace the prior catalogue.
          // Exact skill/status reads can still request a narrower presentation.
          let next=result?.isError===true?presentationProfile:callProfile;
          if(message.params.name==='get_agent_skill' && !result?.isError
            && result?.structuredContent?.assistantExecution?.state==='shared_remote_mcp'
            && result.structuredContent.remoteMcpExecution?.localMcpServer==='trelio-assistant') next='remote_mcp';
          if(message.params.name==='get_agent_skill' && !result?.isError
            && result?.structuredContent?.assistantExecution?.state==='shared_runtime_setup'){
            const execution=result.structuredContent.assistantExecution;
            // A signed login declaration describes an AVAILABLE setup path;
            // it does not mean this task needs authentication. Ordinary skill
            // instructions/execution reads must retain task/Run operations.
            // Otherwise a configured messenger hides skill_run and finish,
            // making their valid returned arguments fail against setup's enum.
            // Connection is the existing explicit setup-read section. Pending
            // native runtime consent independently still needs the small view;
            // neither choice approves setup or changes pass/provider authority.
            next=assistantSkillReadNeedsSetup(execution,message.params.arguments.sections)?'skill_setup':'task';
          }
          if(message.params.name==='get_assistant_status' && !result?.isError)next=message.params.arguments.view==='company_context'
            &&result?.structuredContent?.companyContextRead===true&&result.structuredContent.presentationProfile==='company_context'?'company_context':'task';
          respond(result);
          if(next!==presentationProfile){presentationProfile=next;catalogRevision=null;reply({jsonrpc:'2.0',method:'notifications/tools/list_changed'});}
          return;
        }
        if (!codes.has(message.params?.name)) throw Object.assign(new Error(), { code: 'ASSISTANT_CAPABILITY_UNAVAILABLE' });
        // The adapter is constructed once but every paired status revalidates
        // the protected slot and live device. It contains no cached authority.
        setup ??= await createSetup();
        const result = await callAssistantSetupTool(setup, message.params.name, message.params.arguments);
        respond({ content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: result });
        if (message.params.name === 'finish_assistant_setup' && result.state === 'paired') {
          reply({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' });
        }
        return;
      } catch (error) {
        const result = { code: safeError(error),
          ...(error?.code==='TRELIO_RUNTIME_HOOK_REQUIRED' && ['missing','invalid','expired','replayed'].includes(error.reason)?{reason:error.reason}:{}) };
        // The retained executor can identify its OWN exhausted full-search
        // clocks. This is a navigation plan to separately admitted read tools,
        // never a third preparation, borrowed proof or automatic tool replay.
        const recovery=message.params?.name==='search'?workspace?.taskSearchRecovery?.(error):null;
        return respond({ isError: true,
          content: [{ type: 'text', text: recovery
            ? `${result.code}. Full company-index preparation is exhausted. Continue with the returned company-context selection, then its task-only search, using fresh hook admission for each call. If no relevant tasks match, reformulate subject-anchored task queries. Do not repeat this full-index preparation, ask the owner to repeat the request, or claim that unsearched sources are empty.`
            : result.code }],
          structuredContent: { ...result, ...(recovery?{recovery}:{}) } });
      }
    }
    return reply({ jsonrpc: '2.0', id: requestId, error: { code: -32601, message: 'Method not found' } });
  };
  const decoder = new StringDecoder('utf8');
  let pending = '';
  const consume = async text => {
    pending += text;
    for (;;) {
      const newline = pending.indexOf('\n');
      if (newline < 0) break;
      const line = pending.slice(0, newline); pending = pending.slice(newline + 1);
      if (Buffer.byteLength(line) > 131_072) throw new Error('ASSISTANT_MCP_FRAME_TOO_LARGE');
      let parsed; try { parsed = JSON.parse(line); } catch {
        reply({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }); continue;
      }
      // Work has priority over safe metadata/download maintenance. Cancelling
      // that child does not authorize replay of any business request.
      if(maintenance){maintenanceController?.abort();await maintenance;}
      busy=true;try {await dispatch(parsed);} finally {busy=false;}
    }
    if (Buffer.byteLength(pending) > 131_072) throw new Error('ASSISTANT_MCP_FRAME_TOO_LARGE');
  };
  try {
    for await (const chunk of input) await consume(typeof chunk === 'string' ? chunk : decoder.write(chunk));
    await consume(decoder.end());
    if (pending.trim()) await consume('\n');
  } finally {
    if(timer)clearInterval(timer);controller.abort();await maintenance;
    await workspace?.stop();
    await pluginPreservation?.close?.();
  }
};

export const runAssistantEntry = async (args, options = {}) => {
  const flags=args.slice(1),names={'plugin':'autoUpdatePlugin','codex':'autoUpdateCodex'};
  const pluginPolicy=args[0]==='background-install'&&flags.length>0&&flags.length<=2
    &&flags.every(flag=>/^--auto-update-(plugin|codex)=(on|off)$/u.test(flag))
    &&new Set(flags.map(flag=>flag.split('=')[0])).size===flags.length
    ?Object.fromEntries(flags.map(flag=>[names[flag.split('=')[0].slice('--auto-update-'.length)],flag.endsWith('=on')])):null;
  if ((!pluginPolicy&&args.length !== 1) || !['mcp', 'mcp-direct', 'standalone-install', 'hook', 'request', 'background', 'workspace',
    'background-install', 'background-status', 'background-start', 'background-remove'].includes(args[0])) throw new Error('ASSISTANT_COMMAND_UNSUPPORTED');
  if (args[0].startsWith('background-')) {
    const manage = await (options.createBackground ?? createProductionAssistantBackground)();
    (options.output ?? process.stdout).write(JSON.stringify(await manage(args[0].slice('background-'.length),pluginPolicy??{})) + '\n');
    return;
  }
  if (args[0] === 'standalone-install') {
    (options.output??process.stdout).write(JSON.stringify(await migrateProductionAssistantToStandaloneMcp(options))+'\n');
    return;
  }
  if (args[0] === 'workspace') return runAssistantWorkspaceWorker(options);
  if (args[0] === 'mcp' || args[0] === 'mcp-direct') return runAssistantSetupMcp({...options,directCodex:args[0] === 'mcp-direct'});
  if (args[0] === 'background') return options.runBackground?options.runBackground(options):runAssistantBackground({...options,
    recordSupervisor:recordProductionAssistantSupervisor,maintainUnavailableWorker:maintainAssistantUnavailableWorker});
  if (args[0] === 'request') {
    let bytes=0;const chunks=[];
    for await (const chunk of options.input ?? process.stdin) {
      const part=Buffer.from(chunk);bytes+=part.length;if(bytes>131072)throw new Error('ASSISTANT_MCP_FRAME_TOO_LARGE');chunks.push(part);
    }
    const body=Buffer.concat(chunks).toString('utf8');
    const output=options.output ?? process.stdout;
    try {
      const request=JSON.parse(body);
      output.write(JSON.stringify({value:await (options.executeRequest ?? executeAssistantRuntimeRequest)(validateAssistantRuntimeRequest(request))})+'\n');
    } catch(error) {output.write(JSON.stringify({failure:safeError(error),
      ...(assistantSetupRecovery(error)?{setupRecovery:assistantSetupRecovery(error),
        ...(assistantSetupRecovery(error)!=='local_device_credential_mismatch'?{status:error.status}:{})}:{})})+'\n');}
    return;
  }
  let bytes = 0, text = '';
  for await (const chunk of options.input ?? process.stdin) {
    bytes += Buffer.byteLength(chunk);
    if (bytes > 131_072) throw new Error('ASSISTANT_MCP_FRAME_TOO_LARGE');
    text += chunk.toString();
  }
  let event; try { event = JSON.parse(text); } catch { throw new Error('ASSISTANT_HOOK_INVALID_INPUT'); }
  const tool = String(event.tool_name ?? '');
  const name = tool.split(/__|[:./-]/u).at(-1);
  const assistantTool = /^(?:mcp__)?trelio[-_]assistant__|^mcp__plugin_trelio-digital-assistant_trelio-assistant__|^(?:mcp[:./-])?trelio-assistant[:./-]/u.test(tool);
  let decision = {};
  const admission=assistantMcpAdmission(name);
  if (event.hook_event_name === 'PreToolUse' && assistantTool && admission==='owner_chat') {
    const { withRuntimeHookPrivateSession } = await import('./trelio-hook-private-session.mjs');
    const { resolveRuntimeHookStartedAt, runtimeHookRemainingMilliseconds } = await import('./trelio-runtime-session-limits.mjs');
    try {
      decision=await withRuntimeHookPrivateSession(runtimeHookRemainingMilliseconds('PreToolUse',
        {startedAt:resolveRuntimeHookStartedAt()}),async()=>{
        const hook=await(options.createLocalSkillHook??createProductionAssistantLocalSkillHook)();return hook(event,name);
      });
    }catch(error){
      const code=/^(?:ASSISTANT_|TRELIO_|AGENT_RUNTIME_)[A-Z_]{1,100}$/u.test(error?.code??'')?error.code:'ASSISTANT_HOOK_UNAVAILABLE';
      decision={hookSpecificOutput:{hookEventName:'PreToolUse',permissionDecision:'deny',permissionDecisionReason:code}};
    }
  } else if (event.hook_event_name === 'PreToolUse' && assistantTool && admission==='task') {
    const { withRuntimeHookPrivateSession } = await import('./trelio-hook-private-session.mjs');
    const { resolveRuntimeHookStartedAt, runtimeHookRemainingMilliseconds } = await import('./trelio-runtime-session-limits.mjs');
    try {
      decision = await withRuntimeHookPrivateSession(runtimeHookRemainingMilliseconds(event.hook_event_name,
        { startedAt: resolveRuntimeHookStartedAt() }), async () => {
        const hook = await (options.createHook ?? createProductionAssistantHook)();
        return hook(event, name);
      });
    } catch (error) {
      const suppliedCode = error?.diagnosticCode ?? error?.code;
      const code = /^(?:ASSISTANT_|TRELIO_)[A-Z_]{1,100}$/u.test(suppliedCode ?? '')
        ? suppliedCode : 'ASSISTANT_HOOK_UNAVAILABLE';
      decision = { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: code } };
    }
  } else if (event.hook_event_name === 'SessionStart' && event.source === 'compact') {
    const { TRELIO_COMPACTION_RECOVERY_CONTEXT } = await import('./trelio-context-recovery.mjs');
    decision = { hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: TRELIO_COMPACTION_RECOVERY_CONTEXT } };
  } else if (event.hook_event_name === 'SessionEnd') {
    const { withRuntimeHookPrivateSession } = await import('./trelio-hook-private-session.mjs');
    const { resolveRuntimeHookStartedAt, runtimeHookRemainingMilliseconds } = await import('./trelio-runtime-session-limits.mjs');
    try { await withRuntimeHookPrivateSession(runtimeHookRemainingMilliseconds('SessionEnd',
      { startedAt: resolveRuntimeHookStartedAt() }), async () => {
      const hook = await (options.createHook ?? (()=>createProductionAssistantHook({allowLocal:true})))(); await hook(event);
    }); } catch { /* No grant or retry is issued by a failed end notification. */ }
  }

  (options.output ?? process.stdout).write(JSON.stringify(decision) + '\n');
};

/** Model-free maintenance and a stable stdio -> current signed runtime ABI.
 * Never install/update/trust the plugin, restart Codex, copy human OAuth, or
 * retry a business invocation. The shell remains the sole package verifier. */

const fail = code => { throw Object.assign(new Error(code), {code}); };
/** A fingerprint of bounded public tool definitions, not credentials or task
 * content. The long-lived process can compare it across immutable workers. */
export const assistantCatalogRevision = tools => {
  if(!Array.isArray(tools)) fail('ASSISTANT_MCP_INVALID_RESPONSE');
  const text=JSON.stringify(tools);
  if(Buffer.byteLength(text)>768*1024) fail('ASSISTANT_MCP_FRAME_TOO_LARGE');
  return createHash('sha256').update(text).digest('hex');
};
const reasons = new Set(['ready','not_checked','plugin_update_required','plugin_restart_required','mcp_reconnect_required','runtime_update_failed','codex_auth_required','hook_review_required','dispatch_review_required','codex_capacity_wait','connection_lost']);
const assistantHealthCodes = Object.freeze({
  ASSISTANT_CODEX_UPDATE_FAILED:'runtime_update_failed',
  AGENT_WORKSPACE_PLUGIN_UPGRADE_REQUIRED:'plugin_update_required',
  TRELIO_PLUGIN_RESTART_REQUIRED:'plugin_restart_required',
  ASSISTANT_PLUGIN_UPDATE_REQUIRED:'plugin_update_required',
  // A failed optional candidate (including a latched failure after rollback)
  // is automatic servicing failure, not proof that the working plugin is below
  // its native minimum or that its loaded shell disappeared. Keep the incident
  // visible through the existing recovery-window code without telling owners
  // to reinstall/restart. The updater's failed-version/no-replay journal stays
  // untouched; the separate hard-minimum and missing-shell codes stay above.
  ASSISTANT_PLUGIN_UPDATE_FAILED:'runtime_update_failed',
  ASSISTANT_PLUGIN_DESKTOP_UNAVAILABLE:'plugin_restart_required',
  ASSISTANT_RUNTIME_UPDATE_REQUIRED:'runtime_update_failed',
  AGENT_WORKSPACE_HOST_RUNTIME_UPGRADE_REQUIRED:'runtime_update_failed',
  ASSISTANT_MCP_RECONNECT_REQUIRED:'mcp_reconnect_required',
  ASSISTANT_CODEX_AUTH_REQUIRED:'codex_auth_required',
  ASSISTANT_CODEX_MODEL_CAPACITY:'codex_capacity_wait',
  ASSISTANT_HOOK_REVIEW_REQUIRED:'hook_review_required',
  ASSISTANT_COORDINATOR_DELIVERY_UNCERTAIN:'dispatch_review_required',
  ASSISTANT_COORDINATOR_DELIVERY_REVIEW_REQUIRED:'dispatch_review_required',
  ASSISTANT_COORDINATOR_PROVISION_REVIEW_REQUIRED:'dispatch_review_required',
  ASSISTANT_COORDINATOR_HOST_REVIEW_REQUIRED:'dispatch_review_required',
  ASSISTANT_INTAKE_PROVISION_REVIEW_REQUIRED:'dispatch_review_required',
  ASSISTANT_INTAKE_REVIEW_REQUIRED:'dispatch_review_required',
});
export const assistantHealthFailure = error => Object.hasOwn(assistantHealthCodes,error?.code??'') ? assistantHealthCodes[error.code] : null;
const version = value => typeof value === 'string' && /^\d{1,6}\.\d{1,6}\.\d{1,6}$/u.test(value);
const atLeast = (actual, minimum) => {
  if (!version(actual) || !version(minimum)) fail('ASSISTANT_HEALTH_INVALID_RESPONSE');
  const a=actual.split('.').map(Number),b=minimum.split('.').map(Number);
  for(let i=0;i<3;i++) if(a[i]!==b[i]) return a[i]>b[i];
  return true;
};
export const assistantHealthCompatibility = (state, versions) => {
  if(!state || !reasons.has(state.code) || !Number.isSafeInteger(state.revision) || state.revision<0
    || !version(state.compatibility?.minimumPluginVersion)
    || state.compatibility.minimumRuntimeVersion!==null && !version(state.compatibility.minimumRuntimeVersion)) fail('ASSISTANT_HEALTH_INVALID_RESPONSE');
  if(!atLeast(versions.pluginVersion,state.compatibility.minimumPluginVersion)) return 'plugin_update_required';
  if(state.compatibility.minimumRuntimeVersion && !atLeast(versions.hostRuntimeVersion,state.compatibility.minimumRuntimeVersion)) return 'runtime_update_failed';
  return null;
};

/** The installed version can answer calls while a candidate update is broken.
 * Keep reporting contact, but leave update recovery to the maintenance probe
 * that reads both journals. Login and hook trust have their own boundaries. */
export const assistantHealthyBoundary = (current,request) => current.code==='runtime_update_failed'
  ? {code:'runtime_update_failed'} : {code:'ready',
  ...((current.code==='hook_review_required' || current.latchedCodes?.includes('hook_review_required'))
    && request.operation==='call' && request.name!=='get_assistant_status'
    && !hostSetupToolNames().includes(request.name) ? {clearedReason:'hook_review_required'} : {}),
};

// Only the freshly loaded worker can prove readiness. Both it and the
// caller reporting a known failure use the same live compatibility and CAS.
export const maintainAssistantHost = async ({client,probe,failure,versions,signal}) => {
  const current=await client.readHealth(signal);
  let code=assistantHealthCompatibility(current,versions)??failure;
  if(!code) {
    try { await probe(signal); }
    catch(error) { code=assistantHealthFailure(error); if(!code) throw error; }
  }
  code ??= 'ready';
  return client.reportHealth({expectedRevision:current.revision,clientRequestId:randomUUID(),code},signal);
};

/** Each business call selects the current immutable package through the exact
 * installed loader. The long-lived facade does not import a new module into an
 * active invocation, tear down stdio, or replay the request after an error.
 * Secrets/content travel only inside protected runtime or bounded stdin pipes. */
const validateAssistantRuntimeRequest = request => {
  if(['company_context_prepare','company_context_read','company_context_search','company_context_validate'].includes(request?.operation)){
    const query=['company_context_read','company_context_search'].includes(request.operation);
    const keys=query?'arguments,binding,descriptor,operation':request.operation==='company_context_validate'
      ?'binding,descriptor,generation,operation':'binding,descriptor,operation';
    if(Object.getPrototypeOf(request)!==Object.prototype||Object.keys(request).sort().join(',')!==keys
      ||!request.descriptor||Object.getPrototypeOf(request.descriptor)!==Object.prototype
      ||!['search','fetch'].includes(request.descriptor.nativeTool)
      ||request.descriptor.nativeTool==='fetch'&&!['company_context_search','company_context_validate'].includes(request.operation)
      ||query&&(!request.arguments||Object.getPrototypeOf(request.arguments)!==Object.prototype)
      ||request.operation==='company_context_validate'&&!/^[a-f0-9]{64}$/u.test(request.generation??''))
      fail('ASSISTANT_REQUEST_INVALID');
    validateAssistantCompanyPreparationBinding(request.binding);
    return request;
  }
  if(!request || !['list','call','health','health_check','background_tick'].includes(request.operation)
    || Object.keys(request).some(key=>!['operation','name','arguments','presentationProfile','prepareCompanySearch'].includes(key))
    || request.prepareCompanySearch!==undefined&&(![true,2].includes(request.prepareCompanySearch)||request.operation!=='call'||!(request.name==='search'||request.name==='fetch'&&request.prepareCompanySearch===2))
    || request.presentationProfile!==undefined && (!['list','call'].includes(request.operation)||!['remote_mcp','skill_setup','company_context'].includes(request.presentationProfile))
    || request.operation==='call' && (typeof request.name!=='string' || !/^[a-z][a-z0-9_]{0,99}$/u.test(request.name)
      || !request.arguments || Object.getPrototypeOf(request.arguments)!==Object.prototype)
    || request.operation!=='call' && Object.keys(request).length!==(request.presentationProfile===undefined?1:2)) fail('ASSISTANT_REQUEST_INVALID');
  return request;
};

export const requestCurrentAssistantRuntime = async (request, {environment=process.env,spawnProcess=spawn,
  resolveLoader=resolveHostRuntimeLoader,signal,timeoutMs}={}) => {
  validateAssistantRuntimeRequest(request);
  const interactive=request.operation==='call'&&interactiveAssistantTool(request.name);
  const preparing=['company_context_prepare','company_context_search'].includes(request.operation);
  if(timeoutMs===undefined)timeoutMs=interactive||preparing?11*60_000:signedRequestTimeoutMs;
  const ownedTick=request.operation==='background_tick'&&timeoutMs===null&&Boolean(signal);
  if(!ownedTick&&(!Number.isSafeInteger(timeoutMs)||timeoutMs<50
    ||timeoutMs>(request.operation==='background_tick'?35*60_000:interactive||preparing?11*60_000:180_000)))fail('ASSISTANT_REQUEST_INVALID');
  const input=JSON.stringify(request);
  if(Buffer.byteLength(input)>131072) fail('ASSISTANT_MCP_FRAME_TOO_LARGE');
  const loader=await resolveLoader({environment});
  // The ordinary content/metadata pipe remains 768 KiB. Only this dedicated
  // browser call can carry the SAME existing 2-MiB PNG (base64 + framing), and
  // its larger frame must reconstruct exactly through the visual validator.
  // Naming the tool cannot admit arbitrary large JSON, another MIME or prose.
  const browser=request.operation==='call'&&request.name==='use_assistant_browser';
  const maximumOutputBytes=browser?3*1024*1024:768*1024;
  return new Promise((resolve,reject)=>{
    // Reject damaged/truncated UTF-8 instead of silently replacing bytes in a
    // content-bearing JSON string. Preserve a BOM so JSON's existing strict
    // grammar still rejects it; ordinary split multibyte chunks remain valid.
    let child,done=false,bytes=0,output='';const decoder=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true});
    const finish=(error,value)=>{if(done)return;done=true;clearTimeout(timer);signal?.removeEventListener('abort',abort);child?.kill?.();error?reject(error):resolve(value);};
    // Keep the exact local transport boundary, not native exception text. A
    // process timeout, caller cancellation, failed spawn and malformed/empty
    // pipe have different recovery implications. None proves that the child
    // did no work, extends its clock, or grants a retry of the request.
    const refuse=stage=>finish(Object.assign(new Error(),{code:'ASSISTANT_RUNTIME_REQUEST_'+stage}));
    const abort=()=>refuse('CANCELLED');
    const timer=ownedTick?null:setTimeout(()=>refuse('TIMED_OUT'),timeoutMs);
    if(signal?.aborted)return abort();signal?.addEventListener('abort',abort,{once:true});
    try {
      child=spawnProcess(process.execPath,[loader,'bridge','assistant','request'],{
        env:environment,shell:false,windowsHide:true,stdio:['pipe','pipe','ignore'],
      });
      child.on('error',()=>refuse('PROCESS_FAILED'));child.stdin.on('error',()=>refuse('INPUT_FAILED'));
      // A native read-pipe error must settle this request, not become an
      // unhandled EventEmitter error that tears down the long-lived MCP host.
      child.stdout.on('error',()=>refuse('OUTPUT_FAILED'));
      child.stdout.on('data',chunk=>{
        bytes+=chunk.length;if(bytes>maximumOutputBytes)return refuse('OUTPUT_TOO_LARGE');
        try{output+=decoder.decode(chunk,{stream:true});}catch{return refuse('INVALID_UTF8');}
      });
      child.once('close',code=>{
        if(code!==0)return refuse('EXITED');
        let value;
        try{output+=decoder.decode();}catch{return refuse('INVALID_UTF8');}
        try{value=JSON.parse(output);}catch{return refuse(bytes===0?'EMPTY_RESPONSE':'INVALID_JSON');}
        if(value && Object.getPrototypeOf(value)===Object.prototype && Object.hasOwn(value,'failure')){
          if(!assistantFailureCode(value.failure))return refuse('INVALID_FAILURE_FRAME');
          const allowed=Object.keys(value).sort().join(',') === 'failure'
            || ['failure,setupRecovery','failure,setupRecovery,status'].includes(Object.keys(value).sort().join(','))
              &&assistantSetupRecovery({code:value.failure,setupRecovery:value.setupRecovery,status:value.status})
              &&(value.setupRecovery!=='local_device_credential_mismatch')===Object.hasOwn(value,'status');
          if(!allowed)return refuse('INVALID_FAILURE_FRAME');
          return finish(Object.assign(new Error(value.failure),{code:value.failure,
            ...(value.setupRecovery?{setupRecovery:value.setupRecovery}:{}) ,...(value.status?{status:value.status}:{})}));
        }
        if(!value || Object.getPrototypeOf(value)!==Object.prototype || Object.keys(value).join(',')!=='value')return refuse('INVALID_VALUE_FRAME');
        if(browser&&(bytes>768*1024||value.value?.content?.some?.(item=>item.type==='image'))){
          try{
            const result=value.value,blocks=result.content;
            if(!Array.isArray(blocks)||blocks.length!==2||blocks[0].type!=='text'
              ||typeof blocks[0].text!=='string'||blocks[0].text.length>4096||blocks[1].type!=='image')throw new Error();
            const metadata=JSON.parse(blocks[0].text);
            const canonical=visualMcpResult({kind:VISUAL_RESULT_KIND,...metadata,image:{mimeType:blocks[1].mimeType,data:blocks[1].data}});
            // The task browser attaches the origin it observed after navigation.
            // Rebuild the public observation from the validated frame and the
            // requested site. A redirect can change the observed HTTPS origin.
            // The browser rechecks the live frame before any protected input.
            if(Object.hasOwn(result,'structuredContent')){
              if(typeof metadata.sessionId!=='string'||typeof metadata.frameId!=='string')throw new Error();
              const siteOrigin=request.arguments.siteOrigin;
              const observedOrigin=result.structuredContent?.browserObservation?.observedOrigin;
              for(const origin of [siteOrigin,observedOrigin]){
                if(typeof origin!=='string'||origin.length>512)throw new Error();
                const url=new URL(origin);
                if(url.protocol!=='https:'||url.origin!==origin)throw new Error();
              }
              canonical.structuredContent={browserObservation:{sessionId:metadata.sessionId,frameId:metadata.frameId,siteOrigin,observedOrigin}};
            }
            if(!isDeepStrictEqual(result,canonical))throw new Error();
          }catch{return refuse('INVALID_VALUE_FRAME');}
        }
        finish(null,value.value);
      });
      child.stdin.end(input);
    } catch { refuse('PROCESS_FAILED'); }
  });
};

/** The setup request deadline is not the lifetime of a Workspace bridge.
 * A finish can stream several files while its existing coordinator owns the
 * child. As in the human CLI, private startup/each IPC request stay bounded;
 * every HTTP request still rechecks the genuine pass, own Run and native lease.
 * Killing that private session at 45s discarded healthy saves near publication.
 * This internal selector is not a model deadline/grant: only the closed own-Run
 * cell can omit the setup timer. Technical plugin maintenance has its own fixed
 * bounded budget; neither profile can extend a caller/outer hook signal.
 */
export const assistantProductionContextSignal = ({signal,interactiveSourceSetup=false,workspaceRun=null,pluginMaintenance=false,codexMaintenance=false,companyReadPreparation=false,taskSkillExecution=false,signedRequest=false}={},
  timeout=milliseconds=>AbortSignal.timeout(milliseconds)) => {
  if(typeof pluginMaintenance!=='boolean'||typeof codexMaintenance!=='boolean'||typeof companyReadPreparation!=='boolean'||typeof taskSkillExecution!=='boolean'||typeof signedRequest!=='boolean'
    ||Number(pluginMaintenance)+Number(codexMaintenance)+Number(interactiveSourceSetup)+Number(companyReadPreparation)+Number(taskSkillExecution)+Number(signedRequest)>1)fail('ASSISTANT_REQUEST_INVALID');
  if(workspaceRun!==null){
    if(pluginMaintenance || codexMaintenance || interactiveSourceSetup || companyReadPreparation || taskSkillExecution || signedRequest || !workspaceRun || Object.getPrototypeOf(workspaceRun)!==Object.prototype
      || Object.keys(workspaceRun).sort().join(',')!=='runId,workspaceId'
      || Object.values(workspaceRun).some(value=>typeof value!=='string'||!new RegExp(UUID,'u').test(value)))
      fail('ASSISTANT_WORKSPACE_PROFILE_DENIED');
    return signal;
  }
  const deadline=timeout(codexMaintenance?15*60_000:companyReadPreparation?10*60_000:pluginMaintenance?150_000:interactiveSourceSetup?11*60_000:taskSkillExecution?taskSkillExecutionTimeoutMs:signedRequest?signedRequestTimeoutMs:45_000);
  return signal?AbortSignal.any([signal,deadline]):deadline;
};

const productionContext = async (action, options = {}) => {
  const signal=assistantProductionContextSignal(options);
  const [{createAssistantPrivateStore},{createAssistantHostState},{createAssistantDeviceClient,createAssistantHttp},common,
    {withPrivateProcessSession}]=await Promise.all([
    import('./trelio-assistant-private.mjs'),import('./trelio-assistant-hook.mjs'),import('./trelio-assistant-transport.mjs'),
    import('./trelio-workspace.mjs'),import('./trelio-hook-private-session.mjs'),
  ]);
  return withPrivateProcessSession(async()=>{
    const directory=path.join(common.resolveWorkspaceBridgeConfigDirectory(),'digital-assistants');
    const store=createAssistantPrivateStore({directory:path.join(directory,'credentials')});
    const host=createAssistantHostState({directory,store});
    const identity=await host.readIdentity();
    if(!identity)return null;
    if(identity.origin!=='https://trelio.ru')fail('ASSISTANT_HOST_STATE_INVALID');
    return action(createAssistantDeviceClient({...identity,store,http:createAssistantHttp({origin:identity.origin})}),host,store);
  },signal);
};

// Host-only recovery must cross the SAME fresh identity/private-context
// boundary as every other coordinator request. Keep its fixed device method
// here: a transport/coordinator implementation alone is unreachable from the
// production factory. This does not add it to the model-visible MCP catalogue.
const coordinatorMethods = ['heartbeat','companies','tasks','task','poll','acknowledge','claimTaskHost',
  'beginTaskPass','readTaskPass','readTaskRetainedFinishEvidence','readTaskPortableFinishEvidence','readTaskIntermediateDraftEvidence',
  'readTaskLocalDraftEvidence',
  'readTaskRecoveredOutcomeEvidence',
  'renewTaskPass','readBusinessOutcome','reportSchedule','ownerIdentities',
  'beginSourceIntake','reconcileAnsweredSourceIntake','readSourceIntake','registerIntakeRuntime','endIntakeRuntime','cancelSourceIntake','confirmOwnerReply','abandonUnattemptedOwnerReply',
  'prepareOwnerReplyDelivery','readOwnerReplyDelivery','confirmOwnerReplyDelivery','readRejectedTriageIgnore','reconcileRejectedTriageIgnore'];
const businessCapabilities = ['task_context','task_mutations','task_pass_outcome','workspace_execution','owner_decisions','background_service'];
/** Reuse the host setup mutex at the final NEW-work HTTP boundary. This is a
 * denial/CAS check, never domain admission: native owner/device/task guards
 * still authorize the callback. Existing pass outcome/recovery does not enter
 * it and cannot lose its signing key because a replacement was requested. */
export const withAssistantNewWorkAdmission = (host,identity,action) => {
  const run=async()=>{
    const current=await host.readIdentity();
    if(!current||['origin','assistantId','deviceId'].some(key=>current[key]!==identity[key]))fail('ASSISTANT_HOST_REBIND_REQUIRED');
    if(['pending_owner','quiescing'].includes((await host.readActivation())?.stage))fail('ASSISTANT_HOST_REBIND_REQUIRED');
    return action();
  };
  return host.withSetupLock(run);
};
/** The actual dedicated backend must open the whole business profile. A local
 * executable, successful pairing, timer, or human MCP cannot turn this on.
 * This is product admission, not evidence of a working Windows desktop or
 * trusted loaded hooks: every protected call still needs its observed proof.
 */
export const assistantCoordinatorReadiness = (result, identity) => {
  const value=result?.structuredContent;
  if(result?.isError===true) return false;
  if(!value || value.schemaVersion!==1 || value.assistantUserId!==identity.assistantId
    || value.deviceId!==identity.deviceId || !new RegExp(UUID,'u').test(value.authorizedByUserId??'')
    || value.authorizedByUserId===identity.assistantId || typeof value.businessReady!=='boolean'
    || !Array.isArray(value.availableCapabilities) || value.availableCapabilities.length>32
    || value.availableCapabilities.some(item=>typeof item!=='string' || !/^[a-z_]{1,64}$/u.test(item))) fail('ASSISTANT_COORDINATOR_ADMISSION_INVALID');
  return value.businessReady && businessCapabilities.every(capability=>value.availableCapabilities.includes(capability));
};

/** Compose the real protected identity/SQLite/client/native adapters. No live
 * token, native private worker or cached ACL is retained by the long-running
 * coordinator. Each network/journal operation owns a fresh bounded private
 * invocation. Dependency injection is internal test composition, never a tool
 * argument, arbitrary command runner, or alternate credential route.
 */
export const createAssistantRuntimeHost = async ({ context=productionContext, dependencies={} }={}) => {
  const [common,privateRuntime,nativeRuntime,{createAssistantCoordinator},{withPrivateProcessSession}]=await Promise.all([
    import('./trelio-workspace.mjs'),import('./trelio-assistant-private.mjs'),import('./trelio-assistant-codex.mjs'),
    import('./trelio-assistant-coordinator.mjs'),import('./trelio-hook-private-session.mjs'),
  ]);
  const identity=await context(client=>client.identity);
  if(!identity || Object.keys(identity).sort().join(',')!=='assistantId,deviceId,origin'
    || !new RegExp(UUID,'u').test(identity.assistantId??'') || !new RegExp(UUID,'u').test(identity.deviceId??'')) fail('ASSISTANT_HOST_NOT_CONFIGURED');
  let origin;try{origin=new URL(identity.origin);}catch{fail('ASSISTANT_HOST_STATE_INVALID');}
  if(origin.protocol!=='https:' || origin.origin!==identity.origin)fail('ASSISTANT_HOST_STATE_INVALID');
  const stableIdentity=Object.freeze({origin:identity.origin,assistantId:identity.assistantId,deviceId:identity.deviceId});
  const timeZone=dependencies.timeZone??Intl.DateTimeFormat().resolvedOptions().timeZone;
  try{if(typeof timeZone!=='string' || timeZone.length>128)throw new Error();
    new Intl.DateTimeFormat('en-US',{timeZone}).format(0);
  }catch{fail('ASSISTANT_COORDINATOR_INVALID_TIMEZONE');}
  const invoke=async (action,newWork=false)=>{
    const value=await context(async(client,host,store)=>{
      if(['origin','assistantId','deviceId'].some(key=>client.identity[key]!==stableIdentity[key])) fail('ASSISTANT_HOST_REBIND_REQUIRED');
      const execute=async()=>({value:await action(client,host,store)});
      // The local pending-owner fence and a native NEW pass admission cannot
      // cross between their check and HTTP. Existing pass completion/recovery
      // never takes this denial path and retains its original key/outcome.
      return newWork?withAssistantNewWorkAdmission(host,stableIdentity,execute):execute();
    });
    if(value===null) fail('ASSISTANT_HOST_NOT_CONFIGURED');
    return value.value;
  };
  const client={identity:stableIdentity,
    readTaskWriterRetirement:(...args)=>invoke(live=>live.readTaskWriterRetirement?.(...args)??null),
    retireTaskWriter:(scope,signal)=>invoke((live,host)=>host.withSetupLock(async()=>{
      // Pairing/rebind cannot cross the original device/pass CAS. This path
      // retires existing authority and never asks for a new admission.
      signal?.throwIfAborted();
      const active=await host.readActivePass();
      if(!active||active.kind==='source_intake'||['assistantId','deviceId','companyId','taskId','passId',
        'bindingId','bindingRevision','threadId','deliveryId'].some(key=>active[key]!==scope[key]))
        fail('ASSISTANT_PASS_REVIEW_REQUIRED');
      signal?.throwIfAborted();
      return live.retireTaskWriter(scope,signal);
    })),
    settleCarriedAnswer:(retirement,previousReceiptId,review,observe,signal)=>invoke((live,host)=>host.withSetupLock(async()=>{
      signal.throwIfAborted();
      if(await host.readActivePass()!==null)fail('ASSISTANT_PASS_REVIEW_REQUIRED');
      signal.throwIfAborted();
      return live.settleCarriedAnswer(retirement,previousReceiptId,review,observe,signal);
    })),
    settleEmptyReconciliation:(original,successor,review,observe,signal)=>invoke((live,host)=>host.withSetupLock(async()=>{
      signal.throwIfAborted();
      if(await host.readActivePass()!==null)fail('ASSISTANT_PASS_REVIEW_REQUIRED');
      signal.throwIfAborted();
      return live.settleEmptyReconciliation(original,successor,review,observe,signal);
    })),
    readTaskRecoveryContext:(...args)=>invoke(live=>live.readTaskRecoveryContext?.(...args)??null),
    readTaskRetiredOutcomeEvidence:(...args)=>invoke(live=>live.readTaskRetiredOutcomeEvidence?.(...args)??null),
    ...Object.fromEntries(coordinatorMethods.map(name=>[name,(...args)=>invoke(live=>live[name](...args),
    ['claimTaskHost','beginTaskPass','beginSourceIntake','reconcileAnsweredSourceIntake','prepareOwnerReplyDelivery'].includes(name))]))};
  const privateInvocation=action=>withPrivateProcessSession(action,AbortSignal.timeout(45_000));
  const configDirectory=dependencies.configurationDirectory??dependencies.directory??common.resolveWorkspaceBridgeConfigDirectory();
  const root=dependencies.directory??path.join(configDirectory,'digital-assistants','runtime');
  if(!path.isAbsolute(root)) fail('ASSISTANT_HOST_STATE_INVALID');
  const ensureDirectory=dependencies.ensureDirectory??(directory=>privateInvocation(()=>common.ensurePrivateDirectory(directory)));
  await ensureDirectory(root);
  const deviceRoot=path.join(root,stableIdentity.assistantId.toLowerCase(),stableIdentity.deviceId.toLowerCase());
  const openDatabase=dependencies.openDatabase??(directory=>privateInvocation(()=>privateRuntime.openAssistantDatabase(directory)));
  const database=await openDatabase(deviceRoot);
  let coordinator,closed=false;
  try {
    const native=dependencies.native??{provision:nativeRuntime.provisionAssistantCodexChat,
      run:nativeRuntime.runAssistantTurn,recover:nativeRuntime.runAssistantCodexPass,
      readDelivery:nativeRuntime.readAssistantCodexDelivery,readWriterReleased:nativeRuntime.readAssistantCodexWriterReleased,
      withWriter:nativeRuntime.withAssistantCodexWriter,
      readOwnerReply:nativeRuntime.readAssistantCodexOwnerReply,
      readPreparedOwnerReply:nativeRuntime.readAssistantCodexPreparedOwnerReply,
      readUnmaterializedTriage:nativeRuntime.readAssistantUnmaterializedTriage,
      readUnmaterializedTaskProvision:nativeRuntime.readAssistantUnmaterializedProvision,
      readRejectedTriageIgnore:nativeRuntime.readAssistantRejectedTriageIgnore};
    if(['provision','run','readDelivery'].some(name=>typeof native[name]!=='function'))fail('ASSISTANT_COORDINATOR_SETUP_REQUIRED');
    // Observe the native boundary before the coordinator deliberately replaces
    // a post-admission error with its durable delivery-uncertain fence. That
    // fence must stay intact, but must not hide a positively established login
    // problem from the owner. Neither a message nor metadata success supplies
    // this evidence; the native adapter calls the positive callback only after
    // a fresh completed turn and exact read-back. Every report re-enters the
    // protected identity; health failure never retries or changes business work.
    const reportAuthentication=async(code,signal)=>{
      try {await invoke(async live=>{
        const current=await live.readHealth(signal);
        // This API clears an exact latch only with a ready report. A native
        // model turn does not establish recovery of an unrelated plugin/MCP
        // incident, so retain a covered login latch until that independent
        // boundary is repaired and login becomes the current problem again.
        if(code==='ready' && current.code!=='codex_auth_required')return;
        await live.reportHealth({expectedRevision:current.revision,clientRequestId:randomUUID(),code,
          ...(code==='ready'?{clearedReason:'codex_auth_required'}:{})},signal);
      });} catch { /* A CAS/transport refusal preserves the original receipt and incident. */ }
    };
    const observedNative={...native,...Object.fromEntries(['provision','run','recover'].filter(name=>typeof native[name]==='function').map(name=>[name,async(input,options)=>{
      try {return await native[name](input,{...options,
        onAuthenticationConfirmed:()=>reportAuthentication('ready',options.signal)});}
      catch(error){
        if(error?.code==='ASSISTANT_CODEX_AUTH_REQUIRED')await reportAuthentication('codex_auth_required',options.signal);
        if(error?.code==='ASSISTANT_HOOK_REVIEW_REQUIRED')await reportAuthentication('hook_review_required',options.signal);
        throw error;
      }
    }]))};
    const readStatus=dependencies.readStatus??(signal=>invoke(async()=>{
      const proxy=await createProductionAssistantMcp();
      if(!proxy) fail('ASSISTANT_HOST_NOT_CONFIGURED');
      return proxy.callTool('get_assistant_status',{},signal);
    }));
    const passHost=Object.fromEntries(['readActivePass','activatePass','releasePass'].map(name=>[name,(...args)=>invoke((_client,host)=>host[name](...args))]));
    passHost.releaseRetiredTaskPass=receipt=>invoke((_live,host)=>host.withSetupLock(()=>host.releaseRetiredTaskPass(receipt)));
    passHost.recoverPass=(input,expectedPass,signal)=>invoke(async(live,host)=>{
      // Pairing/rebind and recovery share the existing setup mutex. Never use
      // a pre-lock host getter as proof of the current protected pass identity.
      // Private storage deserializes a fresh copy of the nested reconciliation
      // receipt. Compare its fields before and after contacting the server.
      if(!isDeepStrictEqual(await host.readActivePass(),expectedPass))fail('ASSISTANT_PASS_REVIEW_REQUIRED');
      const result=await live.renewTaskPass({...input,preNativeRecovery:true},signal);
      if(!isDeepStrictEqual(await host.readActivePass(),expectedPass))fail('ASSISTANT_PASS_REVIEW_REQUIRED');
      return result;
    },true);
    passHost.continuePass=(input,expectedPass,signal)=>invoke(async(live,host)=>{
      // The control request stays device-only and under the existing setup
      // mutex. A replacement identity, task or pass cannot inherit the original
      // task authorization. It is never exposed as a model MCP alias.
      if(!isDeepStrictEqual(await host.readActivePass(),expectedPass))fail('ASSISTANT_PASS_REVIEW_REQUIRED');
      const result=await live.continueTaskPass(input,signal);
      if(!isDeepStrictEqual(await host.readActivePass(),expectedPass))fail('ASSISTANT_PASS_REVIEW_REQUIRED');
      return result;
    },true);

    const verifyRetainedLocalCheckpoint=(expected,witness,signal)=>invoke(async(_live,host)=>{
      const {validateAssistantActivePass}=await import('./trelio-assistant-hook.mjs');
      const checkPass=async()=>{
        const current=validateAssistantActivePass(await host.readActivePass(),stableIdentity);
        return Object.keys(current).length===Object.keys(expected).length
          &&Object.keys(expected).every(key=>current[key]===expected[key]);
      };
      if(!await checkPass())return false;
      return await verifyAssistantRetainedLocalCheckpoint({
        config:host.configurationDirectory??configDirectory,identity:stableIdentity,pass:expected,witness,signal})&&await checkPass();
    });
    const verifyReadOnlyPrelude=(expected,witness,signal,newPass=null)=>invoke(async(_live,host)=>{
      const {validateAssistantActivePass}=await import('./trelio-assistant-hook.mjs');
      const checkPass=async()=>{
        const protectedPass=await host.readActivePass();
        if(expected.state==='retired'){
          // This path returns a clean/dirty boolean only. The caller has
          // verified the immutable native retirement, and repeats the exact
          // file check once more while the new event owns its native writer.
          const {validateAssistantTaskWriterRetirement}=await import('./trelio-assistant-inbox.mjs');
          const receipt=validateAssistantTaskWriterRetirement(expected);
          return receipt.assistantId===stableIdentity.assistantId&&receipt.deviceId===stableIdentity.deviceId
            &&isDeepStrictEqual(protectedPass,newPass)&&(!newPass||newPass.taskId===receipt.taskId
              &&newPass.companyId===receipt.companyId&&newPass.threadId===receipt.threadId
              &&newPass.deliveryId!==receipt.deliveryId&&newPass.passId!==receipt.passId);
        }
        const current=validateAssistantActivePass(protectedPass,stableIdentity);
        return Object.keys(current).length===Object.keys(expected).length
          &&Object.keys(expected).every(key=>current[key]===expected[key]);
      };
      if(!await checkPass())return false;
      return await observeAssistantReadOnlyPrelude({
        config:host.configurationDirectory??configDirectory,identity:stableIdentity,pass:expected,witness,signal})&&await checkPass();
    });
    const inspectLocalDraft=(expected,basis,replacements,signal,retainedArtifacts)=>invoke(async(_live,host)=>{
      const common=await import('./trelio-workspace.mjs');
      const {validateAssistantActivePass}=await import('./trelio-assistant-hook.mjs');
      const checkPass=async()=>{
        const current=validateAssistantActivePass(await host.readActivePass(),stableIdentity);
        return Object.keys(current).length===Object.keys(expected).length
          &&Object.keys(expected).every(key=>current[key]===expected[key]);
      };
      try{
        signal?.throwIfAborted();
        if(!await checkPass())return null;
        const scope={assistantUserId:expected.assistantId,deviceId:expected.deviceId,companyId:expected.companyId,taskId:expected.taskId};
        const runIdentity={workspaceId:basis.workspaceId,runId:basis.runId};
        const root=await resolveAssistantWorkspaceRoot(host.configurationDirectory??configDirectory,{scope,runIdentity},stableIdentity.origin);
        return await common.withWorkspaceFinishLock(basis.runId,async()=>{
          const directory=path.join(root,'workspace');
          await common.assertPrivatePathKind(root,'directory');
          await common.assertPrivatePathKind(directory,'directory');
          const metadata=await common.readAssistantWorkspaceRunMetadata(root);
          if(metadata.schemaVersion!==3||metadata.origin!==stableIdentity.origin||metadata.company?.id!==scope.companyId
            ||!sameLocalPath(metadata.workspaceDirectory??'',directory))return null;
          const verified=await common.verifyAssistantLocalDraft({metadata,basis,
            ...validateAssistantLocalDraftFiles({replacements,retainedArtifacts})});
          signal?.throwIfAborted();
          return await checkPass()?verified.deltaSha256:null;
        });
      }catch(error){
        signal?.throwIfAborted();
        return null; // The original delivery remains fenced on any local refusal.
      }
    });
    const verifyRecoveredProviderOutcome=(expected,evidence,signal)=>invoke(async(_live,host)=>{
      const common=await import('./trelio-workspace.mjs');
      const {validateAssistantActivePass}=await import('./trelio-assistant-hook.mjs');
      const {workspaceId,runId,acceptedHead,providerEffect,localResultArtifacts}=evidence;
      const current=async()=>{
        const observed=validateAssistantActivePass(await host.readActivePass(),stableIdentity);
        return Object.keys(observed).length===Object.keys(expected).length
          &&Object.keys(expected).every(key=>observed[key]===expected[key]);
      };
      try{
        signal?.throwIfAborted();
        if((!providerEffect&&!Array.isArray(localResultArtifacts))||!await current())return false;
        const scope={assistantUserId:expected.assistantId,deviceId:expected.deviceId,companyId:expected.companyId,taskId:expected.taskId};
        const root=await resolveAssistantWorkspaceRoot(host.configurationDirectory??configDirectory,
          {scope,runIdentity:{workspaceId,runId}},stableIdentity.origin);
        return await common.withWorkspaceFinishLock(runId,async()=>{
          const directory=path.join(root,'workspace');
          await common.assertPrivatePathKind(root,'directory');
          await common.assertPrivatePathKind(directory,'directory');
          const read=async()=>{
            const metadata=await common.readAssistantWorkspaceRunMetadata(root);
            if(metadata.schemaVersion!==3||metadata.origin!==stableIdentity.origin||metadata.scopeType!=='task'
              ||metadata.company?.id!==expected.companyId||metadata.workspaceId!==workspaceId||metadata.runId!==runId
              ||metadata.terminalStatus!=='accepted'||metadata.candidateHead!==acceptedHead||metadata.materializedHead!==acceptedHead
              ||!sameLocalPath(metadata.workspaceDirectory??'',directory)||!isHead(metadata.baseHead)||metadata.baseHead===acceptedHead)return null;
            return metadata.baseHead;
          };
          const isHead=value=>typeof value==='string'&&/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(value);
          const baseHead=await read();
          if(!baseHead)return false;
          const options={cwd:directory,signal,timeout:10_000,env:{GIT_OPTIONAL_LOCKS:'0',GIT_NO_REPLACE_OBJECTS:'1'}};
          if((await common.runGit(['status','--porcelain=v1','--untracked-files=all'],options)).stdout)return false;
          const artifacts=providerEffect?[providerEffect.artifact]:localResultArtifacts;
          if(artifacts.length)await common.verifyAssistantCheckpointArtifacts({workspaceDirectory:directory,baseHead,
            draftHead:acceptedHead,artifacts,replyHeaderSha256:providerEffect?.replyHeaderSha256,signal});
          const head=(await common.runGit(['rev-parse','--verify','HEAD'],options)).stdout.trim();
          signal?.throwIfAborted();
          return head===acceptedHead&&baseHead===await read()&&await current();
        });
      }catch{return false;}
    });

    // Source calls re-enter the same protected private invocation and signed
    // account/provider reader. No long-lived credential/worker or provider code
    // is copied into this coordinator. The narrower private deadline propagates
    // to the child as well as native I/O; it never extends a poll lease.
    const readSourceMonitor=dependencies.readSourceMonitor??((source,signal)=>invoke(async(live,host,store)=>{
      const {readAssistantSourceMonitor}=await import('./trelio-assistant-transport.mjs');
      const {runtimeHookSignal}=await import('./trelio-hook-private-session.mjs');
      const current=runtimeHookSignal(),combined=signal?AbortSignal.any([signal,current]):current;
      return readAssistantSourceMonitor({identity:stableIdentity,host,store,client:live,source,signal:combined});
    }));
    const acknowledgeSource=dependencies.acknowledgeSource??((input,signal)=>invoke(async(live,host,store)=>{
      const {acknowledgeAssistantSource}=await import('./trelio-assistant-transport.mjs');
      const {runtimeHookSignal}=await import('./trelio-hook-private-session.mjs');
      const current=runtimeHookSignal(),combined=signal?AbortSignal.any([signal,current]):current;
      return acknowledgeAssistantSource({identity:stableIdentity,host,store,client:live,...input,signal:combined});
    }));
    const verifyOwnerReply=dependencies.verifyOwnerReply??((input,signal)=>invoke(async(live,host,store)=>{
      const {verifyAssistantOwnerReply}=await import('./trelio-assistant-transport.mjs');
      const {runtimeHookSignal}=await import('./trelio-hook-private-session.mjs');
      const current=runtimeHookSignal(),combined=signal?AbortSignal.any([signal,current]):current;
      const row=input.row,pass=await host.readActivePass();
      if(pass?.kind!=='source_intake'||pass.passId!==row.id||pass.threadId!==row.thread_id)fail('ASSISTANT_INTAKE_CHANGED');
      const source=(await live.sourceAccounts(pass.companyId,combined)).find(value=>value.id===pass.sourceId);
      return verifyAssistantOwnerReply({identity:stableIdentity,client:live,host,store,pass,source,signal:combined,
        receiptId:input.outcome.receiptId,replyText:input.replyText,candidateMessageId:input.candidateMessageId,
        reference:{eventId:row.original_event_id,id:row.native_event_id,revision:row.native_revision,conversationKey:row.conversation_key}});
    }));
    // SAME signed source sender/verifier, with a separate fixed native receipt
    // and no active model pass. Fresh identity/private invocation is mandatory
    // on BOTH branches; dependency-only coordinator tests cannot prove wiring.
    const preparedReplyAction=verify=>(input,signal)=>invoke(async(live,host,store)=>{
      const {replyAssistantOwnerIntake,verifyAssistantOwnerReply}=await import('./trelio-assistant-transport.mjs');
      const {runtimeHookSignal}=await import('./trelio-hook-private-session.mjs');
      const current=runtimeHookSignal(),combined=signal?AbortSignal.any([signal,current]):current;
      if(await host.readActivePass()!==null)fail('ASSISTANT_INTAKE_CHANGED');
      const row=input.row,source=(await live.sourceAccounts(row.scope.companyId,combined)).find(value=>value.id===row.scope.bindingId);
      return (verify?verifyAssistantOwnerReply:replyAssistantOwnerIntake)({identity:stableIdentity,client:live,host,store,source,signal:combined,
        preparedDelivery:input.grant,receiptId:input.grant.receiptId,replyText:input.replyText,
        ...(dependencies.sourcePackage?{sourcePackage:dependencies.sourcePackage}:{}),
        ...(verify?{candidateMessageId:input.candidateMessageId}:{beforeInvoke:input.beforeInvoke,onConfirmed:input.onConfirmed}),
        reference:{eventId:row.original_event_id,id:row.native_event_id,revision:row.native_revision,conversationKey:row.conversation_key}});
    });
    coordinator=createAssistantCoordinator({database:database.database,client:{...client,
      sourceAccounts:(...args)=>invoke(live=>live.sourceAccounts(...args)),
      sourceRoutes:(...args)=>invoke(live=>live.sourceRoutes(...args))},passHost,verifyRetainedLocalCheckpoint,inspectLocalDraft,verifyRecoveredProviderOutcome,verifyReadOnlyPrelude,
      readSourceMonitor,acknowledgeSource,verifyOwnerReply,
      deliverPreparedOwnerReply:dependencies.deliverPreparedOwnerReply??preparedReplyAction(false),
      verifyPreparedOwnerReply:dependencies.verifyPreparedOwnerReply??preparedReplyAction(true),
      sourceHealth:{read:(row,signal)=>invoke(live=>live.readSourceHealth(row.companyId,row.id,signal)),
        report:(row,observation,signal)=>invoke(live=>live.reportSourceHealth({companyId:row.companyId,sourceId:row.id,...observation},signal))},
      native:{...observedNative,
        readPrerequisites:dependencies.readHookReadiness??nativeRuntime.readAssistantCodexHookReadiness,
        ready:async(_identity,signal)=>assistantCoordinatorReadiness(await readStatus(signal),stableIdentity)},
      workspaceForIntake:async scope=>{
        if(!scope||Object.keys(scope).sort().join(',')!=='companyId,sourceId'
          ||![scope.companyId,scope.sourceId].every(value=>new RegExp(UUID,'u').test(value??'')))fail('ASSISTANT_HOST_STATE_INVALID');
        const directory=path.join(deviceRoot,'intake',scope.companyId,scope.sourceId,'chat');
        await ensureDirectory(directory);return directory;
      },
      workspaceForTask:async scope=>{
        if(scope.origin!==stableIdentity.origin || scope.assistantId!==stableIdentity.assistantId
          || !new RegExp(UUID,'u').test(scope.companyId??'') || !new RegExp(UUID,'u').test(scope.taskId??'')) fail('ASSISTANT_HOST_STATE_INVALID');
        // This is a private chat working folder, not an accepted Workspace or
        // an instruction authority. The worker opens its native Run separately.
        await rejectLegacyAssistantTaskStorage(configDirectory,{...stableIdentity,companyId:scope.companyId,taskId:scope.taskId});
        const directory=path.join(assistantTaskStorageDirectory(configDirectory,{...stableIdentity,companyId:scope.companyId,taskId:scope.taskId}),'chat');
        await ensureDirectory(directory);return directory;
      },timeZone,
      // Only the coordinator's committed business/native completion boundary
      // may clear dispatch review. A metadata check, READY provision, model
      // catalogue or an empty queue is never evidence of repaired work.
      onBusinessConfirmed:()=>invoke((live,host)=>reportAssistantDispatchRecovery(live,host)),
      ...(dependencies.now?{now:dependencies.now}:{}),...(dependencies.notify?{notify:dependencies.notify}:{}),
    });
    return {identity:stableIdentity,coordinator,
      async hostHealth(signal){
        return invoke(async(live,host)=>{
          const {isCodexAssistantStandaloneShell}=await import('./trelio-workspace.mjs');
          const plugin=isCodexAssistantStandaloneShell()?null:await host.readPluginUpdate();
          const codex=await host.readCodexUpdate();
          const maintenance=!!(plugin&&!['ready','failed'].includes(plugin.stage)||codex&&!['ready','failed','registration_failed','service_failed'].includes(codex.phase));
          return maintainAssistantHostHealth({client:live,signal,maintenance,supervisorGeneration:(await host.readPluginSupervisor())?.generation??null,
            readJournal:()=>host.readHostHealthJournal(),writeJournal:value=>host.writeHostHealthJournal(value)});
        });
      },
      async codexUsage(signal){
        return invoke(live=>maintainAssistantCodexUsage({client:live,signal,
          readUsage:()=>nativeRuntime.readAssistantCodexUsage({signal})}));
      },
      // Every immutable worker owns its diagnostic boundary. An already live
      // supervisor may still run an older module and cannot know a new cause.
      reportDispatchFailure:error=>invoke(live=>reportAssistantMaintenanceFailure(error,live)),async close(){
      if(closed)return;closed=true;
      try {await coordinator.close();} finally {await privateInvocation(()=>database.close());}
    }};
  } catch(error) {
    await privateInvocation(()=>database.close()).catch(()=>undefined);throw error;
  }
};

const waitForAssistantPoll = (milliseconds,signal) => new Promise(resolve=>{
  const finish=()=>{clearTimeout(timer);signal?.removeEventListener('abort',finish);resolve();};
  const timer=setTimeout(finish,milliseconds);signal?.addEventListener('abort',finish,{once:true});
  if(signal?.aborted)finish();
});

/** Resolve the NEW executable through the common strict loader reader. The
 * old paths are only literal CAS comparators for the existing native scheduled
 * action: Codex may already have pruned those versions. Requiring an old file
 * to remain executable makes both forward activation and rollback deadlock.
 * The caller supplies only its loader-selected root and protected journal;
 * these paths are never discovered from cache, executed or model-selectable.
 */
export const resolveAssistantPluginHandoffLoaders = async ({installedPath,loadedPluginDirectory,journal,
  environment=process.env,resolveLoader=resolveHostRuntimeLoader}) => {
  if(!installedPath||!path.isAbsolute(installedPath)||!loadedPluginDirectory||!path.isAbsolute(loadedPluginDirectory))
    fail('TRELIO_PLUGIN_RESTART_REQUIRED');
  const nextLoader=await resolveLoader({environment:{...environment,TRELIO_PLUGIN_ROOT:installedPath}});
  const previousLoaders=[...new Set([path.join(loadedPluginDirectory,'scripts','trelio-host-runtime-loader.mjs'),
    ...[journal.previousVersion,journal.failedVersion].filter(Boolean)
      .map(version=>path.join(path.dirname(installedPath),version,'scripts','trelio-host-runtime-loader.mjs'))])];
  return {nextLoader,previousLoaders};
};

/** Recover only an already-started exact registered supervisor. This uses the
 * SAME idle coordinator lease and setup mutex as technical servicing, but does
 * not install/retarget a task, update a plugin/Desktop or approve hooks. A live
 * supervisor, intentional stop, replacement, active pass or uncertain native
 * start is never converted into another writer. The old MCP facade already
 * calls `health` every five minutes, so signed workers can add this repair
 * without touching the stable plugin or asking a model to restart the host. */
export const runProductionAssistantBackgroundRecovery=async({context=productionContext,
  createHost=createAssistantRuntimeHost,environment=process.env,platform=process.platform,
  versions=requireTrelioComponentVersions,createRecovery=createAssistantWindowsBackgroundRecovery,
  readInventory=null,retainLoaded=null,prepareBootstrap=null,signal}={})=>{
  if(platform!=='win32')return {state:'unsupported'};
  const deadline=AbortSignal.timeout(45_000);signal=signal?AbortSignal.any([signal,deadline]):deadline;
  const prior=await context(async(client,host)=>({identity:client.identity,supervisor:await host.readPluginSupervisor()}),{signal});
  // Pairing/import alone never starts an assistant. This protected record is
  // written only by a parent AFTER its real native registration was verified.
  if(!prior?.identity||!new RegExp(UUID,'u').test(prior.identity.assistantId??'')||!new RegExp(UUID,'u').test(prior.identity.deviceId??''))
    fail('ASSISTANT_HOST_NOT_CONFIGURED');
  if(prior.supervisor===null)return {state:'not_started'};
  if(!prior.supervisor)fail('ASSISTANT_BACKGROUND_READBACK_FAILED');
  if(prior.supervisor.generation===environment.TRELIO_ASSISTANT_SUPERVISOR_GENERATION)
    return {state:'supervised'};
  const runtime=await createHost();
  try{return await runtime.coordinator.maintainPluginAtIdleBoundary(coordinatorGuard=>context(async(client,host)=>host.withSetupLock(async()=>{
    const guard=async()=>{
      await coordinatorGuard();signal.throwIfAborted();
      const current=await host.readIdentity();
      if(['origin','assistantId','deviceId'].some(key=>current?.[key]!==prior.identity[key]||client.identity[key]!==prior.identity[key]
        ||runtime.identity[key]!==prior.identity[key])
        ||['pending_owner','quiescing'].includes((await host.readActivation())?.stage)||await host.readActivePass()!==null)
        fail('ASSISTANT_HOST_REBIND_REQUIRED');
    };
    await guard();await client.readHealth(signal);await guard();
    const supervisor=await host.readPluginSupervisor();
    if(supervisor?.generation!==prior.supervisor.generation) return {state:'changed'};
    const common=await import('./trelio-workspace.mjs');
    // Migration deliberately disables the plugin and leaves its journal in
    // place. As in setup and servicing, the loaded shell selects the owner of
    // this registration. Desktop servicing remains common to both profiles.
    const standalone=common.isCodexAssistantStandaloneShell(environment);
    const plugin=standalone?null:await host.readPluginUpdate(),desktop=await host.readCodexUpdate();
    const nativeOptions={environment,signal,guard,readIdentity:()=>host.readIdentity(),
      verifyContact:async()=>{await guard();await client.heartbeat(signal);await guard();}};
    // Keep one executable/environment selection for this invocation, never a
    // permission or inventory cache. Every actual native read still rechecks
    // the SAME current identity/pass/lease immediately before its fresh spawn.
    let optionsPromise;
    const pluginOptions=()=>optionsPromise??=(async()=>{
      const {resolveCodexExecutable,buildCodexEnvironment}=await import('./trelio-codex-conversation.mjs');
      const executable=await resolveCodexExecutable(environment,{signal});if(!executable)fail('ASSISTANT_CODEX_UNAVAILABLE');
      const {promisify}=await import('node:util'),{execFile}=await import('node:child_process');
      const execute=promisify(execFile),env=buildCodexEnvironment(environment);
      return {profile:'assistant',environment:env,execFileCommand:async(_command,args,options)=>{
        await guard();return execute(executable,args,{...options,env:{...env,GIT_TERMINAL_PROMPT:'0',GIT_PAGER:'cat'},
          timeout:30_000,signal,shell:false,windowsHide:true});}};
    })();
    const installed=async()=>{
      if(!plugin?.targetTreeSha256)fail('ASSISTANT_PLUGIN_UPDATE_FAILED');
      return readInventory?readInventory(plugin,guard,signal):common.readCodexPluginUpdateInventory({
        ...await pluginOptions(),receipt:{version:plugin.targetVersion,treeSha256:plugin.targetTreeSha256}});
    };
    // Uncertain installer/GUI effects keep THEIR independent journal. The only
    // repair here is code preservation for a positively missing OLD bootstrap;
    // all install/GUI/handoff/rollback remains the ORIGINAL daemon's next tick.
    if(plugin&&(!['ready','retargeting','verifying'].includes(plugin.stage)||plugin.failedVersion)
      ||desktop&&desktop.phase!=='ready'){
      if(plugin?.stage!=='rolling_back'||plugin.failedVersion!==plugin.targetVersion
        ||plugin.previousVersion===plugin.targetVersion||desktop&&desktop.phase!=='ready'
        ||typeof host.readPluginUpdatesEnabled!=='function'||await host.readPluginUpdatesEnabled()!==true)
        return {state:'maintenance_pending'};
      const current=await installed();
      if(current.state!=='installed'||current.version!==plugin.targetVersion||current.treeSha256!==plugin.targetTreeSha256)
        fail('ASSISTANT_PLUGIN_UPDATE_FAILED');
      // Only a facade actually loaded from this verified NEW native candidate
      // may preserve its old parent's code. No arbitrary cache/sibling scan,
      // previous facade, declared model path or guessed executable is admitted.
      if(!sameLocalPath(environment.TRELIO_PLUGIN_ROOT,current.installedPath))return {state:'maintenance_pending'};
      const previousRoot=path.join(path.dirname(current.installedPath),plugin.previousVersion);
      try{await fs.lstat(previousRoot);return {state:'maintenance_pending'};}
      catch(error){if(error.code!=='ENOENT')throw error;}
      const bootstrapGuard=async()=>{
        await guard();
        if(await host.readPluginUpdatesEnabled()!==true)fail('ASSISTANT_HOST_REBIND_REQUIRED');
        if(JSON.stringify(await host.readPluginUpdate())!==JSON.stringify(plugin))fail('ASSISTANT_PLUGIN_UPDATE_STATE_INVALID');
      };
      const deferred=new Error('Original registered parent is not running.');
      const beforeRestore=async()=>{
        // This literal path is a native action comparator ONLY. The common
        // verifier has already bound its cache family, immutable original full
        // receipt and unchanged hook component before invoking this callback.
        // Inspect validates the SAME registered principal/action/definition;
        // a stopped, changed, removed or unknown task cannot become a start.
        const previousLoader=path.join(previousRoot,'scripts','trelio-host-runtime-loader.mjs');
        const native=createRecovery({...nativeOptions,guard:bootstrapGuard,resolveLoader:async()=>previousLoader});
        const observation=validateAssistantBackgroundRecoveryObservation(await native.inspect());
        await bootstrapGuard();if(observation.state!=='running')throw deferred;
        const fresh=await installed();
        if(fresh.state!=='installed'||fresh.version!==plugin.targetVersion||fresh.treeSha256!==plugin.targetTreeSha256
          ||!sameLocalPath(fresh.installedPath,current.installedPath))fail('ASSISTANT_PLUGIN_UPDATE_FAILED');
        // Preserve the common late native device/owner contact before this
        // code-only publication too. A lost/denied heartbeat never becomes
        // permission to repair, clear health or repeat a business operation.
        await nativeOptions.verifyContact();await bootstrapGuard();
      };
      const restoration={version:plugin.previousVersion,treeSha256:plugin.previousTreeSha256,
        loadedPluginDirectory:previousRoot,loadedPluginVersion:plugin.previousVersion,guard:bootstrapGuard,signal,beforeRestore};
      let basis;
      try{basis=prepareBootstrap?await prepareBootstrap(restoration):await common.prepareAssistantCodexPluginRollbackHost({
        ...await pluginOptions(),...restoration});}
      catch(error){if(error===deferred)return {state:'maintenance_pending'};throw error;}
      if(basis!==null)fail('ASSISTANT_PLUGIN_UPDATE_FAILED');
      await bootstrapGuard();return {state:'bootstrap_restored'};
    }
    let loader,treeSha256,pluginVersion,previousRoot=null;
    if(standalone){
      // The standalone installer names the shell by its content digest.
      // Use that digest for recovery accounting only. The native inspector
      // still matches the exact loaded command before any start.
      loader=await resolveHostRuntimeLoader({environment});
      treeSha256=path.basename(environment.TRELIO_PLUGIN_ROOT);
    }else if(plugin){
      const inventory=await installed();
      if(inventory.state!=='installed'||inventory.version!==plugin.targetVersion||inventory.treeSha256!==plugin.targetTreeSha256)
        fail('ASSISTANT_PLUGIN_UPDATE_FAILED');
      // Use only the freshly verified native installed target from the SAME
      // protected receipt. A long-lived facade may still own the older shell;
      // neither a cache scan nor that old path selects the registered action.
      loader=await resolveHostRuntimeLoader({environment:{...environment,TRELIO_PLUGIN_ROOT:inventory.installedPath}});
      treeSha256=inventory.treeSha256;pluginVersion=inventory.version;
      // A stopped parent can have persisted `retargeting` BEFORE its atomic
      // native definition update. This exact previous version is structural
      // authority from the protected receipt and verified native cache family,
      // never a scan/newest-version guess or an executable from Task XML.
      if(plugin.stage==='retargeting'&&plugin.previousVersion!==plugin.targetVersion)
        previousRoot=path.join(path.dirname(inventory.installedPath),plugin.previousVersion);
    }else{
      loader=await resolveHostRuntimeLoader({environment});
      // The dedicated distribution embeds a separately versioned common
      // shell. Its exact cache basename/native manifest selects this version;
      // TRELIO_PLUGIN_VERSION must not be mistaken for that distribution.
      const retained=await common.retainLoadedCodexPluginInstallation({profile:'assistant',
        loadedPluginDirectory:environment.TRELIO_PLUGIN_ROOT,loadedPluginVersion:path.basename(path.resolve(environment.TRELIO_PLUGIN_ROOT))});
      treeSha256=retained.treeSha256;pluginVersion=retained.version;
    }
    const fingerprint=createHash('sha256').update(JSON.stringify({runtime:versions().hostRuntimeVersion,pluginVersion,treeSha256})).digest('hex');
    let native=createRecovery({...nativeOptions,resolveLoader:async()=>loader});
    return maintainAssistantBackgroundRecovery({identity:prior.identity,fingerprint,guard,
      inspect:async()=>{
        try{return await native.inspect();}catch(error){
          // Only a definitive READ-ONLY definition mismatch permits inspecting
          // the independently verified previous implementation. Never retry a
          // start, timeout, denied/I/O read or unknown native operation.
          if(error.code!=='ASSISTANT_BACKGROUND_CONFLICT'||!previousRoot)throw error;
          await guard();
          const retained=await(retainLoaded??common.retainLoadedCodexPluginInstallation)({profile:'assistant',
            loadedPluginDirectory:previousRoot,loadedPluginVersion:plugin.previousVersion});
          if(retained?.version!==plugin.previousVersion||retained.treeSha256!==plugin.previousTreeSha256)
            fail('ASSISTANT_PLUGIN_UPDATE_FAILED');
          // Unlike handoff's literal old-path comparator, this path becomes
          // executable ONLY after the SAME complete immutable-tree verifier
          // matches the saved receipt. Missing/pruned/changed code stays closed.
          const previousLoader=await resolveHostRuntimeLoader({environment:{...environment,TRELIO_PLUGIN_ROOT:previousRoot}});
          await guard();native=createRecovery({...nativeOptions,resolveLoader:async()=>previousLoader});
          return native.inspect();
        }
      },start:snapshot=>native.start(snapshot),
      readState:()=>host.readBackgroundRecovery(),writeState:(expected,next)=>host.writeBackgroundRecovery(expected,next)});
  }),{signal,pluginMaintenance:true}),signal);}finally{await runtime.close();}
};

/** Look for a handoff only after the stable assistant installer staged its
 * private loader. The existing maintenance lease owns native retargeting and
 * the caller receives the same clean host_handoff used by plugin upgrades. */
const readAssistantStandaloneHandoff=async(common,environment)=>{
  if(!await fs.stat(common.codexAssistantStandaloneShellsDirectory(environment)).then(info=>info.isDirectory(),()=>false))
    return null;
  const {readCodexAssistantStandaloneLoader}=await import('./trelio-codex-routing.mjs');
  return readCodexAssistantStandaloneLoader({environment,nodePath:process.execPath,acceptLoader:loader=>
    typeof loader==='string'&&path.isAbsolute(loader)&&path.basename(loader)==='trelio-host-runtime-loader.mjs'
    &&common.isCodexAssistantStandaloneShell({...environment,TRELIO_PLUGIN_ROOT:path.dirname(path.dirname(loader))})}).catch(()=>null);
};

/** Only the supervisor's signed tick enters plugin maintenance. An idle
 * model-facing MCP health call never closes the user's Desktop/setup chat.
 * Keep the existing SQLite coordinator lease and protected setup identity;
 * the common updater/retention and native executable resolver remain the only
 * installation/process paths. No experimental plugin/install RPC is used. */
export const runProductionAssistantPluginMaintenance = async (runtime,{context=productionContext,
  environment=process.env,platform=process.platform,signal}={}) => {
  if(platform!=='win32')return {state:'unsupported'};
  const sharedRuntime=await import('./trelio-workspace.mjs');
  if(sharedRuntime.isCodexAssistantStandaloneShell(environment))return {state:'disabled'};
  const directLoader=await readAssistantStandaloneHandoff(sharedRuntime,environment);
  // Existing setup explicitly excluded Desktop restart. Preserve that contract
  // until the human opts this paired device into maintenance once at setup.
  const policy=await context(async(_client,host)=>({enabled:await host.readPluginUpdatesEnabled(),codex:await host.readCodexUpdate?.()}),{signal});
  if(policy.enabled!==true&&!directLoader)return {state:'disabled'};
  // A prior Desktop deployment owns its GUI lifecycle until read-back. Do not
  // start a plugin installation/restart over that unresolved private journal.
  // The ordinary tick proceeds directly to the Desktop recovery below.
  if(policy.codex&&!['ready','failed','registration_failed','service_failed'].includes(policy.codex.phase))return {state:'codex_pending'};
  const deadline=AbortSignal.timeout(150_000);
  signal=signal?AbortSignal.any([signal,deadline]):deadline;
  return runtime.coordinator.maintainPluginAtIdleBoundary(coordinatorGuard=>context(async (lockedClient,lockedHost)=>lockedHost.withSetupLock(async()=>{
    // This control plane deliberately remains reachable under a business
    // version floor, but revoked/expired/paused devices cannot maintain code.
    await lockedClient.readHealth(signal);
    const common=sharedRuntime;
    if(directLoader){
      const guard=async()=>{
        await coordinatorGuard();
        if(await readAssistantStandaloneHandoff(common,environment)!==directLoader)fail('ASSISTANT_MCP_RECONNECT_REQUIRED');
      };
      await guard();
      const legacyLoader=await resolveHostRuntimeLoader({environment});
      const retarget=createAssistantWindowsBackground({environment,signal,previousLoaders:[legacyLoader],restartRequested:true,
        readIdentity:lockedHost.readIdentity,verifyContact:async()=>{await guard();await lockedClient.heartbeat(signal);},
        resolveLoader:async()=>directLoader});
      await retarget('retarget');
      return {state:'host_handoff',blockBusiness:true};
    }
    const {resolveCodexExecutable,buildCodexEnvironment}=await import('./trelio-codex-conversation.mjs');
    const {maintainAssistantPlugin,runAssistantWindowsDesktop}=await import('./trelio-assistant-setup.mjs');
    const {readAssistantCodexPluginReadiness}=await import('./trelio-assistant-codex.mjs');
    const executable=await resolveCodexExecutable(environment,{signal});
    if(!executable)fail('ASSISTANT_CODEX_UNAVAILABLE');
    const {promisify}=await import('node:util'),{execFile}=await import('node:child_process');
    const execute=promisify(execFile),env=buildCodexEnvironment(environment);
    const guard=async()=>{
      await coordinatorGuard();signal.throwIfAborted();
      if(['assistantId','deviceId','origin'].some(key=>lockedClient.identity[key]!==runtime.identity[key])
        ||['pending_owner','quiescing'].includes((await lockedHost.readActivation())?.stage)
        ||await lockedHost.readActivePass()!==null||await lockedHost.readPluginUpdatesEnabled()!==true)
        fail('ASSISTANT_HOST_REBIND_REQUIRED');
    };
    const execFileCommand=async(_command,args,options)=>{
      await guard();return execute(executable,args,{...options,env:{...env,GIT_TERMINAL_PROMPT:'0',GIT_PAGER:'cat'},
        timeout:40_000,signal,shell:false,windowsHide:true});
    };
    const inventory=async()=>{
      const journal=await lockedHost.readPluginUpdate();
      const rollingBack=['rolling_back','rollback_closing','rollback_retargeting'].includes(journal?.stage);
      const version=rollingBack?journal.previousVersion:journal?.targetVersion;
      const treeSha256=rollingBack?journal.previousTreeSha256:journal?.targetTreeSha256;
      const current=await common.readCodexPluginUpdateInventory({profile:'assistant',execFileCommand,environment:env,
        receipt:version&&treeSha256?{version,treeSha256}:null,allowMissingMarketplace:rollingBack||journal?.stage==='installing'});
      if(current.state==='installed'&&(!treeSha256||current.version!==version)){
        // Pin the exact NEW native candidate before maintenance adopts its
        // digest. A later GUI/native metadata refresh must still have that
        // original immutable basis; never manufacture it from changed bytes.
        const retained=await common.retainLoadedCodexPluginInstallation({profile:'assistant',
          loadedPluginDirectory:current.installedPath,loadedPluginVersion:current.version});
        if(retained.treeSha256!==current.treeSha256)fail('ASSISTANT_PLUGIN_UPDATE_FAILED');
      }
      return current;
    };
    const loadedPluginDirectory=environment.TRELIO_PLUGIN_ROOT;
    if(!loadedPluginDirectory||!path.isAbsolute(loadedPluginDirectory))fail('TRELIO_PLUGIN_RESTART_REQUIRED');
    const parent=await lockedHost.readPluginSupervisor();
    const bootstrapHost=parent?.generation!==environment.TRELIO_ASSISTANT_SUPERVISOR_GENERATION
      ||parent?.runtimeVersion!==requireTrelioComponentVersions().hostRuntimeVersion;
    const codex=await lockedHost.readCodexUpdate?.();
    const desktopUpdateRecovered=codex?.phase==='ready'&&codex.desktopGeneration!==null
      &&codex.previousVersion!==codex.targetVersion;
    return maintainAssistantPlugin({identity:runtime.identity,guard,inventory,bootstrapHost,desktopUpdateRecovered,
      readState:()=>lockedHost.readPluginUpdate(),
      writeState:(expected,next)=>lockedHost.writePluginUpdate(expected,next),
      upgrade:(current,beforeInstall)=>common.updateCodexPluginMarketplace({profile:'assistant',onlyIfNewerThan:current,beforeInstall,
        execFileCommand,environment:env,signal,loadedPluginDirectory,loadedPluginVersion:path.basename(loadedPluginDirectory)}),
      hooks:(operation,requirement,beforeInstall)=>operation==='inspect'
        ?common.inspectAssistantHookComponent({requirement,execFileCommand,environment:env})
        :common.installAssistantHookComponent({requirement,beforeInstall,execFileCommand,environment:env,signal}),
      rollback:(version,treeSha256)=>common.restoreAssistantCodexPluginVersion({version,treeSha256,execFileCommand,environment:env,
        loadedPluginDirectory,loadedPluginVersion:path.basename(loadedPluginDirectory)}),
      rollbackHost:async(version,treeSha256)=>{
        const state=await lockedHost.readPluginUpdate();
        return common.prepareAssistantCodexPluginRollbackHost({version,treeSha256,execFileCommand,environment:env,
          loadedPluginDirectory,loadedPluginVersion:path.basename(loadedPluginDirectory),guard,signal,
          allowMissingMarketplace:['rolling_back','rollback_closing','rollback_retargeting'].includes(state?.stage)});
      },
      desktop:(operation,generation)=>runAssistantWindowsDesktop(operation,generation,{environment,signal,guard}),
      activateHost:async installed=>{
        await guard();
        const restartRequested=bootstrapHost||path.resolve(installed.installedPath)!==path.resolve(loadedPluginDirectory);
        const journal=await lockedHost.readPluginUpdate();
        // These are only exact previously observed versions in the protected
        // journal. Old arguments are compared, never executed or adopted. This
        // also repairs the registration when rolling back an uncertain update.
        const {nextLoader,previousLoaders}=await resolveAssistantPluginHandoffLoaders({
          installedPath:installed.installedPath,loadedPluginDirectory,journal,environment});
        const retarget=createAssistantWindowsBackground({environment,signal,previousLoaders,restartRequested,
          resolveLoader:async()=>nextLoader,readIdentity:()=>lockedHost.readIdentity(),
          verifyContact:async()=>{await guard();await lockedClient.heartbeat(signal);await guard();}});
        await retarget('retarget');await guard();
        // The existing parent already understands quiescing. Its clean exit
        // releases the same lease/snapshot; the native one-shot trigger starts
        // the retargeted task later, without killing or detaching a process.
        return {state:restartRequested?'handoff':'current'};
      },
      probe:async installed=>{
        await readAssistantCodexPluginReadiness(process.cwd(),{environment:{...environment,TRELIO_PLUGIN_ROOT:installed.installedPath},signal});
        // Native global status may be null even with a cached catalogue. Prove
        // the exact installed shell can start a fresh signed request worker and
        // perform the genuine paired device read, without a model/new chat.
        const result=await requestCurrentAssistantRuntime({operation:'call',name:'get_assistant_status',arguments:{}},
          {environment,signal,timeoutMs:30_000,resolveLoader:async()=>path.join(installed.installedPath,'scripts','trelio-host-runtime-loader.mjs')});
        const value=result?.structuredContent;
        if(result?.isError||value?.assistantUserId!==runtime.identity.assistantId||value?.deviceId!==runtime.identity.deviceId)
          fail('ASSISTANT_MCP_RECONNECT_REQUIRED');
      },
    });
  }),{signal,pluginMaintenance:true}),signal).catch(error=>{
    if(['TRELIO_RUNTIME_LOCK_TIMEOUT','ASSISTANT_COORDINATOR_BUSY'].includes(error?.code))return {state:'deferred',blockBusiness:true};
    if(assistantHealthFailure(error))throw error;
    fail('ASSISTANT_PLUGIN_UPDATE_FAILED');
  });
};

/** Desktop servicing defaults on for paired assistants, with an identity-bound
 * owner opt-out. It reuses the strict coordinator and setup locks rather
 * than interpreting a quiet UI or an expired delivery as an idle computer. */
export const runProductionAssistantCodexMaintenance = async (runtime,{context=productionContext,environment=process.env,
  platform=process.platform,signal,nativeUpdate=runAssistantWindowsCodexUpdate,download=downloadCodexDesktop,desktop,service,probe}={}) => {
  if(platform!=='win32')return {state:'unsupported'};
  const policy=await context(async(_client,host)=>({enabled:await host.readCodexUpdatesEnabled(),state:await host.readCodexUpdate()}),{signal});
  if(!policy.enabled){
    // Revoking permission cannot silently make an unfinished installation idle.
    // Leave its journal intact and surface the same closed health incident.
    if(policy.state&&!['ready','failed','registration_failed','service_failed'].includes(policy.state.phase))fail('ASSISTANT_CODEX_UPDATE_FAILED');
    return {state:'disabled'};
  }
  // The protected journal already settles this maintenance slot. A healthy
  // Desktop package has no updater work until its next due check. Acquiring
  // the idle lease or opening native setup now can turn an unrelated transient
  // refusal into an update incident. Unfinished and failed attempts still
  // enter the ordinary guarded servicing path for their own read-back.
  if(policy.state?.phase==='ready'&&policy.state.failedVersion===null
    &&Date.now()-policy.state.checkedAt<CODEX_UPDATE_INTERVAL){
    return {state:'current',failedVersion:null};
  }
  const deadline=AbortSignal.timeout(15*60_000);signal=signal?AbortSignal.any([signal,deadline]):deadline;
  return runtime.coordinator.maintainPluginAtIdleBoundary(coordinatorGuard=>context(async(client,host)=>host.withSetupLock(async()=>{
    const guard=async()=>{
      await coordinatorGuard();signal.throwIfAborted();
      if(['assistantId','deviceId','origin'].some(key=>client.identity[key]!==runtime.identity[key])
        ||['pending_owner','quiescing'].includes((await host.readActivation())?.stage)
        ||await host.readActivePass()!==null||await host.readCodexUpdatesEnabled()!==true)fail('ASSISTANT_HOST_REBIND_REQUIRED');
      // Desktop servicing has its own policy and can outlive a normal tick.
      // A local default/identity never proves that this device is still live:
      // recheck the model-free native control plane before every effect, even
      // when plugin maintenance was disabled or the download took minutes.
      // Revocation, pause, owner removal and expiry must stop OS mutations.
      await client.readHealth(signal);signal.throwIfAborted();
    };
    const packagePath=await host.codexUpdatePackagePath();
    const update=(operation,extra={})=>nativeUpdate(operation,{environment,signal,guard,packagePath,...extra});
    const desktopEngine=desktop??(await import('./trelio-assistant-setup.mjs')).runAssistantWindowsDesktop;
    const serviceEngine=service??(await import('./trelio-assistant-setup.mjs')).runAssistantWindowsCodexService;
    return maintainAssistantCodexDesktop({identity:runtime.identity,guard,
      readState:()=>host.readCodexUpdate(),writeState:(expected,value)=>host.writeCodexUpdate(expected,value),
      inspect:()=>update('inspect'),prepare:sha256=>update('prepare',{sha256}),install:(sha256,version)=>update('install',{sha256,version}),
      register:(sha256,version)=>update('register',{sha256,version}),
      service:(operation,generation)=>serviceEngine(operation,generation,{environment,signal,guard}),
      download:(architecture,etag,installedVersion)=>download({architecture,etag,installedVersion,packagePath,signal}),
      desktop:(operation,generation)=>desktopEngine(operation,generation,{environment,signal,guard}),
      probe:probe??(async()=>{
        // A fresh process must still see the genuine configured/trusted plugin.
        // This never clears login/trust/dispatch latches or starts a model turn.
        const {readAssistantCodexPluginReadiness}=await import('./trelio-assistant-codex.mjs');
        await guard();await readAssistantCodexPluginReadiness(process.cwd(),{environment,signal});
        const response=await requestCurrentAssistantRuntime({operation:'call',name:'get_assistant_status',arguments:{}},
          {environment,signal,timeoutMs:30_000});
        if(response?.isError||response?.structuredContent?.assistantUserId!==runtime.identity.assistantId
          ||response?.structuredContent?.deviceId!==runtime.identity.deviceId)fail('ASSISTANT_MCP_RECONNECT_REQUIRED');
      }),
    });
  }),{signal,codexMaintenance:true}),signal).catch(error=>{
    if(['TRELIO_RUNTIME_LOCK_TIMEOUT','ASSISTANT_COORDINATOR_BUSY'].includes(error?.code))return {state:'deferred'};
    if(assistantHealthFailure(error))throw error;
    fail('ASSISTANT_CODEX_UPDATE_FAILED');
  });
};

/** One worker owns one native pass, retaining model-free polling and durable
 * recovery. Neither code maintenance nor a later worker replays that pass. */
export const runAssistantBackgroundTick = async ({createHost=createAssistantRuntimeHost,signal,
  pluginMaintenance=runProductionAssistantPluginMaintenance,codexMaintenance=runProductionAssistantCodexMaintenance,wait=waitForAssistantPoll,
  now=()=>performance.now()}={}) => {
  if(signal?.aborted)fail('ASSISTANT_COORDINATOR_STOPPED');
  const startedAt=now();
  const host=await createHost();
  // Sampling runs alongside native work, independently of quota/model readiness.
  // Only its own timer is cancelled here; it never aborts the business pass.
  const monitorStop=new AbortController(),monitorSignal=signal?AbortSignal.any([signal,monitorStop.signal]):monitorStop.signal;
  let hostMetricsEnabled=false;
  const sample=async()=>{try{hostMetricsEnabled=(await host.hostHealth?.(monitorSignal))?.enabled===true;}catch{}};
  const firstSample=sample();
  const monitor=(async()=>{
    await firstSample;
    while(!monitorSignal.aborted){
      await waitForAssistantPoll(60_000,monitorSignal);
      if(!monitorSignal.aborted)await sample();
    }
  })();
  const reportDispatch=async(dispatch,error=null)=>{
    const failure=dispatch?.failure?.code==='ASSISTANT_CODEX_MODEL_CAPACITY'
      && (!error||['ASSISTANT_COORDINATOR_DELIVERY_UNCERTAIN','ASSISTANT_COORDINATOR_DELIVERY_REVIEW_REQUIRED'].includes(error.code))
      ?{code:'ASSISTANT_CODEX_MODEL_CAPACITY'}:dispatch?.reasons?.includes('delivery_uncertain')
      ?{code:'ASSISTANT_COORDINATOR_DELIVERY_UNCERTAIN'}:error;
    // The CURRENT signed worker reports even when its long-lived parent knows
    // only an older health enum. Failed reporting never hides the original
    // cause, advances a cursor, clears the fence or repeats native work.
    if(failure&&host.reportDispatchFailure)try{await host.reportDispatchFailure(failure);}catch{}
  };
  const runOnce=async()=>{
  try {
    // The already-running stable supervisor selects this fresh signed worker;
    // enabling maintenance needs no extra plugin ABI or manual parent restart.
    const update=await pluginMaintenance(host,{signal});
    if(update?.blockBusiness){
      if(update.state==='host_handoff')return {schemaVersion:1,state:'quiescing'};
      if(update.state==='hook_review')await reportDispatch(null,{code:'ASSISTANT_HOOK_REVIEW_REQUIRED'});
      return {schemaVersion:1,state:'blocked',reason:update.state};
    }
    if(update?.failedVersion||update?.state==='rolled_back')await reportDispatch(null,{code:'ASSISTANT_PLUGIN_UPDATE_FAILED'});
    // Finish plugin activation first; two independent installers must never
    // close/activate Desktop under competing journals. The same coordinator
    // lease/setup mutex then excludes new tasks, unreleased writers and login.
    const codex=await codexMaintenance(host,{signal});
    if(codex?.blockBusiness){
      if(codex.state==='hook_review')await reportDispatch(null,{code:'ASSISTANT_HOOK_REVIEW_REQUIRED'});
      return {schemaVersion:1,state:'blocked',reason:codex.state};
    }
    if(codex?.failedVersion)await reportDispatch(null,{code:'ASSISTANT_CODEX_UPDATE_FAILED'});
    // Let the supervisor reselect the installed runtime after prolonged
    // servicing before this worker can claim any business pass.
    if(now()-startedAt>=150_000)return {schemaVersion:1,state:'idle'};
    let usage=null;
    try{usage=await host.codexUsage?.(signal);}catch{
      // An unavailable usage read cannot erase an already stored quota block.
      // Polling remains safe, but a fresh worker must not guess it can start.
      await host.coordinator.pollOnce(signal);
      return {schemaVersion:1,state:'blocked',reason:'codex_usage_unavailable'};
    }
    await host.coordinator.pollOnce(signal);
    if(usage?.blocked)return {schemaVersion:1,state:'blocked',reason:'codex_usage_limited'};
    let done=false,pollFailure=null;
    const work=host.coordinator.workOnce(signal).then(value=>({value}),error=>({error})).finally(()=>{done=true;});
    while(!done && !signal?.aborted) {
      const pollWait=new AbortController();
      await Promise.race([work,wait(30_000,signal?AbortSignal.any([signal,pollWait.signal]):pollWait.signal)]);
      pollWait.abort();
      if(!done && !signal?.aborted) {
        // A temporary inventory outage cannot independently replay/cancel a
        // native operation. Its own exact task watcher continues to authorize
        // or abort it. The next poll retries only model-free source reads.
        try {await host.coordinator.pollOnce(signal);pollFailure=null;} catch(error){pollFailure=error;}
      }
    }
    if(signal?.aborted)await host.coordinator.close();
    const result=await work;if(result.error)throw result.error;
    if(pollFailure)throw pollFailure; // Preserve a source outage after settling the one native pass.
    const dispatch=await host.coordinator.dispatchStatus(signal);
    await reportDispatch(dispatch);
    const nextPollMs=host.coordinator.modelCapacityRetryDelay?.();
    return {schemaVersion:1,state:['blocked','unknown','queued'].includes(dispatch.state)?dispatch.state:result.value===null?'idle':'checked',dispatch,
      ...(nextPollMs?{nextPollMs}:{})};
  } catch(error) {
    let dispatch=null;
    try{dispatch=await host.coordinator.dispatchStatus?.(signal);}catch{}
    await reportDispatch(dispatch,error);
    // A confirmed native capacity failure is a paced WAIT, not unknown work.
    // Returning its closed projection also keeps an older long-lived parent
    // from manufacturing a generic dispatch-review latch on every tick.
    if(dispatch?.failure?.code==='ASSISTANT_CODEX_MODEL_CAPACITY'
      &&['ASSISTANT_COORDINATOR_DELIVERY_UNCERTAIN','ASSISTANT_COORDINATOR_DELIVERY_REVIEW_REQUIRED'].includes(error.code))
      return {schemaVersion:1,state:'blocked',dispatch,...(host.coordinator.modelCapacityRetryDelay?.()?{nextPollMs:host.coordinator.modelCapacityRetryDelay()}:{})};
    throw error;
  }
  };
  let tickResult;
  try {tickResult=await runOnce();}
  finally {await firstSample;monitorStop.abort();await monitor;await host.close();}
  return hostMetricsEnabled?{...tickResult,nextPollMs:Math.min(tickResult.nextPollMs??60_000,60_000)}:tickResult;
};

/** The old plugin cache can disappear while this facade is still alive. A
 * diagnostic device report does not need that missing loader; use the retained
 * protected control plane, never another plugin path or a business fallback. */
export const reportAssistantMaintenanceFailure = async (error, client = null) => {
  const code=assistantHealthFailure(error);
  if(!code)return;
  const report=async connection=>{
    const current=await connection.readHealth();
    // A new worker and an older/newer parent can both observe this SAME fence.
    // The second read must preserve the current incident rather than rewrite
    // contact/CAS or cover a newer unrelated problem. Native generations still
    // independently deduplicate every concurrent report at commit.
    if(['dispatch_review_required','codex_capacity_wait'].includes(code)&&(current.code===code||current.latchedCodes?.includes(code)))return current;
    return connection.reportHealth({expectedRevision:current.revision,clientRequestId:randomUUID(),code});
  };
  return client?report(client):productionContext(report);
};

// A successful task can follow a failed installer on the previous host.
// Both recovery paths must read the same installed state before they can
// announce readiness. A standalone Codex has no plugin to service.
const verifyAssistantInstalledUpdates=async host=>{
  const {isCodexAssistantStandaloneShell}=await import('./trelio-workspace.mjs');
  const update=isCodexAssistantStandaloneShell()?null:await host.readPluginUpdate?.();
  if(update?.failedVersion||update?.stage==='failed')fail('ASSISTANT_PLUGIN_UPDATE_FAILED');
  const codex=await host.readCodexUpdate?.();
  if(codex?.failedVersion||codex&&codex.phase!=='ready')fail('ASSISTANT_CODEX_UPDATE_FAILED');
};

/** Called only after the SAME coordinator has committed its exact native +
 * business receipt and released the protected pass. No status read calls this
 * function. Preserve a newer unrelated incident; CAS/network failures cannot
 * roll back the committed work or replay the native/provider action. */
export const reportAssistantDispatchRecovery = async (client,host) => {
  try {
    // Only this committed business/native boundary clears either obligation.
    // Re-read between independent CAS reports; an auth/hook/other dispatch
    // incident cannot be erased by successfully recovering a capacity episode.
    for(const reason of ['dispatch_review_required','codex_capacity_wait']) {
      const current=await client.readHealth();
      if(!['dispatch_review_required','codex_capacity_wait'].includes(current.code))return;
      if(current.code!==reason&&!current.latchedCodes?.includes(reason))continue;
      if(host)await verifyAssistantInstalledUpdates(host);
      await client.reportHealth({expectedRevision:current.revision,clientRequestId:randomUUID(),
        code:'ready',clearedReason:reason});
    }
  } catch { /* A future genuine completion may safely retry this diagnostic boundary. */ }
};

/** A non-authorizing generation stamp identifies this actual immutable parent,
 * not a fresh request worker. It is separate from hook/pass/owner authority.
 * The private store and setup mutex remain the only state engine. */
export const recordProductionAssistantSupervisor = async (identity,generation) => {
  if(process.platform!=='win32')return;
  return productionContext((_client,host)=>host.withSetupLock(()=>host.recordPluginSupervisor(
    requireTrelioComponentVersions().hostRuntimeVersion,generation,identity)));
};

/** Technical recovery also remains reachable in an already-loaded signed
 * parent when a new plugin/runtime floor prevents a fresh worker from loading.
 * Only global device metadata, verified native plugin code and the SAME idle
 * lease are used. No old business code, model turn or company content runs. */
export const maintainAssistantUnavailableWorker = async ({environment=process.env,signal}={}) => {
  if(process.platform!=='win32')return {state:'disabled'};
  const {isCodexAssistantStandaloneShell}=await import('./trelio-workspace.mjs');
  if(!isCodexAssistantStandaloneShell(environment)
    &&await productionContext((_client,host)=>host.readPluginUpdatesEnabled())!==true)
    return {state:'disabled'};
  const runtime=await createAssistantRuntimeHost();
  try{
    const plugin=await runProductionAssistantPluginMaintenance(runtime,{environment,signal});
    return plugin?.blockBusiness?plugin:await runProductionAssistantCodexMaintenance(runtime,{environment,signal});
  }
  finally{await runtime.close();}
};

/** Stable model-free supervisor of our own runtime workers.
 * A fresh verified loader selects the immutable implementation for every
 * cycle. Updates wait for the active pass; no in-process import replacement,
 * guessed plugin cache or business retry is involved. Explicitly opted-in
 * plugin maintenance owns its separate idle Desktop/registered-parent handoff.
 * OS registration is a separate explicit onboarding step.
 */
export const runAssistantBackground = async ({signal,request=requestCurrentAssistantRuntime,
  readHost=()=>productionContext(async(client,host)=>({identity:client.identity,activation:await host.readActivation()})),
  verifyRegistration=async()=>process.platform==='win32'?(await createProductionAssistantBackground())('status'):null,
  startConsoleIcon=async identity=>(await import('./trelio-assistant-setup.mjs')).startAssistantWindowsConsoleIcon({identity}),
  wait=waitForAssistantPoll,reportFailure=reportAssistantMaintenanceFailure,
  environment=process.env,preservePlugin=startLoadedCodexPluginPreservation,
  recordSupervisor=async()=>{},maintainUnavailableWorker=async()=>({state:'disabled'})}={}) => {
  const controller=new AbortController();
  const stop=()=>controller.abort();
  const effective=signal?AbortSignal.any([signal,controller.signal]):controller.signal;
  process.on('SIGTERM',stop);process.on('SIGINT',stop);
  let consoleIcon=null,pluginPreservation=null;
  try {
    let initial=null,identity=null;
    const fenced=value=>['pending_owner','quiescing'].includes(value?.activation?.stage);
    // A failed native/private startup READ must not destroy the only remaining
    // five-minute clock when no chat/MCP is open. OS crash restarts are finite;
    // exhausting them previously left a valid registered assistant inert until
    // the next logon. Keep this SAME parent alive, with all business/maintenance
    // requests still behind the complete original startup admission. Each read
    // retains its ordinary private/native deadline; waiting grants no authority.
    //
    // Pin the first observed identity across failed attempts. Rebinding or an
    // owner replacement stops this old parent instead of adopting another host.
    // Only the two startup READS participate. Code publication/preservation and
    // supervisor-record writes remain outside this retry boundary: a timeout
    // there must never be mistaken for an absent effect and replayed.
    while(!effective.aborted){
      let readStage='identity';
      try{
        const observed=await readHost();
        effective.throwIfAborted();
        if(!observed?.identity)fail('ASSISTANT_HOST_NOT_CONFIGURED');
        const observedIdentity=JSON.stringify(observed.identity);
        if(identity!==null&&observedIdentity!==identity)
          return {schemaVersion:1,state:'stopped',reason:'identity_changed'};
        identity??=observedIdentity;
        if(fenced(observed))return {schemaVersion:1,state:'stopped',reason:'replacement_pending'};
        // Never turn a failed/foreign/unknown OS observation into an updater,
        // scheduler start, GUI action or business pass. Only repeat this exact
        // read after waiting; it must positively match before continuing.
        readStage='registration';
        await verifyRegistration();effective.throwIfAborted();
        initial=observed;
        break;
      }catch(error){
        // Definitive absence, foreign/disabled definitions, denied access,
        // corrupt state and unknown exceptions retain their original hard
        // refusal. A transient READ failure permits another READ, never a
        // registration/start/retarget, GUI or business-operation retry.
        const temporary=readStage==='identity'?error?.code==='ASSISTANT_PRIVATE_UNAVAILABLE'
          :['ASSISTANT_BACKGROUND_READBACK_FAILED','ASSISTANT_BACKGROUND_UNAVAILABLE'].includes(error?.code);
        if(!effective.aborted&&!temporary)throw error;
        if(!effective.aborted)await reportFailure(error).catch(()=>undefined);
        if(!effective.aborted)await wait(300_000,effective);
      }
    }
    if(effective.aborted||initial===null)return {schemaVersion:1,state:'stopped'};
    // Keep the original one-attempt immutable-code/structural-write boundary.
    // No model/health tick starts until it has completed and read back normally.
    const {isCodexAssistantStandaloneShell}=await import('./trelio-workspace.mjs');
    if(!isCodexAssistantStandaloneShell(environment)){
      pluginPreservation=preservePlugin({environment});
      await pluginPreservation.ready;
    }
    if(effective.aborted)return {schemaVersion:1,state:'stopped'};
    const generation=randomUUID();
    await recordSupervisor(initial.identity,generation);
    if(effective.aborted)return {schemaVersion:1,state:'stopped'};
    const workerEnvironment={...environment,TRELIO_ASSISTANT_SUPERVISOR_GENERATION:generation};
    // Cosmetic only, after the exact identity/OS registration checks. The
    // helper refuses shared/hidden/terminal-host windows; a failed icon never
    // changes admission, native work, its deadline or a running window's focus.
    try{consoleIcon=await startConsoleIcon(initial.identity);}catch{}
    while(!effective.aborted) {
      let nextPollMs=300_000;
      try {
        const current=await readHost();
        if(JSON.stringify(current?.identity)!==identity||fenced(current))break;
        const health=await request({operation:'health'},{signal:effective,environment:workerEnvironment});
        if(health?.state==='quiescing')break;
        if(!effective.aborted){
          // The signed tick owns any native writer lease it acquires. The
          // supervisor waits for its result or cancels it on actual shutdown.
          const cycle=await request({operation:'background_tick'},{signal:effective,timeoutMs:null,environment:workerEnvironment});
          if(cycle?.state==='quiescing')break;
          if(Number.isSafeInteger(cycle?.nextPollMs)&&cycle.nextPollMs>=1000&&cycle.nextPollMs<=300_000)nextPollMs=cycle.nextPollMs;
          // A retained unknown operation can be returned by reconciliation
          // without throwing. Report only this closed, device-global fence;
          // missing model and waiting-owner remain their independent policies.
          if(cycle?.dispatch?.reasons?.includes('delivery_uncertain'))
            await reportFailure({code:'ASSISTANT_COORDINATOR_DELIVERY_UNCERTAIN'}).catch(()=>undefined);
        }
      } catch(error) {
        if(!effective.aborted)await reportFailure(error).catch(()=>undefined);
        if(!effective.aborted)try{
          const maintenance=await maintainUnavailableWorker({environment:workerEnvironment,signal:effective});
          if(maintenance?.state==='host_handoff')break;
        }catch(maintenanceError){await reportFailure(maintenanceError).catch(()=>undefined);}
        // Retained SQLite/native-start/pass receipts own recovery. This is the
        // next polling cycle, never a second invocation of a business tool.
      }
      if(!effective.aborted)await wait(nextPollMs,effective);
    }
    return {schemaVersion:1,state:'stopped'};
  } finally {
    try{await consoleIcon?.close?.();}catch{} // Cosmetic cleanup cannot hide a work/transport outcome.
    await pluginPreservation?.close?.();
    process.removeListener('SIGTERM',stop);process.removeListener('SIGINT',stop);
  }
};

/** Recovering a draft changes only the exact Run's existing state. Native
 * list filtering hides unrelated tools; this check also rejects stale
 * catalogues and disallowed operations of the generic continuation tool. */
const assertWorkspaceDraftRecoveryCall=async({name,arguments:args},draft)=>{
  const {ASSISTANT_WORKSPACE_DRAFT_TOOLS,ASSISTANT_WORKSPACE_ACCEPTED_TOOLS,ASSISTANT_NAMED_ARCHIVE_RECOVERY_TOOLS,
    assistantRecoveredOutcomeCompletion}=await import('./trelio-assistant-inbox.mjs');
  if(draft.recoveredOutcome){
    if(name!=='complete_assistant_pass'||!draft.recoveryReviewId)fail('ASSISTANT_CAPABILITY_UNAVAILABLE');
    const {taskPass:_scope,runtimeSessionProof:_proof,...input}=args;
    // Native admission still validates the actual scope and proof. Even an
    // older cached schema cannot choose different completion fields.
    if(!isDeepStrictEqual(input,assistantRecoveredOutcomeCompletion(draft.recoveredOutcome.plan,draft.recoveryReviewId)))
      fail('ASSISTANT_CAPABILITY_UNAVAILABLE');
    return;
  }
  const accepted=draft.acceptedHead!==undefined;
  const interruptedFinish=draft.finishPending===true;
  const saveOnly=draft.namedArchive||draft.portableFinish||draft.localDraft;
  const same=value=>value?.workspaceId===draft.workspaceId&&value?.runId===draft.runId;
  let permitted=(accepted?ASSISTANT_WORKSPACE_ACCEPTED_TOOLS:saveOnly
    ?ASSISTANT_NAMED_ARCHIVE_RECOVERY_TOOLS:ASSISTANT_WORKSPACE_DRAFT_TOOLS).includes(name);
  if(!accepted&&name==='prepare_assistant_workspace_run')permitted=same(args)&&args.relatedWorkspaceIds===undefined;
  if(!accepted&&name==='continue_assistant_workspace_action')permitted=
    (!saveOnly||args.operation!=='checkpoint')
    &&['open','status','heartbeat','checkpoint','finish'].includes(args.operation)
    &&same(args.operation==='open'?args.parameters:args.runIdentity)
    &&(args.operation!=='checkpoint'||!interruptedFinish&&args.parameters?.type==='draft')
    &&(args.operation!=='finish'||args.parameters?.taskOutcome==='no_status_change');
  if(!accepted&&name==='use_assistant_workspace_files'){
    const {parseAssistantRunFileCommand}=await import('./trelio-workspace-files.mjs');
    permitted=same(args.runIdentity)&&(interruptedFinish?['list','read']:['list','read','replace'])
      .includes(parseAssistantRunFileCommand(args.command).action);
  }
  if(name==='complete_assistant_pass')permitted=!saveOnly&&args.workspaceId===draft.workspaceId&&args.acceptedRunId===draft.runId
    &&(accepted||interruptedFinish
      ?(accepted?args.workspaceHead===draft.acceptedHead:/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(args.workspaceHead??''))
        &&['active','waiting_external','waiting_owner','blocked','completed'].includes(args.goalState)
      :args.goalState==='completed')
    &&args.noChange===false&&args.replyCommentId===undefined&&args.ownerDecisionId===undefined
    &&(!draft.retainedHandoff||args.goalState!=='completed')
    &&(args.processedSourceReferences===undefined||Array.isArray(args.processedSourceReferences)&&args.processedSourceReferences.length===0);
  if(!permitted)fail('ASSISTANT_CAPABILITY_UNAVAILABLE');
};
const readProductionWorkspaceDraftRecovery=async(identity,host,active=undefined)=>{
  if(active===undefined)active=await host.readActivePass();
  if(!active||active.kind==='source_intake')return null;
  const [{validateAssistantActivePass},{openAssistantDatabase},{readAssistantWorkspaceDraftRecovery},common]=await Promise.all([
    import('./trelio-assistant-hook.mjs'),import('./trelio-assistant-private.mjs'),
    import('./trelio-assistant-inbox.mjs'),import('./trelio-workspace.mjs')]);
  const pass=validateAssistantActivePass(active,identity);
  if(pass.retiredPass)return {retiredPass:pass.retiredPass};
  const directory=path.join(common.resolveWorkspaceBridgeConfigDirectory(),'digital-assistants','runtime',pass.assistantId.toLowerCase(),pass.deviceId.toLowerCase());
  // Never create/migrate the inbox from a business tool. Authority and the
  // model surface remain tied to the SAME protected pass and journal.
  const opened=await openAssistantDatabase(directory,{readOnly:true});
  try{
    const draft=readAssistantWorkspaceDraftRecovery(opened.database,pass);
    // A new reconciliation pass can itself be interrupted. Keep both fences:
    // the immutable provider-read ceiling and any already pinned own draft.
    return pass.retiredReconcile?{...draft,retiredReconcile:pass.retiredReconcile,...(pass.retiredScheduled?{retiredScheduled:pass.retiredScheduled}:{})}:draft;
  }
  finally{await opened.close();}
};
export const executeAssistantRuntimeRequest = async (request,{context=productionContext,proxyFor=createProductionAssistantMcp,
  readDraftRecovery=context===productionContext?readProductionWorkspaceDraftRecovery:async()=>null,
  backgroundTick=runAssistantBackgroundTick,requestRuntime=requestCurrentAssistantRuntime,upgradeRuntime=prepareHostRuntimeUpgrade,
  backgroundRecovery=runProductionAssistantBackgroundRecovery,
  companyContextOperation=executeAssistantCompanyContextRequest,
  createRuntimeHost=createAssistantRuntimeHost,
  versions=requireTrelioComponentVersions,prepareSource=async input=>(await import('./trelio-assistant-transport.mjs')).prepareAssistantSourceAccount(input),
  prepareLocalConnection=async input=>(await import('./trelio-assistant-transport.mjs')).prepareAssistantLocalConnection(input),
  localSkillTool=executeAssistantLocalSkillTool,
  prepareEncryption=async input=>(await import('./trelio-assistant-transport.mjs')).prepareAssistantCompanyEncryption(input),
  configureSource=async input=>(await import('./trelio-assistant-transport.mjs')).configureAssistantEmailSource(input),
  configureTelegramSource=async input=>(await import('./trelio-assistant-transport.mjs')).configureAssistantTelegramSource(input),
  configureMaxSource=async input=>(await import('./trelio-assistant-transport.mjs')).configureAssistantMaxSource(input),
  verifyMaxSource=async input=>(await import('./trelio-assistant-transport.mjs')).verifyAssistantMaxSource(input),
  verifySource=async input=>(await import('./trelio-assistant-transport.mjs')).verifyAssistantEmailSource(input)}={}) => {
  validateAssistantRuntimeRequest(request);
  if(['company_context_prepare','company_context_read','company_context_search','company_context_validate'].includes(request.operation))return companyContextOperation(request);
  if(['health','health_check','background_tick'].includes(request.operation)){
    // Fresh workers fence legacy supervisors too: an old parent may ignore
    // this structural response and remain running, but cannot start polling,
    // updater work or another task while replacement is pending. It must be
    // stopped manually only after the exact protected pass has settled.
    const pending=await context(async(_client,host)=>['pending_owner','quiescing'].includes((await host.readActivation?.())?.stage));
    if(pending===true)return {schemaVersion:1,state:'quiescing'};
  }
  if(request.operation==='background_tick')return backgroundTick();
  if(request.operation==='health') {
    const canUpdate=await context(async (_client,host)=>!await host.readActivePass());
    if(canUpdate===null)return null;
    // The updater is the only source of an untyped install failure. A busy
    // coordinator, a lost health_check pipe or a competing health report can
    // happen on either side of it. None is evidence about the signed package.
    let health,updateFailed=false;
    const update=async()=>{
      try { await upgradeRuntime({timeoutMs:30_000}); }
      catch(error) { updateFailed=true;throw error; }
    };
    try {
      if(canUpdate)await update();
      else {
        // The current worker verifies an idle terminal boundary under the
        // existing SQLite lease. A completed retained pass must not deadlock
        // the very signed update which repairs its recovery flow. An expired
        // task with a released native writer also permits maintenance. Its
        // unresolved delivery, draft and operation receipts stay untouched.
        const runtime=await createRuntimeHost();
        try {
          // A live pass can defer servicing. The same installed worker could
          // still read the catalogue, but that cannot verify a deferred update
          // or clear an existing update incident.
          const checked=await runtime.coordinator.updateRuntimeAtBoundary(update);
          if(!checked)return {schemaVersion:1,state:'deferred'};
        } finally{await runtime.close();}
      }
      // Downloading is not activation. A new worker selected by the verified
      // pointer proves the actual loaded version before reporting recovery.
      health=await requestRuntime({operation:'health_check'});
    } catch(error) {
      // Keep the last confirmed state until the next ordinary check. In
      // particular, never replace a concurrent worker's successful report
      // with a fabricated update error or acknowledge an unresolved incident.
      const code=assistantHealthFailure(error)??(updateFailed?'runtime_update_failed':null);
      if(!code)return {schemaVersion:1,state:'deferred'};
      return context(client=>maintainAssistantHost({client,versions:versions(),failure:code}));
    }
    if(canUpdate){
      const recovery=await backgroundRecovery({context,createHost:createRuntimeHost});
      if(recovery?.state==='review_required')await reportAssistantMaintenanceFailure({code:'ASSISTANT_COORDINATOR_HOST_REVIEW_REQUIRED'});
    }
    return health;
  }
  if(request.operation==='health_check') {
    return context(async (client,host)=>{
      let catalog=null;
      const state=await maintainAssistantHost({client,versions:versions(),
        probe:async signal=>{
          await verifyAssistantInstalledUpdates(host);
          const proxy=await proxyFor();if(!proxy)fail('ASSISTANT_HOST_NOT_CONFIGURED');
          catalog=assistantWorkerToolCatalogue(await proxy.listTools(signal));
        },
      });
      // Discovery is read-only metadata, independent of idle-only maintenance.
      // A retained pass may be precisely the reason a loaded Desktop catalogue
      // needs the new signed worker's definitions. Never clear health, renew a
      // pass or replay a tool here; the old facade only emits list_changed.
      if(catalog===null){const proxy=await proxyFor();if(proxy)catalog=assistantWorkerToolCatalogue(await proxy.listTools());}
      return {...state,...(catalog===null?{}:{catalogRevision:assistantCatalogRevision(catalog)})};
    });
  }
  if(!['list','call'].includes(request.operation))fail('ASSISTANT_REQUEST_INVALID');
  // Validate the exact tool before any credential read, as in ordinary MCP.
  const {ASSISTANT_MCP_TOOLS}=await import('./trelio-assistant-transport.mjs');
  const localConnection=request.operation==='call'&&request.name===ASSISTANT_LOCAL_CONNECTION_TOOL.name;
  const localSkill=request.operation==='call'&&assistantLocalSkillAdmission(request.name)!==undefined;
  const localSkillArguments=localSkill?assistantLocalSkillArguments(request.name,request.arguments):null;
  const changesPolling=localSkillArguments?.operation==='set_background';
  if(localConnection&&(!request.arguments||Object.getPrototypeOf(request.arguments)!==Object.prototype
    ||Object.keys(request.arguments).sort().join(',')!=='clientRequestId,companyId,skillId'
    ||request.arguments.companyId!==null&&!new RegExp(UUID,'u').test(request.arguments.companyId??'')
    ||!new RegExp(UUID,'u').test(request.arguments.clientRequestId??'')
    ||!['telegram-mtproto','email-imap-smtp','max-web'].includes(request.arguments.skillId)))fail('ASSISTANT_SETUP_INVALID_INPUT');
  const sourceSetup=request.operation==='call'&&sourceToolNames().includes(request.name);
  const interactiveSourceSetup=sourceSetup&&interactiveSourceTool(request.name)||localSkill&&request.name==='use_assistant_skill';
  const sourceVerification=sourceSetup&&[ASSISTANT_EMAIL_VERIFY_TOOL.name,ASSISTANT_MAX_VERIFY_TOOL.name].includes(request.name);
  const encryptionSetup=request.operation==='call'&&request.name===ASSISTANT_ENCRYPTION_SETUP_TOOL.name;
  const encryptionArguments=encryptionSetup?request.arguments:null;
  if(encryptionSetup&&(!encryptionArguments||Object.getPrototypeOf(encryptionArguments)!==Object.prototype
    ||Object.keys(encryptionArguments).sort().join(',')!=='companyId,companySlug'
    ||!new RegExp(UUID,'u').test(encryptionArguments.companyId??'')||typeof encryptionArguments.companySlug!=='string'
    ||!encryptionArguments.companySlug.length||encryptionArguments.companySlug.length>120
    ||/[\x00-\x20\x7f]/u.test(encryptionArguments.companySlug)))fail('ASSISTANT_SETUP_INVALID_INPUT');
  const sourceArguments=sourceSetup?sourceSetupArguments(request.arguments):null;
  if(sourceSetup&&(interactiveSourceSetup||sourceVerification)&&sourceArguments.sourceId===null)fail('ASSISTANT_SETUP_INVALID_INPUT');
  if(request.operation==='call' && !sourceSetup && !localConnection && !localSkill && !encryptionSetup && !ASSISTANT_MCP_TOOLS.includes(request.name))fail('ASSISTANT_CAPABILITY_UNAVAILABLE');
  const signedRequest=request.operation==='call'&&assistantUsesSignedRequestBudget(request.name,request.arguments);
  return context(async (client,host,store)=>{
    // The local catalogue does not perform task actions. The ordinary skill
    // endpoint verifies its signed conversation at prepare and before native
    // effects. An unrelated retained task draft must not select its recovery
    // tool set for those independent calls.
    if(request.operation==='call'&&(!localSkill||changesPolling)){
      const draft=await readDraftRecovery(client.identity,host);
      if(draft?.retiredReconcile){
        const {assertAssistantReconcileTool}=await import('./trelio-assistant-hook.mjs');
        assertAssistantReconcileTool(request.name,request.arguments);
        if(draft.workspaceId)await assertWorkspaceDraftRecoveryCall(request,draft);
      }else if(draft?.retiredPass){
        const {assertAssistantRetiredPassTool}=await import('./trelio-assistant-hook.mjs');
        assertAssistantRetiredPassTool(draft.retiredPass,request.name,request.arguments);
      }else if(draft)await assertWorkspaceDraftRecoveryCall(request,draft);
    }
    const current=await client.readHealth();
    const blocked=assistantHealthCompatibility(current,versions());
    if(blocked) {
      await client.reportHealth({expectedRevision:current.revision,clientRequestId:randomUUID(),code:blocked});
      fail(blocked==='plugin_update_required'?'ASSISTANT_PLUGIN_UPDATE_REQUIRED':'ASSISTANT_RUNTIME_UPDATE_REQUIRED');
    }
    // Old long-lived facades forward their current presentation verbatim.
    // Select the original call's native view in this newly verified worker,
    // before any business dispatch. No failed effect is retried and no cached
    // schema is used as authority.
    const requestedProfile=request.presentationProfile??'task';
    const proxy=await proxyFor({presentationProfile:request.operation==='call'
      ?assistantMcpCallProfile(requestedProfile,request.name,request.arguments):requestedProfile,
      ...(request.prepareCompanySearch?{prepareCompanySearch:request.prepareCompanySearch}:{})});
    if(!proxy)return request.operation==='list'?[]:fail('ASSISTANT_HOST_NOT_CONFIGURED');
    try {
      let result;
      if(localSkill){
        try{
          if(changesPolling&&await host.readActivePass())fail('ASSISTANT_LOCAL_SETUP_TASK_ACTIVE');
          const {runtimeHookSignal}=await import('./trelio-hook-private-session.mjs');
          const perform=()=>localSkillTool(request.name,localSkillArguments,{identity:client.identity,client,host,store,signal:runtimeHookSignal()});
          // Keep the scheduler's setup mutex for changing the poller itself.
          // Account setup uses the provider/session locks and account CAS, so
          // a parked login form cannot hold the device-wide scheduling lock.
          const value=changesPolling?await host.withSetupLock(perform):await perform();
          result=request.name==='use_assistant_skill'&&Array.isArray(value?.content)?value:
            {content:[{type:'text',text:JSON.stringify(value)}],structuredContent:value};
        }catch(error){
          const code=safeError(error),reason=error instanceof TrelioApiError&&code==='TRELIO_RUNTIME_HOOK_REQUIRED'
            &&['missing','invalid','expired','replayed'].includes(error.payload?.reason)?error.payload.reason:null;
          // Preserve only genuine native admission provenance, not provider
          // prose/a lookalike auth flag. Expiry is never called disabled Hooks.
          // Project only a typed host refusal. Its fixed help survives the
          // owner-chat boundary without admitting arbitrary VISUAL_* codes or
          // forwarding a provider's message, output or account information.
          const value=browserProfileFailure(error)??localSkillAccountFailure(error)??{code,...(reason?{reason}:{})};
          result={isError:true,content:[{type:'text',text:JSON.stringify(value)}],structuredContent:value};
        }
      }else if(localConnection){
        // A normal task/inbound conversation cannot self-provision new accounts.
        // This settings action is taskless; the human supplies factors only in
        // the SAME protected local form, and native rows remain non-polling.
        try{
          if(await host.readActivePass())fail('ASSISTANT_LOCAL_SETUP_TASK_ACTIVE');
          const {runtimeHookSignal}=await import('./trelio-hook-private-session.mjs');
          const value=await prepareLocalConnection({identity:client.identity,client,host,store,...request.arguments,signal:runtimeHookSignal()});
          result={content:[{type:'text',text:JSON.stringify(value)}],structuredContent:value};
        }catch(error){const code=safeError(error);result={isError:true,content:[{type:'text',text:code}],structuredContent:{code}};}
      }else if(encryptionSetup){
        try{
          const value=await prepareEncryption({identity:client.identity,client,host,store,...encryptionArguments});
          result={content:[{type:'text',text:JSON.stringify(value)}],structuredContent:value};
        }catch(error){const code=safeError(error);result={isError:true,content:[{type:'text',text:code}],structuredContent:{code}};}
      }else if(sourceSetup){
        try{
          const {runtimeHookSignal}=await import('./trelio-hook-private-session.mjs');
          const perform=async()=>sourceVerification?await(request.name===ASSISTANT_MAX_VERIFY_TOOL.name?verifyMaxSource:verifySource)({identity:client.identity,client,host,store,...sourceArguments,signal:runtimeHookSignal()}):
            interactiveSourceSetup?await(request.name===ASSISTANT_MAX_SETUP_TOOL.name?configureMaxSource:request.name===ASSISTANT_TELEGRAM_SETUP_TOOL.name?configureTelegramSource:configureSource)
              ({identity:client.identity,client,host,store,...sourceArguments,signal:runtimeHookSignal()}):sourceArguments.sourceId===null?
            {sources:(await client.sourceAccounts(sourceArguments.companyId,runtimeHookSignal())).map(source=>({sourceId:source.id,
              skillId:source.skillId,projectId:source.projectId,state:source.state,revision:source.revision,
              provisionLocalAccount:source.provisionLocalAccount,
              ...assistantSourceSettings(client.identity,sourceArguments.companyId,source.id,source.skillId),
              ...(source.interactiveSetupAllowed===true?{interactiveSetupAllowed:true}:{}),executionVerified:false}))}:
            await prepareSource({identity:client.identity,client,host,store,...sourceArguments,signal:runtimeHookSignal()});
          let value=interactiveSourceSetup?await host.withSetupLock(perform):await perform();
          if(request.name===ASSISTANT_TELEGRAM_SETUP_TOOL.name&&value?.state==='session_authorized'
            &&value.sourceId===sourceArguments.sourceId)value={...value,
              ...assistantSourceSettings(client.identity,sourceArguments.companyId,value.sourceId,'telegram-mtproto')};
          result={content:[{type:'text',text:JSON.stringify(value)}],structuredContent:value};
        }catch(error){const code=safeError(error);result={isError:true,content:[{type:'text',text:code}],structuredContent:{code}};}
      }else result=await(request.operation==='list'?proxy.listTools():proxy.callTool(request.name,request.arguments));
      if(request.operation==='call'&&request.name==='get_assistant_status'&&!result?.isError){
        // Reuse the SAME authenticated runtime inventory, not the human MCP or
        // an owner browser. Slugs/UUIDs are structural locators only; no company
        // names/content or execution policy is copied into the setup chat.
        if(!result?.structuredContent||typeof result.structuredContent!=='object')fail('ASSISTANT_MCP_INVALID_RESPONSE');
        const {runtimeHookSignal}=await import('./trelio-hook-private-session.mjs');
        const companies=projectAssistantSetupCompanies(await client.companies(runtimeHookSignal()));
        const status={...result.structuredContent,companies};
        result={...result,structuredContent:status,content:[{type:'text',text:JSON.stringify(status)}]};
      }
      if(request.operation==='list')result=assistantWorkerToolCatalogue(result);
      const code=result?.isError?assistantHealthFailure(result.structuredContent):null;
      if(code)await client.reportHealth({expectedRevision:current.revision,clientRequestId:randomUUID(),code}).catch(()=>undefined);
      if(!result?.isError) {
        const boundary=assistantHealthyBoundary(current,request);
        // Confirm contact during long active passes too. A lost diagnostic
        // response cannot discard or replay the successful business result.
        await client.reportHealth({expectedRevision:current.revision,clientRequestId:randomUUID(),...boundary}).catch(()=>undefined);
      }
      return result;
    } catch(error) {
      const code=assistantHealthFailure(error);
      if(code)await client.reportHealth({expectedRevision:current.revision,clientRequestId:randomUUID(),code}).catch(()=>undefined);
      throw error; // Never repeat the original business invocation.
    }
  },{interactiveSourceSetup:interactiveSourceSetup||request.operation==='call'&&request.name==='connect_remote_agent_skill',
    ...(signedRequest?{signedRequest}:{})})
    .then(result=>result ?? (request.operation==='list'?[]:fail('ASSISTANT_HOST_NOT_CONFIGURED')));
};

/** Internal server plan, never an arbitrary command/directory selected by a
 * model. Parse it before private I/O; the child repeats live pass/Run admission
 * before accessing local files, including the nominally local status action. */
const assistantSkillGuidePart = parameters => {
  return assistantSkillGuideSelection(parameters?.arguments,parameters?.guidePart);
};
export const validateAssistantWorkspacePlan = async (raw,{expectedOrigin='https://trelio.ru'}={}) => {
  if(!raw || Object.getPrototypeOf(raw)!==Object.prototype || Object.keys(raw).some(key=>!['prepared','localAction','scope','encryptedInspection','encryptedLifecycle'].includes(key))
    || raw.prepared!==true || !raw.scope || !['assistantUserId,companyId,deviceId,passId,taskId',
      'assistantUserId,companyId,deviceId,passId,retiredReconcile,taskId',
      'assistantUserId,companyId,deviceId,passId,retiredReconcile,retiredScheduled,taskId'].includes(Object.keys(raw.scope).sort().join(','))
    || ['assistantUserId','companyId','deviceId','passId','taskId'].some(key=>typeof raw.scope[key]!=='string' || !new RegExp(UUID,'u').test(raw.scope[key])))fail('ASSISTANT_WORKSPACE_PLAN_INVALID');
  if(raw.scope.retiredReconcile!==undefined){
    const {validateAssistantRetiredReconcile,validateAssistantScheduledLink}=await import('./trelio-assistant-hook.mjs');
    validateAssistantRetiredReconcile(raw.scope.retiredReconcile);
    if(raw.scope.retiredScheduled!==undefined)validateAssistantScheduledLink(raw.scope.retiredScheduled,raw.scope.retiredReconcile);
  }
  const snapshot=JSON.parse(JSON.stringify(raw));
  const action=snapshot.localAction;
  if(Object.hasOwn(snapshot,'encryptedLifecycle')){
    if(!['open','status','heartbeat','checkpoint','finish','pause'].includes(action?.operation)
      || snapshot.encryptedLifecycle?.workspaceId!==(action.operation==='open'?action.parameters?.workspaceId:action.runIdentity?.workspaceId))
      fail('ASSISTANT_WORKSPACE_PLAN_INVALID');
    await validateAssistantEncryptedInspection({descriptor:snapshot.encryptedLifecycle,
      identity:{origin:expectedOrigin},pass:snapshot.scope});
  }
  if(Object.hasOwn(snapshot,'encryptedInspection')){
    if(action?.operation!=='inspect' || snapshot.encryptedInspection?.workspaceId!==action.parameters?.workspaceId)
      fail('ASSISTANT_WORKSPACE_PLAN_INVALID');
    await validateAssistantEncryptedInspection({descriptor:snapshot.encryptedInspection,
      identity:{origin:expectedOrigin},pass:snapshot.scope});
  }
  if(!action || !['inspect','open','status','heartbeat','checkpoint','finish','pause','skill_run','secret_browser_fill','secret_generate','secret_company_create','secret_input','secret_skill_run'].includes(action.operation)
    || Object.keys(action).some(key=>!['schemaVersion','operation','parameters','runIdentity'].includes(key))
    || action.parameters?.taskOutcome!==undefined && action.parameters.taskOutcome!=='no_status_change'
    || action.operation==='finish' && action.parameters?.taskOutcome!=='no_status_change'
    || Object.hasOwn(action.parameters??{},'nativeInput') || Object.hasOwn(action.parameters??{},'directory'))fail('ASSISTANT_WORKSPACE_PLAN_INVALID');
  let managedBrowserFill=false;
  if(action.operation==='secret_browser_fill'){
    const keys=Object.keys(action.parameters??{}).sort().join(',');
    managedBrowserFill=keys==='grantId,observation,observedFrameSha256';
    if(!managedBrowserFill&&keys!=='grantId,targetUrl')fail('ASSISTANT_WORKSPACE_PLAN_INVALID');
    if(managedBrowserFill){
      if(!/^[0-9a-f]{64}$/u.test(action.parameters.observedFrameSha256??'')
        ||Object.keys(action.runIdentity??{}).sort().join(',')!=='runId,workspaceId')fail('ASSISTANT_WORKSPACE_PLAN_INVALID');
      const {normalizeAssistantManagedVisualObservation}=await import('./trelio-visual-session.mjs');
      normalizeAssistantManagedVisualObservation(action.parameters.observation);
    }
  }
  if(action.operation==='secret_skill_run' && (!action.parameters
    || Object.keys(action.parameters).sort().join(',')!=='companySlug,environmentVariable,fieldKey,grantId,skill'
    || typeof action.parameters.companySlug!=='string' || !/^[a-z0-9][a-z0-9_-]{0,159}$/u.test(action.parameters.companySlug)
    || !new RegExp(UUID,'u').test(action.parameters.grantId??'')
    || !/^[a-z][a-z0-9_]{0,63}$/u.test(action.parameters.fieldKey??'')
    || !/^TRELIO_[A-Z0-9_]{1,100}$/u.test(action.parameters.environmentVariable??'')
    || action.parameters.skill?.companyId!==snapshot.scope.companyId
    || !new RegExp(UUID,'u').test(action.parameters.skill?.runtimeSessionId??'')))fail('ASSISTANT_WORKSPACE_PLAN_INVALID');
  if(action.operation==='secret_company_create'||action.operation==='secret_input'){
    const p=action.parameters;
    if(!p||Object.keys(p).sort().join(',')!=='clientRequestId,expectedTaskUpdatedAt,holder,ownerDecisionId,plan,runId'
      ||!(action.operation==='secret_input'?p.holder==='assistant'&&assistantNeutralPrivateInput(p.plan):p.holder==='company'&&assistantNeutralCompanySecret(p.plan))||p.plan.runId!==p.runId
      ||['clientRequestId','ownerDecisionId'].some(key=>!new RegExp(UUID,'u').test(p[key]??''))
      ||typeof p.expectedTaskUpdatedAt!=='string'||!Number.isFinite(Date.parse(p.expectedTaskUpdatedAt))
      ||!action.runIdentity||Object.keys(action.runIdentity).sort().join(',')!=='runId,workspaceId'
      ||action.runIdentity.runId!==p.runId||Object.values(action.runIdentity).some(value=>!new RegExp(UUID,'u').test(value??'')))fail('ASSISTANT_WORKSPACE_PLAN_INVALID');
    return {...snapshot,runIdentity:action.runIdentity,invocation:null};
  }
  if(action.operation==='secret_generate'){
    if(!action.parameters || Object.keys(action.parameters).filter(key=>key!=='neutralPlan').sort().join(',')!=='clientRequestId,expectedTaskUpdatedAt,ownerDecisionId,runId'
      || ['clientRequestId','ownerDecisionId','runId'].some(key=>!new RegExp(UUID,'u').test(action.parameters[key]??''))
      || !action.runIdentity || Object.keys(action.runIdentity).sort().join(',')!=='runId,workspaceId'
      || Object.values(action.runIdentity).some(value=>!new RegExp(UUID,'u').test(value??''))
      || action.parameters.runId!==action.runIdentity.runId || typeof action.parameters.expectedTaskUpdatedAt!=='string'
      || !Number.isFinite(Date.parse(action.parameters.expectedTaskUpdatedAt))
      ||action.parameters.neutralPlan!==undefined&&(!assistantNeutralPrivateMetadata({metadataMode:'neutral',runId:action.parameters.runId,...action.parameters.neutralPlan})
        ||Object.keys(action.parameters.neutralPlan).sort().join(',')!=='cardType,generatedFields'))fail('ASSISTANT_WORKSPACE_PLAN_INVALID');
    return {...snapshot,runIdentity:action.runIdentity,invocation:null};
  }
  const {buildTrelioWorkspaceActionInvocation}=await import('./trelio-local-context.mjs');
  // The verified worker profile carries the observation privately. CLI argv
  // selects the existing grant action only; it never carries frame/hash data.
  const invocation=managedBrowserFill
    ?buildTrelioWorkspaceActionInvocation({...action,parameters:{grantId:action.parameters.grantId}},{managedBrowserFill:true})
    :buildTrelioWorkspaceActionInvocation(assistantSkillActionWithoutGuidePart(action));
  if(action.operation==='skill_run'){
    if(action.runIdentity!==undefined || action.parameters.companyId!==snapshot.scope.companyId
      || !new RegExp(UUID,'u').test(action.parameters.runtimeSessionId??'')
      || Buffer.byteLength(JSON.stringify(snapshot))>131072)fail('ASSISTANT_WORKSPACE_PLAN_INVALID');
    return {...snapshot,invocation};
  }
  const runIdentity=action.operation==='inspect'?{workspaceId:action.parameters.workspaceId}
    :action.operation==='open'?{workspaceId:action.parameters.workspaceId,runId:action.parameters.runId}:action.runIdentity;
  if(action.operation==='inspect' && action.runIdentity!==undefined)fail('ASSISTANT_WORKSPACE_PLAN_INVALID');
  if(!runIdentity || Object.values(runIdentity).some(value=>!new RegExp(UUID,'u').test(value??''))
    || action.operation==='open' && !new RegExp(UUID,'u').test(action.parameters.runtimeSessionId??''))fail('ASSISTANT_WORKSPACE_PLAN_INVALID');
  if(Buffer.byteLength(JSON.stringify(snapshot))>131072)fail('ASSISTANT_WORKSPACE_PLAN_INVALID');
  return {...snapshot,runIdentity,invocation};
};

/** A narrowly proven pre-dispatch INPUT refusal, not a replay decision.
 * The generic live continuation schema has an optional Run identity, while
 * metadata-only secret_list forbids it. Preserve that refusal but derive its
 * corrected read mechanically from the SAME structural validator. Never infer
 * this recovery from an error code or a provider response: an ACL/crypto/network
 * failure must not become a claim that setup is unnecessary or a retry grant.
 * No Run/proof/credential is reflected; the new read needs fresh native admission. */
export const assistantSecretListInputCorrection=(name,args)=>{
  if(name!=='continue_assistant_workspace_action'||!args||args.operation!=='secret_list')return null;
  const {taskPass:_pass,runtimeSessionProof:_proof,runIdentity,...business}=args;
  if(!runIdentity||typeof runIdentity!=='object'||Array.isArray(runIdentity)
    ||Object.keys(runIdentity).sort().join(',')!=='runId,workspaceId'
    ||Object.values(runIdentity).some(value=>typeof value!=='string'||!new RegExp(UUID,'u').test(value))
    ||!assistantSecretListMetadataArguments(business))return null;
  return {isError:true,content:[{type:'text',text:'ASSISTANT_MCP_INPUT_INVALID: secret_list is a metadata-only read and forbids runIdentity. No secret read was dispatched. Use recovery.nextCall with fresh host admission; it preserves the exact source task and paging. Correcting these arguments needs no owner action, login or new Run. Native access checks still apply.'}],
    structuredContent:{code:'ASSISTANT_MCP_INPUT_INVALID',inputIssue:'run_identity_not_allowed',
      recovery:{readOnly:true,nextCall:{tool:name,arguments:structuredClone(business)}}}};
};

/** Protect the SAME typed continuation BEFORE a remote MCP call can receive
 * summary, evidence, paths or questions. Keep the managed key/profile alive
 * only for this one bounded exchange; no plaintext or key-bearing closure
 * survives its action. A native refusal/lost result is never replayed.
 */
export const withAssistantEncryptedWorkspaceArguments = async ({name,args,signal},send,
  {withProfile=withProductionAssistantWorkspace,loadCommon=()=>import('./trelio-workspace.mjs'),
    withManagedContent=withProductionAssistantManagedContent,companyContextRead=false}={})=>{
  const inputCorrection=assistantSecretListInputCorrection(name,args);
  if(inputCorrection)return inputCorrection;
  if(name==='continue_assistant_workspace_action'&&args?.operation==='secret_browser_prepare'){
    try{await normalizeAssistantPrivateBrowserArguments(args);}
    catch(error){
      if(!isAssistantBrowserPlanInputError(error))throw error;
      // Only locally rejected syntax reaches this branch. The suggested call
      // reads static schema, never retries preparation or infers Secret access.
      // Do not reflect caller URLs, IDs, holder, proof or malformed values.
      return {isError:true,content:[{type:'text',text:'ASSISTANT_MCP_INPUT_INVALID: browser preparation arguments are invalid. No Secret read or grant preparation was dispatched. Read recovery.nextCall for the exact schema, inspect the current form and submit a corrected plan. Argument correction needs no owner action, new login or new Run; native access checks still apply.'}],
        structuredContent:{code:'ASSISTANT_MCP_INPUT_INVALID',inputIssue:'browser_preparation_arguments',
          recovery:{readOnly:true,nextCall:{tool:'get_assistant_operation_contract',arguments:{operation:'secret_browser_prepare'}}}}};
    }
  }
  // Validate an explicit paging request here, but leave ordinary malformed
  // input to the existing schema/encrypted-content boundary. Automatic guide
  // recognition runs only on the admitted plan; it must not replace that
  // boundary's refusal before a protected argv vector exists.
  if(name==='continue_assistant_workspace_action'&&args.operation==='skill_run'&&args.parameters?.guidePart!==undefined)
    assistantSkillGuidePart(args.parameters);
  // Constant native schema metadata contains no company content or grant.
  // Do not require company keys or consume a task proof merely to inspect it.
  if(name==='get_assistant_operation_contract'){
    const {taskPass:_pass,intakePass:_intake,runtimeSessionProof:_proof,...metadata}=args;
    if(Object.keys(metadata).some(key=>!['operation','includeCoverage'].includes(key))
      ||metadata.operation!==undefined&&(typeof metadata.operation!=='string'||!/^[a-z][a-z0-9_]{0,99}$/u.test(metadata.operation))
      ||metadata.includeCoverage!==undefined&&metadata.includeCoverage!==true)fail('ASSISTANT_MCP_INPUT_INVALID');
    const result=await send(metadata);
    if(metadata.operation!=='secret_browser_prepare'||result?.isError)return result;
    const key='trelio/assistant-observed-browser-preparation';
    const schema=result?._meta?.[key], contract=result?.structuredContent;
    if(schema===undefined)return result;
    // Only the native server's on-demand contract can advertise the optional
    // route. Older hosts see only the original model-facing schema; an older
    // backend continues to serve the existing exact-URL route.
    if(!schema||typeof schema!=='object'||Array.isArray(schema)
      ||contract?.schemaVersion!==1||contract.operation!==metadata.operation
      ||contract.executionTool!=='continue_assistant_workspace_action')fail('ASSISTANT_MCP_INVALID_RESPONSE');
    const {[key]:_observed,...remainingMetadata}=result._meta;
    return {...result,_meta:remainingMetadata,structuredContent:{...contract,inputSchema:schema,
      description:'Read the current form. For a managed browser use browserObservation sessionId, frameId and siteOrigin. Supply targetOrigin only when the observedOrigin matches the independently intended HTTPS login destination. The host derives the exact URL binding. Other browser transports use exact targetUrl. Copy the returned fill action unchanged. A fresh grant never authorizes replay of an uncertain fill.'}};
  }
  if (['connect_remote_agent_skill','doctor_remote_agent_skill','call_remote_agent_skill_tool'].includes(name)) {
    // Live native schema was checked before this local composition. All three
    // operations reuse the SAME resolver/credential UI/vault/doctor/HTTP engine.
    // Only its last write boundary may spend the exact native owner decision.
    const selected=structuredClone(args);
    return withProfile(async({identity})=>{
      const common=await loadCommon(),profile=common.currentWorkspaceExecutionProfile();
      await profile.assertRemoteMcpCurrent(signal);
      const {executeRemoteMcpTool}=await import('./trelio-remote-mcp.mjs');
      const result=await executeRemoteMcpTool(identity.origin,name,selected,{signal});
      await profile.assertRemoteMcpCurrent(signal);
      return result;
    },{signal,remoteMcp:{input:selected,consumed:false,
      authorize:()=>withManagedContent({name:'call_remote_agent_skill_tool',args:selected,signal},send)}});
  }
  if(supportsAssistantManagedContent(name,args))return withManagedContent({name,args,signal},send);
  if(name==='complete_assistant_pass')return withAssistantEncryptedMaterial({args,signal},send,{withProfile,loadCommon});
  if(name!=='continue_assistant_workspace_action' || !['checkpoint','finish','pause'].includes(args.operation))
    return withAssistantCompanyContentArguments({name,args,signal},send,{withProfile,companyContextRead});
  if(!args.parameters || Object.hasOwn(args.parameters,'encryptedArguments'))fail('ASSISTANT_WORKSPACE_PLAN_INVALID');
  return withProfile(async({identity,host,prepareWorkspaceRun})=>{
    const common=await loadCommon();
    const {validateAssistantActivePass}=await import('./trelio-assistant-hook.mjs');
    const pass=validateAssistantActivePass(await host.readActivePass(),identity);
    const scope={assistantUserId:identity.assistantId,deviceId:identity.deviceId,
      companyId:pass.companyId,taskId:pass.taskId,passId:pass.passId};
    // The native plan echoes the complete authority of the current pass. A
    // reconciliation receipt and its optional calendar slot belong to that
    // authority. The encrypted payload keeps its existing device/Run binding.
    const planScope={...scope,
      ...(pass.retiredReconcile?{retiredReconcile:pass.retiredReconcile}:{}),
      ...(pass.retiredScheduled?{retiredScheduled:pass.retiredScheduled}:{})};
    const plan=await validateAssistantWorkspacePlan({prepared:true,scope:planScope,localAction:{
      schemaVersion:args.schemaVersion,operation:args.operation,parameters:args.parameters,runIdentity:args.runIdentity}});
    const encryption=await prepareWorkspaceRun();
    if(!encryption)return send(args);
    const response=await common.request(encryption.requestOrigin??identity.origin,
      await common.requireToken(identity.origin),
      `/api/agent-workspaces/workspaces/${plan.runIdentity.workspaceId}/runs/${plan.runIdentity.runId}`,{signal});
    const current=await common.currentWorkspaceExecutionProfile().readWorkspaceJsonResponse(response);
    if(current.run?.id!==plan.runIdentity.runId || !Number.isSafeInteger(current.run.fencingToken)
      || !['running','waiting_for_human'].includes(current.run.status))fail('ASSISTANT_WORKSPACE_BINDING_CHANGED');
    const transport=await import('./trelio-assistant-transport.mjs');
    const binding={...scope,...plan.runIdentity,fencingToken:current.run.fencingToken,operation:args.operation};
    const sealed=await transport.sealAssistantWorkspaceArguments({binding,parameters:args.parameters,companyEncryption:encryption});
    const result=await send({...args,parameters:{encryptedArguments:sealed}});
    if(result?.isError)return result;
    // The native strict schema rebuilds its objects in schema order. The SAME
    // ciphertext/signature/AAD may therefore have a different property order
    // on echo. Compare exact JSON values with the existing crypto canonicalizer,
    // not insertion order. Arrays, extra fields, types and every ciphertext
    // byte remain significant; an invalid/absent echo still refuses closed.
    const {canonicalJson}=await import('./trelio-company-encryption.mjs');
    let exactEcho=false;
    try{
      exactEcho=canonicalJson(result?.structuredContent?.scope)===canonicalJson(plan.scope)
        && canonicalJson(result?.structuredContent?.localAction?.parameters)===canonicalJson({encryptedArguments:sealed});
    }catch{}
    if(!result?.structuredContent?.encryptedLifecycle || !exactEcho)fail('ASSISTANT_WORKSPACE_PLAN_INVALID');
    const opened=await transport.openAssistantWorkspaceArguments({binding,sealed,companyEncryption:encryption});
    return {...result,structuredContent:{...result.structuredContent,localAction:{
      ...result.structuredContent.localAction,parameters:opened}}};
  },{signal,workspaceRun:args.runIdentity});
};

/** All task prose crosses ONE common pre-send boundary, including operations
 * whose encrypted adapter is not available yet. A server-side refusal is too
 * late: its HTTP request would already contain company text. Names below
 * select structural reads/lifecycle only; native schemas, ACL, CAS and observed
 * proofs remain authoritative and are neither copied nor synthesized here.
 * New mutation names therefore fail closed without another hand-maintained
 * list of content fields. Guidance queries are text even though they are reads.
 */
export const withAssistantCompanyContentArguments = async ({name,args,signal},send,
  {withProfile=withProductionAssistantWorkspace,companyContextRead=false}={})=>{
  const browserOperation=name==='continue_assistant_workspace_action'
    && ['secret_browser_prepare','secret_browser_fill'].includes(args?.operation);
  const observedBrowserCall=browserOperation && (args.operation==='secret_browser_prepare'
    ? Array.isArray(args.parameters?.steps)&&args.parameters.steps.some(step=>step&&Object.hasOwn(step,'observation'))
    : args.parameters&&Object.hasOwn(args.parameters,'observation'));
  if(!ASSISTANT_MCP_TOOLS.includes(name))fail('ASSISTANT_CAPABILITY_UNAVAILABLE');
  if(name==='review_outgoing_message'){
    // A review prompt needs no company content or attestation on the wire.
    // Validate the remaining input before HTTP, even if the server schema
    // changes or this path is called directly without catalog validation.
    const {taskPass:_pass,intakePass:_intake,runtimeSessionProof:_proof,...metadata}=args;
    if(Object.keys(metadata).length)fail('ASSISTANT_MCP_INPUT_INVALID');
    return send({});
  }
  if(name==='get_assistant_status'||name==='get_trelio_tool_contract'){
    // These metadata reads use genuine device auth but no business proof.
    // An observed task hook may have added its managed fields; do not forward
    // ignored content/authority to a schema that deliberately accepts none.
    const {taskPass:_pass,intakePass:_intake,runtimeSessionProof:_proof,...metadata}=args;
    // Contract lookup is metadata only when its locator is one of the native
    // names in this presentation. Reject arbitrary prose BEFORE HTTP even
    // though the backend's exact contract registry would also refuse it.
    if(name==='get_trelio_tool_contract'){
      // The company session exposes the fixed Workspace command schema, not
      // the file executor. Keep the exception here so it cannot enter the
      // general company-read tool set or bypass own-Run admission.
      const workspaceContract=companyContextRead&&metadata.name==='use_assistant_workspace_files';
      const companyReadContract=(companyContextRead||args.intakePass)
        &&ASSISTANT_COMPANY_CONTEXT_READ_TOOLS.includes(metadata.name);
      if((metadata.name!=='use_assistant_browser'&&!workspaceContract&&!companyReadContract)
        ||Object.keys(metadata).some(key=>key!=='name'))
        throw new AssistantTransportError('ASSISTANT_MCP_INPUT_INVALID');
    }
    return send(metadata);
  }
  if(name==='download_knowledge_base_attachment'){
    if(!companyContextRead||Object.keys(args).some(key=>!['pageId','attachmentId','taskPass','runtimeSessionProof'].includes(key))
      ||!new RegExp(UUID,'u').test(args.pageId??'')||!new RegExp(UUID,'u').test(args.attachmentId??''))throw new AssistantTransportError('ASSISTANT_MCP_INPUT_INVALID');
    return send(args);
  }
  if(name==='download_registry_document'){
    if(!companyContextRead)throw new AssistantTransportError('ASSISTANT_CAPABILITY_UNAVAILABLE');
    const {taskPass:_pass,runtimeSessionProof:_proof,...selection}=args;
    try{assistantRegistryDocumentReadSelection(selection);}catch{throw new AssistantTransportError('ASSISTANT_MCP_INPUT_INVALID');}
    return send(args);
  }
  if(name==='download_attachment'){
    if(!new RegExp(UUID,'u').test(args.attachmentId??'')
      ||Object.keys(args).some(key=>!['attachmentId','taskPass','runtimeSessionProof'].includes(key)))
      throw new AssistantTransportError('ASSISTANT_MCP_INPUT_INVALID');
    return send(args);
  }
  if(companyContextRead&&ASSISTANT_COMPANY_CONTEXT_READ_TOOLS.includes(name)){
    if(Object.hasOwn(args,'localContextRead'))throw new AssistantTransportError('ASSISTANT_MCP_INPUT_INVALID');
    return withProfile(async({readCompanyContentMode})=>{
      if(typeof readCompanyContentMode!=='function')throw new AssistantTransportError('ASSISTANT_WORKSPACE_PROFILE_DENIED');
      const mode=await readCompanyContentMode(signal);
      signal?.throwIfAborted();
      if(mode==='plain')return send(args);
      if(mode!=='encrypted')throw new AssistantTransportError('ASSISTANT_ENCRYPTED_CONTENT_REQUIRED');
      // The original full native input was checked against fresh discovery.
      // Search text, filters, paths and URLs remain in this invocation's RAM;
      // a closed structural request obtains native routing BEFORE source I/O.
      return send({localContextRead:true,...(args.intakePass?{intakePass:args.intakePass}:{taskPass:args.taskPass}),runtimeSessionProof:args.runtimeSessionProof});
    },{signal});
  }

  if(name==='continue_assistant_workspace_action'&&['inspect','open','status','heartbeat'].includes(args.operation)){
    // The native catalogue keeps generic parameters for returned plans. Reuse
    // its SAME local pure parser before structural forwarding, not only after
    // the server reply. Human-only open paths/session overrides are not part
    // of the dedicated native ABI and could otherwise carry arbitrary prose.
    if(Object.keys(args).some(key=>!['schemaVersion','operation','parameters','runIdentity','taskPass','runtimeSessionProof'].includes(key))
      ||args.operation==='open'&&args.parameters&&['directory','runtimeSessionId'].some(key=>Object.hasOwn(args.parameters,key)))
      throw new AssistantTransportError('ASSISTANT_WORKSPACE_PLAN_INVALID');
    const {buildTrelioWorkspaceActionInvocation}=await import('./trelio-local-context.mjs');
    const structural=Object.fromEntries(Object.entries(args).filter(([key])=>!['taskPass','runtimeSessionProof'].includes(key)));
    try{buildTrelioWorkspaceActionInvocation(structural);}catch{throw new AssistantTransportError('ASSISTANT_WORKSPACE_PLAN_INVALID');}
  }
  const privateEnvelope=()=>{
    const object=value=>value&&typeof value==='object'&&!Array.isArray(value),uuid=value=>new RegExp(UUID,'u').test(value??'');
    if(args.schemaVersion!==1||Object.keys(args).some(key=>!['schemaVersion','operation','parameters','runIdentity','taskPass','runtimeSessionProof'].includes(key)))
      throw new AssistantTransportError('ASSISTANT_ENCRYPTED_CONTENT_REQUIRED');
    // These are host transport coordinates, not arbitrary textual containers.
    // Native proof verification is still the authority; this projection only
    // prevents ignored prose from crossing HTTP before that verification.
    if(args.taskPass!==undefined&&(!object(args.taskPass)||Object.keys(args.taskPass).sort().join(',')!=='companyId,passId,taskId'
      ||Object.values(args.taskPass).some(value=>!uuid(value))))throw new AssistantTransportError('ASSISTANT_ENCRYPTED_CONTENT_REQUIRED');
    const p=args.runtimeSessionProof;
    if(p!==undefined&&(!object(p)||Object.keys(p).sort().join(',')!=='issuedAt,nonce,runtimeSessionId,schemaVersion,signature'
      ||p.schemaVersion!==1||!uuid(p.runtimeSessionId)||!uuid(p.nonce)||typeof p.issuedAt!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/u.test(p.issuedAt)||!Number.isFinite(Date.parse(p.issuedAt))
      ||typeof p.signature!=='string'||!/^[A-Za-z0-9_-]{86}$/u.test(p.signature)))throw new AssistantTransportError('ASSISTANT_ENCRYPTED_CONTENT_REQUIRED');
  };
  if(name==='continue_assistant_workspace_action'&&args.operation==='secret_list'){
    privateEnvelope();
    const {taskPass:_pass,runtimeSessionProof:_proof,...business}=args;
    if(!assistantSecretListMetadataArguments(business))throw new AssistantTransportError('ASSISTANT_ENCRYPTED_CONTENT_REQUIRED');
    return send(args);
  }
  if(name==='continue_assistant_workspace_action'&&args.operation==='skill_account_setup'){
    privateEnvelope();if(args.runIdentity!==undefined)throw new AssistantTransportError('ASSISTANT_SKILL_SETUP_REQUIRED');
    normalizeAssistantSkillAccountSetupParameters(args.parameters);
    return withProfile(async({readCompanyContentMode,prepareSkillAccountSetupArguments})=>{
      if(typeof readCompanyContentMode!=='function'||typeof prepareSkillAccountSetupArguments!=='function')throw new AssistantTransportError('ASSISTANT_WORKSPACE_PROFILE_DENIED');
      const parameters=await prepareSkillAccountSetupArguments(args.parameters,signal);
      signal?.throwIfAborted();const result=await send({...args,parameters});
      if(result?.isError)return result;
      const admitted=result?.structuredContent;
      if(!admitted||admitted.state!=='admitted'||admitted.replayAllowed!==false||typeof admitted.reconcileOnly!=='boolean')throw new AssistantTransportError('ASSISTANT_MCP_INVALID_RESPONSE');
      if(admitted.reconcileOnly)return result;
      const plan=normalizeAssistantSkillAccountSetupPlan(admitted.accountSetup);
      if(plan.requestId!==args.parameters.clientRequestId||['skillId','projectId','releaseId','accountId','commandId'].some(key=>plan[key]!==args.parameters[key]))
        throw new AssistantTransportError('ASSISTANT_SKILL_SETUP_REQUIRED');
      const finished=await withProfile(async({identity})=>{
        const common=await import('./trelio-workspace.mjs');return common.runAssistantSkillAccountSetup({origin:identity.origin});
      },{signal,skillAccountSetup:plan});
      return {content:[{type:'text',text:'Protected existing-account handoff finished; a separate fresh provider probe is required.'}],
        structuredContent:{...admitted,accountSetup:undefined,...finished}};
    },{signal});
  }
  if(name==='continue_assistant_workspace_action'&&args.operation==='skill_consent'){
    privateEnvelope();
    if(args.runIdentity!==undefined)throw new AssistantTransportError('ASSISTANT_WORKSPACE_PLAN_INVALID');
    normalizeAssistantSkillConsentParameters(args.parameters);
    return withProfile(async({readCompanyContentMode,prepareSkillConsentArguments})=>{
      if(typeof readCompanyContentMode!=='function')throw new AssistantTransportError('ASSISTANT_WORKSPACE_PROFILE_DENIED');
      const parameters=await readCompanyContentMode(signal)==='plain'?args.parameters
        :await prepareSkillConsentArguments(args.parameters,signal);
      signal?.throwIfAborted();return send({...args,parameters});
    },{signal});
  }
  if(name==='search_agent_guidance')return withProfile(async({readCompanyContentMode})=>{
    if(typeof readCompanyContentMode!=='function')throw new AssistantTransportError('ASSISTANT_WORKSPACE_PROFILE_DENIED');
    if(await readCompanyContentMode(signal)==='plain')return send(args);
    if(Object.keys(args).some(key=>!['companySlug','projectSlug','query','hints','limit','taskPass','runtimeSessionProof'].includes(key))
      ||typeof args.query!=='string')throw new AssistantTransportError('ASSISTANT_ENCRYPTED_CONTENT_REQUIRED');
    // Only this platform literal crosses encrypted MCP. Original query/hints
    // stay in the current invocation and are restored AFTER the native scoped
    // read descriptor is verified, before shared local matching. No payload,
    // disk query cache, human mirror or plaintext HTTP fallback is created.
    const {hints:_hints,...wire}=args;
    signal?.throwIfAborted();return send({...wire,query:'[local guidance]'});
  },{signal});
  if(isAssistantStructuralResultRetraction(name,args)
    ||ASSISTANT_MCP_READ_TOOLS.includes(name) && name!=='search_agent_guidance'
    || name==='prepare_assistant_workspace_run'
    || name==='continue_assistant_workspace_action'
      && ['inspect','open','status','heartbeat'].includes(args.operation))return send(args);
  return withProfile(async({readCompanyContentMode,preparePrivateSkillArguments,preparePrivateBrowserArguments,preparePrivateCardArguments})=>{
    if(typeof readCompanyContentMode!=='function')throw new AssistantTransportError('ASSISTANT_WORKSPACE_PROFILE_DENIED');
    const encrypted=await readCompanyContentMode(signal)!=='plain';
    if(browserOperation&&(encrypted||observedBrowserCall)){
      privateEnvelope();
      if(typeof preparePrivateBrowserArguments!=='function')throw new AssistantTransportError('ASSISTANT_WORKSPACE_PROFILE_DENIED');
      let local;
      try{local=await preparePrivateBrowserArguments(args,signal,{encrypted});}
      catch(error){
        if(!observedBrowserCall||!(error instanceof SecretBrowserFillError)||!isSecretBrowserFillReason(error.reasonCode))throw error;
        // The browser read ended before native grant preparation or fill
        // dispatch. This proves only this attempt and supplies no replay grant.
        return {isError:true,content:[{type:'text',text:'The observed managed form is no longer available for this plan. Inspect the current form and the original attempt outcome before continuing.'}],
          structuredContent:{code:secretBrowserPreflightFailure,stage:'preflight',reasonCode:error.reasonCode,
            secretRequested:false,grantConsumedByAttempt:false}};
      }
      signal?.throwIfAborted();const result=await send({...args,parameters:local.parameters});
      if(result?.isError)return result;
      const preparing=args.operation==='secret_browser_prepare';
      const value=structuredClone(result.structuredContent);
      const action=preparing?value?.bridge?.action?.arguments:value?.localAction;
      const target=action?.parameters;
      const expectedTarget=local.observation?'grantId,observedFrameSha256,targetOrigin,targetUrlSha256':'grantId,targetOrigin,targetUrlSha256';
      if(!action||action.schemaVersion!==1||action.operation!=='secret_browser_fill'||!target
        ||Object.keys(target).sort().join(',')!==expectedTarget
        ||target.targetOrigin!==local.target.targetOrigin||target.targetUrlSha256!==local.target.targetUrlSha256
        ||target.observedFrameSha256!==local.target.observedFrameSha256
        ||preparing&&(target.grantId!==value.grant?.id||value.grant.secretId!==args.parameters.secretId
          ||action.runIdentity?.runId!==args.parameters.runId||action.runIdentity?.workspaceId!==value.grant.workspaceId)
        ||!preparing&&(target.grantId!==args.parameters.grantId
          ||action.runIdentity?.runId!==args.runIdentity.runId||action.runIdentity.workspaceId!==args.runIdentity.workspaceId))
        throw new AssistantTransportError('ASSISTANT_WORKSPACE_PLAN_INVALID');
      if(local.observation){
        // Only the actual local worker receives the host-derived digest. The
        // model gets the original value-free observation that it must copy.
        action.parameters={grantId:target.grantId,observation:local.observation,
          ...(preparing?{}:{observedFrameSha256:target.observedFrameSha256})};
        if(preparing){
          const {browserSteps:_privateSteps,...publicGrant}=value.grant;
          value.grant=publicGrant;
        }
      }else action.parameters={grantId:target.grantId,targetUrl:local.targetUrl};
      return {...result,content:[{type:'text',text:JSON.stringify(value)}],structuredContent:value};
    }
    if(encrypted){
      if(name==='continue_assistant_workspace_action'&&['secret_skill_prepare','secret_create','secret_generate','secret_company_create','secret_input'].includes(args.operation)){
        privateEnvelope();
        if(['secret_skill_prepare','secret_create'].includes(args.operation)&&args.runIdentity!==undefined)
          throw new AssistantTransportError('ASSISTANT_ENCRYPTED_CONTENT_REQUIRED');
      }
      if(name==='continue_assistant_workspace_action'&&['secret_create','secret_generate','secret_company_create','secret_input'].includes(args.operation)){
        if(typeof preparePrivateCardArguments!=='function')throw new AssistantTransportError('ASSISTANT_WORKSPACE_PROFILE_DENIED');
        const parameters=await preparePrivateCardArguments(args,signal);signal?.throwIfAborted();
        return send({...args,parameters});
      }
      if(name==='continue_assistant_workspace_action'&&args.operation==='secret_skill_prepare'){
        if(typeof preparePrivateSkillArguments!=='function')throw new AssistantTransportError('ASSISTANT_WORKSPACE_PROFILE_DENIED');
        const parameters=await preparePrivateSkillArguments(args.parameters,signal);
        signal?.throwIfAborted();return send({...args,parameters});
      }
      // This narrow adapter carries only original native message selectors and
      // account/HMAC refs. Reuse the SAME source observer parser, not a second
      // provider grammar. Arbitrary search/send prose still needs a separate
      // sealed argument adapter and must never be sent to obtain a refusal.
      const read=name==='continue_assistant_workspace_action'&&args.operation==='skill_run'
        ?parseAssistantSourceReadReference({skillId:args.parameters?.skillId,arguments:args.parameters?.arguments}):null;
      if(!read?.accountId)throw new AssistantTransportError('ASSISTANT_ENCRYPTED_CONTENT_REQUIRED');
    }
    signal?.throwIfAborted();
    // Exactly one exchange. No retry after refusal/transport failure and no
    // native human flag, temporary plain copy, key lookup or mode cache.
    return send(args);
  },{signal});
};

/** Completing an encrypted pass uses the SAME accepted inspector/Git and the
 * existing observed runtime signer. No cleartext/digest is sent to native MCP
 * or kept in another journal. The native server still owns accepted material,
 * noChange/retraction and final grant/head/envelope/CAS validation. */
export const withAssistantEncryptedMaterial = async ({args,signal},send,
  {withProfile=withProductionAssistantWorkspace,loadCommon=()=>import('./trelio-workspace.mjs')}={})=>{
  if(Object.hasOwn(args,'replyCommentId')) {
    // A discussion pass completes from its own exact published-comment receipt,
    // never from a fabricated Workspace/WORK.md. No company key/material read
    // is needed, including in encrypted firms. The ordinary observed proof and
    // native handler still reject task-mode passes, stale/foreign comments and
    // missing native mutation receipts. Mixed evidence fails before private I/O.
    if(!new RegExp(UUID,'u').test(args.replyCommentId??'') || args.goalState!=='completed' || args.noChange!==false
      || ['workspaceId','workspaceHead','acceptedRunId','encryptedMaterialWitness','sourceProcessingProof','dailyLocalTime'].some(key=>Object.hasOwn(args,key))
      || args.processedSourceReferences!==undefined && (!Array.isArray(args.processedSourceReferences)||args.processedSourceReferences.length))
      fail('ASSISTANT_WORKSPACE_PLAN_INVALID');
    return send(args);
  }
  if(Object.hasOwn(args,'encryptedMaterialWitness') || !new RegExp(UUID,'u').test(args.workspaceId??'')
    || !/^[0-9a-f]{40,64}$/u.test(args.workspaceHead??'') || typeof args.noChange!=='boolean')fail('ASSISTANT_WORKSPACE_PLAN_INVALID');
  if(args.noChange&&Object.hasOwn(args,'acceptedRunId')){
    // The native receipt already identifies the earlier accepted Run. A Run
    // ID in the new request explicitly accompanies newly accepted material.
    // Explain the incompatible fields before loading any protected evidence.
    return {isError:true,content:[{type:'text',text:'For noChange=true, omit acceptedRunId. Use the verified Workspace and accepted head and keep the previous goal state, cadence, time zone and any fixed daily time. If this pass saved a new result, verify its acceptance and report it with noChange=false and that acceptedRunId.'}],
      structuredContent:{code:'ASSISTANT_MCP_INPUT_INVALID',recovery:{beforeDispatch:true,omitFields:['acceptedRunId']}}};
  }
  return withProfile(async({identity,host,client,store,prepareWorkspaceMaterial})=>{
    const {validateAssistantActivePass,assertAssistantRetiredPassTool}=await import('./trelio-assistant-hook.mjs');
    const pass=validateAssistantActivePass(await host.readActivePass(),identity);
    // Recheck the actual accepted Run and request ID inside the material
    // adapter as well. Even a correctly selected Workspace cannot confirm
    // another revision or use this read profile to assume a writer.
    if(pass.retiredPass)assertAssistantRetiredPassTool(pass.retiredPass,'complete_assistant_pass',args);
    if(pass.retiredReconcile)(await import('./trelio-assistant-hook.mjs')).assertAssistantReconcileTool('complete_assistant_pass',args);
    if(!await prepareWorkspaceMaterial())return send(args);
    const locator={companyId:pass.companyId,taskId:pass.taskId,passId:pass.passId};
    const basis=args.noChange?await client.readTaskMaterialBasis(locator,signal):null;
    if(args.noChange && (!basis || basis.workspaceId!==args.workspaceId))fail('ASSISTANT_WORKSPACE_BINDING_CHANGED');
    const common=await loadCommon();
    let inspection;
    try{inspection=await common.inspectAcceptedWorkspace(identity.origin,{workspace:args.workspaceId});}
    catch(error){
      if(!isAssistantMaterialTargetRefusal(error))throw error;
      // The host rejected this target before any completion dispatch. Offer
      // only native read-only discovery of the task's canonical Workspace;
      // saving useful task material remains an independent ordinary Run.
      return {isError:true,content:[{type:'text',text:'Complete this pass from its canonical task Workspace. Read it, reconcile already accepted related archives, and save the task result before completing. Do not repeat earlier actions.'}],
        structuredContent:{code:error.code,recovery:{readOnly:true,
          nextCall:{tool:'prepare_assistant_workspace_read',arguments:{}}}}};
    }
    await common.validateAcceptedAssistantWorkState({inspection,assistantId:identity.assistantId,workspaceHead:args.workspaceHead,
      previousHead:basis?.workspaceHead??null});
    const runtime=inspection.companyEncryption?.runtime;
    if(runtime?.state!=='encrypted' || runtime.accessState!=='ready' || runtime.company.id!==pass.companyId
      || runtime.viewer?.userId!==identity.assistantId || runtime.envelope?.recipientId!==runtime.device?.id)fail('ASSISTANT_WORKSPACE_BINDING_CHANGED');
    const witness={schemaVersion:1,cryptoDeviceId:runtime.device.id,envelopeId:runtime.envelope.id,
      scopeId:runtime.scope.id,scopeEpoch:runtime.scope.epoch,
      previousOutcomeId:basis?.receiptId??null,previousHead:basis?.workspaceHead??null};
    const transport=await import('./trelio-assistant-transport.mjs');
    const {assistantSourceProcessingReferences}=await import('./trelio-assistant-inbox.mjs');
    const manifest=transport.assistantEncryptedMaterialProofPayload({...pass,...args,...witness,
      references:assistantSourceProcessingReferences(args.processedSourceReferences??[])});
    const {buildRuntimeSessionProof,withRuntimeStateLock}=await import('./trelio-runtime-session.mjs');
    const directory=path.join(host.configurationDirectory??common.resolveWorkspaceBridgeConfigDirectory(),'digital-assistants','runtime-locks');
    // Native reads acquire the ordinary state lock themselves. Complete their
    // fresh envelope check before taking that lock for this one local signature.
    await common.currentWorkspaceExecutionProfile().assertWorkspaceInspectionCurrent();
    return withRuntimeStateLock(path.join(directory,`${pass.passId}.json`),async()=>{
      signal?.throwIfAborted();
      if(JSON.stringify(validateAssistantActivePass(await host.readActivePass(),identity))!==JSON.stringify(pass))fail('ASSISTANT_WORKSPACE_BINDING_CHANGED');
      const record=await store.get({origin:identity.origin,kind:'runtime',id:pass.passId});
      if(record?.schemaVersion!==1 || record.passId!==pass.passId || record.threadId!==pass.threadId || record.ended
        || !record.state || record.state.runtimeSessionId!==args.runtimeSessionProof?.runtimeSessionId
        || !Number.isFinite(Date.parse(record.state.expiresAt)) || Date.parse(record.state.expiresAt)<=Date.now())fail('ASSISTANT_PASS_REVIEW_REQUIRED');
      const proof=buildRuntimeSessionProof({state:record.state,toolName:transport.assistantEncryptedMaterialProofTool(
        createHash('sha256').update(manifest).digest('hex'))});
      return send({...args,encryptedMaterialWitness:{...witness,runtimeSessionProof:proof}});
    });
  },{signal,materialWorkspaceId:args.workspaceId});
};
const assistantPlanTaskScope=(plan,expectedOrigin='https://trelio.ru')=>({origin:expectedOrigin,assistantId:plan.scope.assistantUserId,deviceId:plan.scope.deviceId,
  companyId:plan.scope.companyId,taskId:plan.scope.taskId});
const assistantWorkspaceRoot=(config,plan,expectedOrigin)=>path.join(assistantTaskStorageDirectory(config,assistantPlanTaskScope(plan,expectedOrigin)),
  'workspaces',plan.runIdentity.workspaceId.toLowerCase());
const isAssistantWorkspaceRoot=(candidate,base)=>{
  if(typeof candidate!=='string'||!path.isAbsolute(candidate)||candidate.includes('\0')
    ||!sameLocalPath(path.dirname(candidate),path.dirname(base)))return false;
  // Only registered siblings in this exact task namespace are considered.
  // The common private metadata reader still matches full Workspace/Run IDs;
  // a compact locator alone grants no identity or execution authority.
  if(/^r-[A-Za-z0-9_-]{43}$/u.test(path.basename(candidate)))return true;
  const suffix=path.basename(candidate).slice(path.basename(base).length);
  // Common recovery uses these bounded sibling names, not arbitrary custom
  // directories. The registry is discovery only; exact private metadata and
  // the child native pass/Run/recipient checks remain independent authority.
  return /^(?:-recovery-[0-9a-f]{8}){0,8}$/u.test(suffix)&&sameLocalPath(candidate,base+suffix);
};
export const resolveAssistantWorkspaceRoot=async(config,plan,expectedOrigin='https://trelio.ru')=>{
  const common=await import('./trelio-workspace.mjs'),context=await import('./trelio-local-context.mjs');
  const base=assistantWorkspaceRoot(config,plan,expectedOrigin);
  const {workspaceId,runId}=plan.runIdentity;
  // An independently admitted scheduled successor needs its own checkout even
  // when the source lease has expired. All later file/status calls must find
  // that exact sibling again without relying on extra fields in their scope.
  const parallel=workspaceParallelDirectory(base,workspaceId,runId);
  const matches=candidate=>isAssistantWorkspaceRoot(candidate,base)||sameLocalPath(candidate,parallel);
  // The assistant already owns a deterministic task/Workspace namespace. An
  // older accepted recovery copy is not a candidate for a NEW Run: asking the
  // model to choose among those copies is impossible (model directories are
  // deliberately forbidden). Look up only this exact Run, otherwise let the
  // common opener validate the canonical base and any retained local work.
  // Use the parent as discovery cwd: the computed base is not an explicit
  // human selection and must not break a tie between duplicate current Runs.
  const root=await common.resolveRegisteredWorkspaceRootDirectory({workspaceId,runId,
    origin:expectedOrigin,startDirectory:path.dirname(base),exactRunOnly:true},{readRegistry:async()=>
    (await common.readRunRegistry({configurationDirectory:config})).filter(matches)});
  if(!root)return plan.localAction?.operation==='open'&&plan.scope.retiredScheduled&&plan.scope.retiredReconcile?parallel:base;
  if(!matches(root))fail('ASSISTANT_WORKSPACE_BINDING_CHANGED');
  const identity=await context.readOpenedWorkspaceRunIdentity(path.join(root,'workspace'),expectedOrigin);
  if(identity.workspaceId!==workspaceId||identity.runId!==runId)fail('ASSISTANT_WORKSPACE_BINDING_CHANGED');
  return root;
};

/** Carry one already-written work record into the fresh scheduled Run. The
 * caller holds that Run's finish lock and supplies ONLY the native-linked
 * private review. assertCurrent rechecks its scheduled pass, destination Run
 * owner/lease, current recipient and the historical checkpoint admission.
 * The old Run is read by immutable Git head. It is never claimed or saved. */
export const carryAssistantScheduledWorkfile = async ({
  config, identity, scope, runIdentity, root, material, baseHead, assertCurrent, signal,
}) => {
  const id = new RegExp(UUID, 'u');
  const relative = `assistants/${identity.assistantId}/WORK.md`;
  if (!material || ![scope.taskId, scope.passId, scope.companyId, identity.assistantId, identity.deviceId,
    runIdentity.runId, runIdentity.workspaceId, material.runId, material.checkpointId].every(value => id.test(value))
    || scope.assistantUserId !== identity.assistantId || scope.deviceId !== identity.deviceId
    || material.workspaceId !== runIdentity.workspaceId || material.runId === runIdentity.runId
    || material.path !== relative || material.beforeSha256 === material.afterSha256
    || ![material.beforeSha256, material.afterSha256].every(value => /^[a-f0-9]{64}$/u.test(value))
    || ![baseHead, material.draftHead].every(head => /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(head))
    || baseHead === material.draftHead) fail('ASSISTANT_WORKSPACE_BINDING_CHANGED');
  const common = await import('./trelio-workspace.mjs');
  const files = await import('./trelio-workspace-files.mjs');
  await assertCurrent();
  const original = await resolveAssistantWorkspaceRoot(config, {
    scope, runIdentity: { workspaceId: material.workspaceId, runId: material.runId },
  }, identity.origin);
  if (sameLocalPath(original, root)) fail('ASSISTANT_WORKSPACE_BINDING_CHANGED');
  for (const dir of [original, root]) {
    await common.assertPrivatePathKind(dir, 'directory');
    await common.assertPrivatePathKind(path.join(dir, 'workspace'), 'directory');
  }
  // Git may legitimately create .git with its normal mode inside this private
  // directory. Verify its real type and ancestry without changing its ACLs.
  const gitDirectory = path.join(original, 'workspace', '.git');
  if (!(await fs.lstat(gitDirectory)).isDirectory() || !sameLocalPath(await fs.realpath(gitDirectory), gitDirectory))
    fail('ASSISTANT_WORKSPACE_BINDING_CHANGED');
  const validateRoots = async () => {
    await assertCurrent();
    const [source, destination] = await Promise.all([original, root].map(common.readAssistantWorkspaceRunMetadata));
    for (const [record, dir, runId] of [[source, original, material.runId], [destination, root, runIdentity.runId]]) {
      if (record.schemaVersion !== 3 || record.scopeType !== 'task' || record.origin !== identity.origin
        || record.company?.id !== scope.companyId || record.workspaceId !== runIdentity.workspaceId
        || record.runId !== runId || record.baseHead !== baseHead || record.terminalStatus || record.finishRecovery
        || !sameLocalPath(record.workspaceDirectory ?? '', path.join(dir, 'workspace')))
        fail('ASSISTANT_WORKSPACE_BINDING_CHANGED');
    }
    if (source.latestDraftCheckpointId !== material.checkpointId || source.draftHead !== material.draftHead
      || source.materializedHead !== material.draftHead || source.candidateHead && source.candidateHead !== material.draftHead
      || typeof destination.encryption?.enabled !== 'boolean' || !isDeepStrictEqual(source.encryption, destination.encryption))
      fail('ASSISTANT_WORKSPACE_BINDING_CHANGED');
  };
  await validateRoots();
  // Both Runs share an authenticated accepted base. Verify that the signed
  // replacement actually changed exactly the bytes the old action read. The
  // destination must still contain that version or the already-carried result.
  const selected = { workspaceDirectory: path.join(original, 'workspace'), assistantId: identity.assistantId, signal };
  await files.readAssistantWorkfileRevision({ ...selected, revision: baseHead, sha256: material.beforeSha256 });
  const text = await files.readAssistantWorkfileRevision({
    ...selected, revision: material.draftHead, sha256: material.afterSha256, includeText: true,
  });
  const read = () => files.executeAssistantRunFileCommand({ root, input: { action: 'read', path: relative }, assertCurrent });
  const current = await read();
  if (current.sha256 !== material.afterSha256) {
    if (current.sha256 !== material.beforeSha256) fail('ASSISTANT_WORKSPACE_FILE_CHANGED');
    await files.executeAssistantRunFileCommand({ root, input: {
      action: 'replace', path: relative, text, expectedSha256: material.beforeSha256,
    }, assertCurrent: validateRoots });
    if ((await read()).sha256 !== material.afterSha256) fail('ASSISTANT_WORKSPACE_FILE_CHANGED');
  }
  // A disconnected caller can ask again. A matching digest is a read-back
  // only, while any later edit is preserved. No business operation is invoked.
  return { state: 'carried_forward', sha256: material.afterSha256 };
};

// Verify the original local checkout without claiming it. The coordinator
// repeats this under the owned App Server writer before the native renewal.
// The canonical Run/accepted base and absent server effects are separate CAS
// checks, so neither this private read nor a Git error changes task state.
const observeAssistantReadOnlyPrelude=async({config,identity,pass,witness,signal})=>{
  try{
    signal?.throwIfAborted();
    const common=await import('./trelio-workspace.mjs');
    const runIdentity={workspaceId:witness.workspaceId,runId:witness.runId};
    const scope={assistantUserId:pass.assistantId,deviceId:pass.deviceId,companyId:pass.companyId,taskId:pass.taskId};
    const root=await resolveAssistantWorkspaceRoot(config,{scope,runIdentity},identity.origin);
    const directory=path.join(root,'workspace');
    await common.assertPrivatePathKind(root,'directory');
    await common.assertPrivatePathKind(directory,'directory');
    const read=async()=>{
      const metadata=await common.readAssistantWorkspaceRunMetadata(root);
      if(metadata.schemaVersion!==3||metadata.origin!==identity.origin||metadata.company?.id!==pass.companyId
        ||!sameLocalPath(metadata.workspaceDirectory??'',directory))return null;
      return metadata;
    };
    const before=await read();
    if(!before)return false;
    await common.verifyAssistantReadOnlyPrelude({metadata:before,witness,signal});
    // Both reads return private JSON metadata. Compare the complete parsed
    // snapshots so an intervening Run change refuses before native renewal.
    return isDeepStrictEqual(before,await read());
  }catch{return false;}
};
/** Pre-receipt saves require a current independent local snapshot. A settled
 * operation, clean status or matching Run ID alone is insufficient. Use the
 * ordinary assistant namespace, protected metadata and read-only Git, and
 * recheck the exact projection after the Git operations. */
const verifyAssistantRetainedLocalCheckpoint=async({config,identity,pass,witness,signal})=>{
  const selected=validateAssistantIntermediateDraft(witness);
  if(selected.retainedLocalCheckpoint!==true||identity.assistantId!==pass.assistantId||identity.deviceId!==pass.deviceId)return false;
  try{
    signal?.throwIfAborted();
    const common=await import('./trelio-workspace.mjs');
    const runIdentity={workspaceId:selected.workspaceId,runId:selected.runId};
    const scope={assistantUserId:pass.assistantId,deviceId:pass.deviceId,companyId:pass.companyId,taskId:pass.taskId};
    const root=await resolveAssistantWorkspaceRoot(config,{scope,runIdentity},identity.origin);
    const directory=path.join(root,'workspace');
    await common.assertPrivatePathKind(root,'directory');
    await common.assertPrivatePathKind(directory,'directory');
    const read=async()=>{
      const metadata=await common.readAssistantWorkspaceRunMetadata(root);
      if(metadata.schemaVersion!==3||metadata.origin!==identity.origin||metadata.scopeType!=='task'
        ||metadata.company?.id!==pass.companyId||metadata.runId!==selected.runId||metadata.workspaceId!==selected.workspaceId
        ||metadata.latestDraftCheckpointId!==selected.checkpointId||metadata.draftHead!==selected.draftHead
        ||!/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/u.test(metadata.baseHead??'')||metadata.baseHead===selected.draftHead
        ||!new RegExp(UUID,'u').test(metadata.leaseId??'')||!Number.isSafeInteger(metadata.fencingToken)||metadata.fencingToken<1
        ||metadata.terminalStatus||metadata.finishRecovery||!sameLocalPath(metadata.workspaceDirectory??'',directory))return null;
      return [metadata.baseHead,metadata.leaseId,metadata.fencingToken,metadata.workspaceDirectory];
    };
    const first=await read();
    if(!first)return false;
    const options={cwd:directory,signal,timeout:10_000,env:{GIT_OPTIONAL_LOCKS:'0',GIT_NO_REPLACE_OBJECTS:'1'}};
    const status=await common.runGit(['status','--porcelain=v1','--untracked-files=all'],options);
    if(status.stdout.length)return false;
    if(selected.retainedArtifacts)await common.verifyAssistantCheckpointArtifacts({
      workspaceDirectory:directory,baseHead:first[0],draftHead:selected.draftHead,artifacts:selected.retainedArtifacts,signal});
    const head=await common.runGit(['rev-parse','--verify','HEAD'],options);
    signal?.throwIfAborted();
    return head.stdout.trim()===selected.draftHead&&JSON.stringify(first)===JSON.stringify(await read());
  }catch{
    // Preserve the original fence without returning metadata or local paths.
    return false;
  }
};

/** No silent move/reset of prototype writable folders or permanent chat cwd.
 * Presence requires explicit outcome recovery. This exact lstat reads no files;
 * access errors are not mistaken for absence. Inspection caches are rebuildable. */
const rejectLegacyAssistantTaskStorage=async(config,scope)=>{
  const legacy=path.join(config,'digital-assistants','runtime',scope.assistantId.toLowerCase(),scope.deviceId.toLowerCase(),
    'tasks',scope.companyId.toLowerCase(),scope.taskId.toLowerCase());
  try{await fs.lstat(legacy);}catch(error){if(error.code==='ENOENT')return;throw error;}
  fail('ASSISTANT_TASK_STORAGE_REVIEW_REQUIRED');
};

/** The stable facade owns only bounded progress/heartbeat coordination. Actual
 * private storage, native ACL checks, transport and Git execute in a fresh
 * signed child. It cannot keep an expired async auth profile or a human token.
 * Finishing survives cancellation of a short MCP wait, as in the human host. */
// Both parent handoffs use ONE closed projection of an already validated
// native plan. Derived invocation fields stay local; encrypted routing must
// survive facade -> coordinator -> process -> child, not only the last pipe.
// A slow first checkout can exceed the facade's 45-second request lifetime.
// The child retains a fixed operation budget; each request still has its
// original, shorter private-session/native-admission clock.
const ASSISTANT_WORKSPACE_MATERIALIZATION_MS=8*60_000;
// Assistant deployments may grant a 20-minute Workspace lease. The human
// manager waits 20 minutes for its first renewal, measured AFTER open returns.
// Renew early enough to leave room for materialization and transient retries.
const ASSISTANT_WORKSPACE_HEARTBEAT_MS=5*60_000;
const assistantWorkspaceExecutionPlan = plan => ({prepared:true,scope:plan.scope,localAction:plan.localAction,
  ...(plan.encryptedInspection?{encryptedInspection:plan.encryptedInspection}:{}),
  ...(plan.encryptedLifecycle?{encryptedLifecycle:plan.encryptedLifecycle}:{})});

export const createAssistantWorkspaceExecutor = async ({runPlan=runAssistantWorkspaceProcess,configDirectory,
  finishOptions={},heartbeatOptions={},companyPreparationOptions={},expectedOrigin='https://trelio.ru'}={}) => {
  const common=await import('./trelio-workspace.mjs');
  const {createWorkspaceFinishOperations}=await import('./trelio-workspace-finish-progress.mjs');
  const {createWorkspaceRunHeartbeatManager}=await import('./trelio-local-context.mjs');
  const config=configDirectory??common.resolveWorkspaceBridgeConfigDirectory();
  if(!path.isAbsolute(config))fail('ASSISTANT_WORKSPACE_PLAN_INVALID');
  const plans=new Map();
  const finishes=createWorkspaceFinishOperations({...finishOptions,toolName:'continue_assistant_workspace_action'});
  // Poll the exact original open by handle. A new, natively admitted open for
  // the same Run must reach the common claimant after a lease expires, even
  // when its prepared arguments are identical to the already delivered ones.
  const opens=createWorkspaceFinishOperations({...finishOptions,toolName:'continue_assistant_workspace_action',operation:'open',reuseCompleted:false,
    instruction:'Workspace opening is still running. Use nextCall to observe the same opening; do not prepare or claim another Run. Read both authority files only after open completes.'});
  // Reuse the SAME bounded registry/short waits as finish. Legacy v1 retains
  // readiness only. V2 owns sync+query together and holds one undelivered value
  // until fresh native generation/pass/recipient validation; successful delivery
  // consumes it. Neither path creates a Run, journal, provider or model writer.
  const preparations=createWorkspaceFinishOperations({...companyPreparationOptions,toolName:'search'});
  const searches=createWorkspaceFinishOperations({...companyPreparationOptions,toolName:'search'});
  const searchJobs=new Map(),searchFailures=new Map(),searchLaunches=new Map();
  const preparationControllers=new Set(),preparationRequests=new Set();
  // A large first sync can exhaust its existing read-only child deadline after
  // retaining encrypted, revision-bound scratch files. A later fresh search
  // admission may resume it once; this never extends the stopped child's clock,
  // replays its proof/query, retries a writer, or treats a transport/ACL refusal
  // as a timeout. Keep the retry state in this same bounded host lifetime.
  const preparationFailures=new Map();
  const heartbeat=createWorkspaceRunHeartbeatManager({heartbeatIntervalMs:ASSISTANT_WORKSPACE_HEARTBEAT_MS,
    ...heartbeatOptions,resolveOpenedDirectory:async()=>fail('ASSISTANT_WORKSPACE_REVIEW_REQUIRED'),
    runBridge:async (_origin,args,options)=>{
      const plan=plans.get(path.resolve(options.cwd??''));
      if(!plan || args.length!==1 || args[0]!=='heartbeat')fail('ASSISTANT_WORKSPACE_REVIEW_REQUIRED');
      const value=await runPlan(assistantWorkspaceExecutionPlan({...plan,localAction:{schemaVersion:1,operation:'heartbeat',
        parameters:{},runIdentity:plan.runIdentity}}),options);
      return {stdout:value.stdout??'',stderr:value.stderr??''};
    }});
  const finishSearchJob=(key,job)=>{
    clearTimeout(job.timer);
    if(searchJobs.get(key)===job)searchJobs.delete(key);
    preparationControllers.delete(job.controller);
  };
  const rememberSearchFailure=(key,job,error,retryable=false)=>{
    const previous=searchFailures.get(key);
    const failures=Math.max((previous?.failures??0)+1,retryable&&(searchLaunches.get(key)??0)>=2?2:1);
    searchFailures.set(key,{error,failures,retryable,endedAt:Date.now(),fingerprint:job.fingerprint,arguments:job.arguments,
      nativeTool:job.nativeTool,companySlug:job.companySlug});finishSearchJob(key,job);
    return failures;
  };
  return {async completeCompanySearch(raw,args,{signal,request=requestCurrentAssistantRuntime}={}){
    if(!raw||Object.getPrototypeOf(raw)!==Object.prototype
      ||!(raw.schemaVersion===2&&raw.descriptor?.nativeTool==='search'||raw.schemaVersion===3&&raw.descriptor?.nativeTool==='fetch')
      ||Object.keys(raw).sort().join(',')!=='binding,descriptor,schemaVersion'
      ||Buffer.byteLength(JSON.stringify(raw))>8192||!args||Object.getPrototypeOf(args)!==Object.prototype
      ||['taskPass','intakePass','runtimeSessionProof'].some(key=>Object.hasOwn(args,key)))fail('ASSISTANT_MCP_INVALID_RESPONSE');
    validateAssistantCompanyPreparationBinding(raw.binding);
    const {descriptor,binding}=structuredClone(raw),argumentsObject=structuredClone(args);
    const {canonicalJson}=await import('./trelio-company-encryption.mjs');
    const fingerprint=canonicalJson({descriptor,binding,arguments:argumentsObject});
    const key=createHash('sha256').update(canonicalJson({descriptor,binding})).digest('hex');
    for(const [oldKey,old] of searchFailures){
      if(Date.now()-old.endedAt>(companyPreparationOptions.retentionMs??30*60_000)&&!searches.active(oldKey)){
        searchFailures.delete(oldKey);searchLaunches.delete(oldKey);
      }
    }
    const exhausted=searchFailures.get(key);
    if(exhausted&&(!exhausted.retryable||exhausted.failures>1))throw exhausted.error;
    if(!exhausted&&searchFailures.size>=64||!searchJobs.has(key)&&searchJobs.size>=64)fail('ASSISTANT_WORKSPACE_CAPACITY');
    let job=searchJobs.get(key);
    const originalQuery=job??exhausted;
    if(originalQuery&&originalQuery.fingerprint!==fingerprint){
      // Changing a formulation while the original query is pending cannot
      // launch another full-sync reader or reset its timeout accounting. Both
      // calls have the SAME native pass/recipient binding; return only the
      // original business nextCall, never its result, proof or private locator.
      // The same rule survives its first owned timeout: that grants ONE resume
      // of this query, not a replacement formulation under a fresh600s clock.
      return {content:[{type:'text',text:'The original encrypted company query is still preparing. Continue its nextCall with fresh admission for a full company search. For a known task, use the separately authorised task-only search.'}],
        structuredContent:{schemaVersion:1,state:'preparing',readOnly:true,nextCall:{tool:descriptor.nativeTool,arguments:structuredClone(originalQuery.arguments)}}};
    }
    if(!job){
      const controller=new AbortController(),deadlineError=new DOMException('Owned company search deadline','TimeoutError');
      // ONE original ten-minute budget now covers mirror synchronization AND
      // the actual query. A generation conflict cannot restart this clock, and
      // a short MCP wait never owns/cancels the query child. This replaces the
      // old prepare -> second full sync under setup's unrelated 45-second clock.
      job={controller,deadlineError,conflicts:0,fingerprint,arguments:argumentsObject,
        nativeTool:descriptor.nativeTool,companySlug:descriptor.companySlug};
      job.timer=setTimeout(()=>controller.abort(deadlineError),10*60_000);job.timer.unref();
      searchJobs.set(key,job);preparationControllers.add(controller);
    }
    let result;
    try{
      result=await searches.start({key,scope:key,fingerprint,pollAction:{},signal,execute:async()=>{
        const launches=searchLaunches.get(key)??0;
        // Snapshot refresh and owned-timeout resume share ONE two-child cap.
        // A changed formulation or generation cannot buy a third first sync.
        if(launches>=2){
          const error=Object.assign(new Error(),{code:'ASSISTANT_COMPANY_CONTEXT_PREPARATION_RESULT_INVALID'});
          rememberSearchFailure(key,job,error);throw error;
        }
        searchLaunches.set(key,launches+1);
        const pending=Promise.resolve().then(()=>request({operation:'company_context_search',descriptor,binding,arguments:argumentsObject},
          {signal:job.controller.signal}));
        preparationRequests.add(pending);
        try{
          const value=await pending;
          if(value?.schemaVersion!==1||Object.keys(value).sort().join(',')!=='generation,result,schemaVersion'
            ||!/^[a-f0-9]{64}$/u.test(value.generation??'')||!value.result||typeof value.result!=='object'
            ||!Array.isArray(value.result.content)||!value.result.structuredContent
            ||typeof value.result.structuredContent!=='object'||value.result.isError===true
            ||Buffer.byteLength(JSON.stringify(value.result))>512*1024)fail('ASSISTANT_COMPANY_CONTEXT_PREPARATION_RESULT_INVALID');
          return value;
        }catch(error){
          // Identity of this exact timer, not a public code/elapsed clock,
          // proves the original owned deadline. Other cancellations stay hard.
          const ownedTimeout=job.controller.signal.aborted&&job.controller.signal.reason===job.deadlineError;
          if(ownedTimeout)
            error=Object.assign(new Error(),{code:'ASSISTANT_COMPANY_CONTEXT_PREPARATION_TIMED_OUT'});
          rememberSearchFailure(key,job,error,ownedTimeout);throw error;
        }finally{preparationRequests.delete(pending);}
      }});
    }catch(error){
      const failure=searchFailures.get(key);
      if(failure?.error===error&&failure.retryable&&failure.failures===1)return null;
      throw error;
    }
    if(result.state==='running')return null;
    if(result.state!=='completed')fail('ASSISTANT_MCP_INVALID_RESPONSE');
    const refuseAbortedCompletion=()=>{
      const owned=job.controller.signal.reason===job.deadlineError;
      const error=Object.assign(new Error(),{code:owned?'ASSISTANT_COMPANY_CONTEXT_PREPARATION_TIMED_OUT':'ASSISTANT_RUNTIME_REQUEST_CANCELLED'});
      searches.discardTerminal(key,result.operationId,key);
      const failures=rememberSearchFailure(key,job,error,owned);
      if(owned&&failures===1)return null;
      throw error;
    };
    // Several admitted polls can see the same completed worker value. Only
    // one may validate it: a late check of the rejected snapshot could
    // otherwise exhaust the retry while a fresh worker is already running.
    if(searchJobs.get(key)!==job||!searches.has(key,result.operationId)||job.validating)return null;
    if(job.controller.signal.aborted)return refuseAbortedCompletion();
    job.validating=true;
    // This is an undelivered value, not a reusable search cache. Each poll has
    // already consumed fresh native admission. Revalidate the SAME native
    // manifest, pass and recipient in a NEW short worker before releasing any
    // result. A revocation/refusal never returns the retained plaintext value.
    let current;
    try{current=await request({operation:'company_context_validate',descriptor,binding,generation:result.generation},{signal});}
    catch(error){
      // Cancelling only this waiter cannot replay the query or deliver its
      // value. A new admitted poll may revalidate that undelivered result. An
      // actual native ACL/transport refusal is terminal for this operation.
      if(signal?.aborted)throw error;
      searches.discardTerminal(key,result.operationId,key);
      // Even a lookalike timeout code from this DIFFERENT short validator
      // cannot grant an owned search/first-sync resume.
      rememberSearchFailure(key,job,error);throw error;
    }finally{job.validating=false;}
    if(current?.schemaVersion!==1||typeof current.current!=='boolean'
      ||Object.keys(current).sort().join(',')!=='current,schemaVersion'){
      searches.discardTerminal(key,result.operationId,key);
      const error=Object.assign(new Error(),{code:'ASSISTANT_MCP_INVALID_RESPONSE'});
      rememberSearchFailure(key,job,error);throw error;
    }
    if(job.controller.signal.aborted)return refuseAbortedCompletion();
    searches.discardTerminal(key,result.operationId,key);
    if(!current.current){
      // An ordinary optimistic snapshot refresh is read-only, gets another
      // fresh native admission on the NEXT poll and keeps this original timer.
      // Even a changed generation cannot exceed the SAME two-child bound as
      // the one owned-timeout resume. Both refreshes keep this original timer.
      job.conflicts++;
      if((searchLaunches.get(key)??0)<2)return null;
      const error=Object.assign(new Error(),{code:'ASSISTANT_COMPANY_CONTEXT_LOCAL_CONTEXT_GENERATION_CHANGED'});
      rememberSearchFailure(key,job,error);throw error;
    }
    finishSearchJob(key,job);searchFailures.delete(key);searchLaunches.delete(key);
    return result.result;
  },taskSearchRecovery(error){
    // Object identity and the retained parent-clock accounting distinguish an
    // exhausted owned search from provider/validator/foreign timeout lookalikes.
    // The slug comes from the native descriptor, queries from its exact local
    // business input. No pass, key, proof or plaintext result is transported.
    const failure=[...searchFailures.values()].find(value=>value.error===error&&value.nativeTool==='search'
      &&value.retryable===true&&value.failures>=2);
    if(!failure||!Array.isArray(failure.arguments.queries))return null;
    return {readOnly:true,
      nextCall:{tool:'get_assistant_status',arguments:{view:'company_context'}},
      taskSearchNextCall:{tool:'search_tasks',arguments:{companySlugs:[failure.companySlug],
        queries:structuredClone(failure.arguments.queries),limit:failure.arguments.limit??10}}};
  },async prepareCompanySearch(raw,{signal,request=requestCurrentAssistantRuntime}={}){
    if(!raw||Object.getPrototypeOf(raw)!==Object.prototype||raw.schemaVersion!==1
      ||Object.keys(raw).sort().join(',')!=='binding,descriptor,schemaVersion'||raw.descriptor?.nativeTool!=='search'
      ||Buffer.byteLength(JSON.stringify(raw))>8192)fail('ASSISTANT_MCP_INVALID_RESPONSE');
    validateAssistantCompanyPreparationBinding(raw.binding);
    const {descriptor,binding}=structuredClone(raw);
    const {canonicalJson}=await import('./trelio-company-encryption.mjs');
    const fingerprint=canonicalJson({descriptor,binding}),key=createHash('sha256').update(fingerprint).digest('hex');
    for(const [oldKey,old] of preparationFailures){
      if(Date.now()-old.endedAt>(companyPreparationOptions.retentionMs??30*60_000)&&!preparations.active(oldKey))
        preparationFailures.delete(oldKey);
    }
    const exhausted=preparationFailures.get(key);
    if(exhausted&&(exhausted.error?.code!=='ASSISTANT_COMPANY_CONTEXT_PREPARATION_TIMED_OUT'||exhausted.failures>1))throw exhausted.error;
    if(!exhausted&&preparationFailures.size>=64)fail('ASSISTANT_WORKSPACE_CAPACITY');
    let result;
    try{result=await preparations.start({key,scope:key,fingerprint,pollAction:{},signal,
      execute:async()=>{
        const controller=new AbortController();preparationControllers.add(controller);
        // Normalize a synchronous launcher refusal too: the owned controller
        // must always reach the same cleanup path, even before child spawn.
        const pending=Promise.resolve().then(()=>request({operation:'company_context_prepare',descriptor,binding},{signal:controller.signal}));
        preparationRequests.add(pending);
        try{
          const value=await pending;
          if(value?.schemaVersion!==1||value.prepared!==true||Object.keys(value).sort().join(',')!=='prepared,schemaVersion')
            fail('ASSISTANT_COMPANY_CONTEXT_PREPARATION_RESULT_INVALID');
          return {prepared:true};
        }catch(error){
          // Record ONCE when this owned child settles, independently of short
          // poll timing. The shared finish registry intentionally discards a
          // failed entry on the next start. If accounting lived only in the
          // caller's catch, a failure BETWEEN polls vanished and admitted an
          // unbounded sequence of new children. Neither a missed response nor
          // another waiter may reset the counter or retry an ordinary refusal.
          const previous=preparationFailures.get(key);
          preparationFailures.set(key,{error,failures:(previous?.failures??0)+1,endedAt:Date.now()});
          throw error;
        }finally{preparationRequests.delete(pending);preparationControllers.delete(controller);}
      }});}catch(error){
      if(error?.code!=='ASSISTANT_COMPANY_CONTEXT_PREPARATION_TIMED_OUT')throw error;
      const settled=preparationFailures.get(key);
      if(settled?.error!==error||settled.failures!==1)throw error;
      return false;
    }
    if(result.state==='completed'&&result.prepared===true){preparationFailures.delete(key);return true;}
    if(result.state!=='running')fail('ASSISTANT_MCP_INVALID_RESPONSE');
    return false;
  },async execute(raw,{signal}={}) {
    const plan=await validateAssistantWorkspacePlan(raw,{expectedOrigin});
    // Accepted inspection has no Run or renewal. Its separate read-only
    // result contract is unchanged; only own-Run open uses the new handle.
    const operation=plan.localAction.operation;
    if(['inspect','skill_run'].includes(operation))return runPlan(assistantWorkspaceExecutionPlan(plan),{signal});
    const key=`${plan.scope.assistantUserId}:${plan.scope.deviceId}:${plan.scope.companyId}:${plan.scope.taskId}:${plan.runIdentity.workspaceId}`;
    const scope=`${plan.scope.passId}:${plan.runIdentity.runId}`;
    if(operation==='status' && plan.localAction.parameters.finishOperationId){
      const handle=plan.localAction.parameters.finishOperationId;
      // No local filesystem or new worker is needed to observe an already
      // owned operation. The fresh native status plan precedes this lookup;
      // the registry separately checks the exact pass and Run.
      const opening=opens.active(key),finishing=finishes.active(key);
      if(opening?.operationId===handle||finishing?.operationId===handle){
        // Preserve the existing cross-pass active-writer refusal; the caller
        // never sees its handle or progress without matching native scope.
        for(const previous of plans.values())
          if(previous.key===key&&(previous.scope.passId!==plan.scope.passId||previous.runIdentity.runId!==plan.runIdentity.runId))
            fail('ASSISTANT_WORKSPACE_FINISH_IN_PROGRESS');
      }
      if(opens.has(key,handle))return opens.poll(key,handle,signal,scope);
      return finishes.poll(key,handle,signal,scope);
    }
    const root=await resolveAssistantWorkspaceRoot(config,plan,expectedOrigin),directory=path.join(root,'workspace');
    for(const [oldDirectory,previous] of plans){
      if(previous.key===key&&(previous.scope.passId!==plan.scope.passId||previous.runIdentity.runId!==plan.runIdentity.runId)){
        if(finishes.active(key)||opens.active(key))fail('ASSISTANT_WORKSPACE_FINISH_IN_PROGRESS');
        heartbeat.stop(oldDirectory);plans.delete(oldDirectory);
      }
    }
    if(!plans.has(directory) && plans.size>=64) {
      for(const [oldDirectory,oldPlan] of plans) {
        if(!heartbeat.inspect(oldDirectory) && !finishes.active(oldPlan.key) && !opens.active(oldPlan.key))plans.delete(oldDirectory);
      }
      if(plans.size>=64)fail('ASSISTANT_WORKSPACE_CAPACITY');
    }
    // Keep only structural renewal locators. Handoff text stays in the common
    // bounded finish registry for its ordinary retention, not a second cache.
    plans.set(directory,{scope:plan.scope,runIdentity:plan.runIdentity,key,
      ...(plan.encryptedLifecycle?{encryptedLifecycle:plan.encryptedLifecycle}:{})});
    const execute=async(onProgress,actionSignal)=>{
      const entry=await heartbeat.beginAction(directory,plan.localAction.operation,plan.runIdentity);
      try {
        const result=await runPlan(assistantWorkspaceExecutionPlan(plan),{signal:actionSignal,onProgress});
        if(plan.localAction.operation==='open'){
          const opened=path.join(await resolveAssistantWorkspaceRoot(config,plan,expectedOrigin),'workspace');
          if(!sameLocalPath(opened,directory)){
            heartbeat.stop(directory);plans.set(opened,plans.get(directory));plans.delete(directory);
          }
          heartbeat.start({origin:expectedOrigin,...plan.runIdentity,workspaceDirectory:opened});
          // The native file-tool schema advertises an opaque local command.
          // Hand the model the exact read-only arguments from this verified
          // open, including on reopen. Each call still needs fresh native
          // admission and rechecks the same Run lease before reading bytes.
          const {ASSISTANT_PINNED_AUTHORITY_FILES}=await import('./trelio-workspace-files.mjs');
          return {...result,authorityReads:ASSISTANT_PINNED_AUTHORITY_FILES.map(path=>({
            tool:'use_assistant_workspace_files',arguments:{runIdentity:plan.runIdentity,
              command:{action:'read',source:'authority',path}},
          }))};
        }
        heartbeat.markActionSuccess(entry,plan.localAction.operation,plan.localAction.parameters);
        return result;
      } finally {heartbeat.endAction(entry);}
    };
    if(operation==='open'){
      if(finishes.active(key))fail('ASSISTANT_WORKSPACE_FINISH_IN_PROGRESS');
      return opens.start({key,scope,signal,fingerprint:JSON.stringify(assistantWorkspaceExecutionPlan(plan)),
        pollAction:{schemaVersion:1,operation:'status',parameters:{},runIdentity:plan.runIdentity},
        execute:onProgress=>execute(onProgress,undefined)});
    }
    const opening=opens.active(key);
    if(opening){
      if(operation==='status')return opening;
      fail('ASSISTANT_WORKSPACE_OPEN_IN_PROGRESS');
    }
    if(operation==='finish')return finishes.start({key,scope,signal,
      fingerprint:JSON.stringify(plan.localAction.parameters),
      pollAction:{schemaVersion:1,operation:'status',parameters:{},runIdentity:plan.runIdentity},
      execute:onProgress=>execute(onProgress,undefined)});
    const active=finishes.active(key);
    if(active && plan.localAction.operation!=='heartbeat') {
      if(plan.localAction.operation==='status')return active;
      fail('ASSISTANT_WORKSPACE_FINISH_IN_PROGRESS');
    }
    return execute(undefined,signal);
  },async stop(){
    for(const directory of plans.keys())heartbeat.stop(directory);
    for(const controller of preparationControllers)controller.abort();
    await Promise.allSettled([...preparationRequests]);
    preparationFailures.clear();
    for(const [key,job] of searchJobs)finishSearchJob(key,job);
    searchFailures.clear();
    searchLaunches.clear();
  }};
};

const validateAssistantCompanyPreparationBinding = binding => {
  if(!binding||Object.getPrototypeOf(binding)!==Object.prototype
    ||Object.keys(binding).sort().join(',')!=='deviceId,envelopeId,scopeEpoch,scopeId'
    ||['deviceId','envelopeId','scopeId'].some(key=>!new RegExp(UUID,'u').test(binding[key]??''))
    ||!Number.isSafeInteger(binding.scopeEpoch)||binding.scopeEpoch<1)fail('ASSISTANT_MCP_INVALID_RESPONSE');
  return binding;
};
const assistantCompanyPreparationBinding = opened => validateAssistantCompanyPreparationBinding({
  scopeId:opened?.runtime?.scope?.id,scopeEpoch:opened?.runtime?.scope?.epoch,
  deviceId:opened?.runtime?.device?.id,envelopeId:opened?.runtime?.envelope?.id,
});

/** The ordinary signed request worker owns ONE managed readonly operation.
 * Preparation may outlive a short MCP poll, just like the common finish child;
 * it receives the existing ten-minute first-sync budget, not a longer native
 * lease/proof. Every HTTP/stream retains the existing native late fences. Read
 * execution is a separate fresh invocation and returns no stale cached answer.
 * Both variants reuse the common mirror/crypto/exact engines without a task Run.
 */
export const executeAssistantCompanyContextRequest = async(raw,{withProfile=withProductionAssistantWorkspace,
  loadContext=()=>import('./trelio-local-context.mjs'),loadTransport=()=>import('./trelio-assistant-transport.mjs'),signal}={})=>{
  const request=validateAssistantRuntimeRequest(raw);
  if(!['company_context_prepare','company_context_read','company_context_search','company_context_validate'].includes(request.operation))fail('ASSISTANT_REQUEST_INVALID');
  try{return await withProfile(async current=>{
    // Propagate the profile's ORIGINAL bounded private-session deadline, not
    // merely an optional outer poll signal, through mirror lock/network work.
    const {runtimeHookSignal}=await import('./trelio-hook-private-session.mjs');
    signal=runtimeHookSignal()??signal;
    if(typeof current.prepareCompanyContextRead!=='function')fail('ASSISTANT_WORKSPACE_PROFILE_DENIED');
    const assertCurrent=async readSignal=>{
      const opened=await current.prepareCompanyContextRead(readSignal);
      const actual=assistantCompanyPreparationBinding(opened);
      if(Object.keys(actual).some(key=>actual[key]!==request.binding[key]))fail('ASSISTANT_WORKSPACE_BINDING_CHANGED');
      return opened;
    };
    await assertCurrent(signal);
    if(request.operation==='company_context_validate'){
      const context=await loadContext();
      let currentGeneration;
      try {
        currentGeneration=await context.isTrelioLocalCompanyGenerationCurrent(current.identity.origin,
          request.descriptor.companySlug,request.generation,{signal});
      } catch(error) {
        // A final manifest can detect a native optimistic conflict before it
        // returns a version to compare. Use the existing false result to let
        // the parent refresh under its original deadline and two-child cap.
        // Other HTTP refusals retain their terminal behavior.
        if(!(error instanceof TrelioApiError&&error.statusCode===409&&error.code==='LOCAL_CONTEXT_GENERATION_CHANGED'))throw error;
        currentGeneration=false;
      }
      signal?.throwIfAborted();
      await assertCurrent(signal);return {schemaVersion:1,current:currentGeneration};
    }
    if(request.operation==='company_context_prepare'){
      const context=await loadContext();
      const result=await context.prepareTrelioLocalCompanyContext(current.identity.origin,request.descriptor.companySlug,{signal});
      await assertCurrent(signal);
      return result;
    }
    const transport=await loadTransport();
    let generation;
    const result=await transport.materializeAssistantEncryptedCompanyContext({origin:current.identity.origin,descriptor:request.descriptor,
      name:request.descriptor.nativeTool,arguments:request.arguments,signal,assertCurrent,
      ...(request.operation==='company_context_search'?{onSearchSnapshot:value=>{generation=value;}}:{})});
    if(request.operation!=='company_context_search')return result;
    if(!/^[a-f0-9]{64}$/u.test(generation??''))fail('ASSISTANT_COMPANY_CONTEXT_PREPARATION_RESULT_INVALID');
    return {schemaVersion:1,generation,result};
  },{signal,encryptedCompanyContext:request.descriptor,
    ...(['company_context_prepare','company_context_search'].includes(request.operation)?{companyReadPreparation:true}:{})});
  }catch(error){
    // Native ChildProcess aborts wrap the ORIGINAL signal reason in `cause`;
    // fetch/throwIfAborted may throw that reason directly. Compare object
    // identity in both reviewed shapes, not just the error name or an expired
    // clock. An unrelated error after expiry must never gain retry authority.
    // Keep this boundary outside the managed profile as well: a late native
    // read/refusal is still part of this same invocation, not setup failure.
    if(['company_context_prepare','company_context_search'].includes(request.operation)&&signal?.aborted&&signal.reason?.name==='TimeoutError'){
      const {isRuntimeHookDeadlineError}=await import('./trelio-hook-private-session.mjs');
      // Native ACL/private reads project their original deadline as a closed
      // ProcessDiagnosticError. Its public code alone is NOT origin evidence.
      // The shared private session keeps only exact Error -> original Signal
      // identity in RAM, preserving the same one-owned-timeout recovery rule.
      if(error===signal.reason||error?.name==='AbortError'&&error?.code==='ABORT_ERR'&&error.cause===signal.reason
        ||isRuntimeHookDeadlineError(error,signal))fail('ASSISTANT_COMPANY_CONTEXT_PREPARATION_TIMED_OUT');
    }
    // These are closed errors from the SAME common read engines. Do not pass
    // an arbitrary exception, filesystem path, crypto message or backend body
    // through the setup worker. Retaining a fixed read failure neither opens
    // another route nor permits a preparation/query replay.
    const readRefusal=assistantCompanyContextReadRefusalCode(error);
    if(readRefusal)fail(readRefusal);
    // The SAME common request engine can refuse a ciphertext read with a
    // native HTTP status/domain code. Do not collapse that real ACL refusal
    // into setup unavailability at the request pipe. Reuse the existing closed
    // HTTP projection; neither backend prose nor status-shaped foreign errors
    // enter the frame. This local read failure carries no device-auth recovery
    // provenance and never authorizes a preparation/request replay.
    if(error instanceof TrelioApiError)
      fail('ASSISTANT_COMPANY_CONTEXT_'+bridgeHttpDiagnosticCode(error.statusCode,error.code));
    throw error;
  }
};

// The signed worker and its parent both use the admitted action's Run.
// Provider output and other lifecycle actions cannot supply this receipt.
const assistantTaskDraftCheckpoint=(value,action)=>{
  if(action.operation!=='checkpoint'||action.parameters?.type!=='draft')return null;
  let checkpoint;
  try{checkpoint=validateAssistantWorkspaceCheckpoint(value);}catch{return null;}
  return checkpoint.workspaceId===action.runIdentity?.workspaceId&&checkpoint.runId===action.runIdentity?.runId
    ?checkpoint:null;
};

/** This runner selects the installed verifier, not an arbitrary source path or
 * executable. Payload is bounded stdin; stdout is the common action result,
 * and only ordinary fixed progress frames are observed before completion. */
export const runAssistantWorkspaceProcess = async (raw,{signal,onProgress,resolveLoader=resolveHostRuntimeLoader,
  runProcess,environment=process.env,expectedOrigin='https://trelio.ru'}={}) => {
  const plan=await validateAssistantWorkspacePlan(raw,{expectedOrigin});
  // The native encryption descriptors are part of the validated plan, not
  // optional presentation metadata. Dropping them here made the isolated
  // inspector attempt the canonical/plain snapshot route, despite the parent
  // having admitted an encrypted inspection. Forward only these two validated
  // fields; the child repeats their scope/origin checks before any private I/O.
  const input=JSON.stringify(assistantWorkspaceExecutionPlan(plan));
  const loader=await resolveLoader({environment});
  const {runWorkspaceFinishProcess}=await import('./trelio-workspace-finish-progress.mjs');
  signal?.throwIfAborted();
  let result;
  try {result=await (runProcess??runWorkspaceFinishProcess)(process.execPath,[loader,'bridge','assistant','workspace'],{signal,onProgress,input,
    maximumCharacters:(plan.localAction.operation==='skill_run'?3:1)*1024*1024});}
  catch(error) {
    // The isolated worker emits one closed error frame; never classify raw
    // child prose/cause or retry the command. A killed/ambiguous writer remains
    // an explicit review condition, not proof that acceptance did not happen.
    let frame;try{if(typeof error?.stderr==='string' && error.stderr.length<1024)frame=JSON.parse(error.stderr);}catch{}
    if(plan.localAction.operation==='secret_browser_fill' && error?.code===1 && !error.signal && !error.killed
      && !error.stdout && frame?.code===secretBrowserPreflightFailure
      && Object.keys(frame).sort().join(',')==='code,reasonCode' && isSecretBrowserFillReason(frame.reasonCode)){
      throw Object.assign(new SecretBrowserFillError(secretBrowserPreflightFailure,frame.reasonCode),{preflight:true});
    }
    const code=assistantHealthFailure(frame) || /^(?:ASSISTANT_|TRELIO_|LOCAL_WORKSPACE_|RUN_|LEASE_|STALE_)[A-Z_]{1,100}$/u.test(frame?.code??'')?frame.code:'ASSISTANT_WORKSPACE_OUTCOME_REVIEW_REQUIRED';
    throw Object.assign(new Error(code),{code,
      ...(code==='TRELIO_RUNTIME_HOOK_REQUIRED' && ['missing','invalid','expired','replayed'].includes(frame?.reason)?{reason:frame.reason}:{})});
  }
  let value;try{value=JSON.parse(result.stdout);}catch{fail('ASSISTANT_WORKSPACE_RESULT_INVALID');}
  if(!value || value.schemaVersion!==1 || value.operation!==plan.localAction.operation
    || Object.keys(value).some(key=>!['schemaVersion','operation','stdout','stderr','visual','nativeRunStatus','localWorkspaceState','taskSkillRead','taskSkillArtifact','taskDraftCheckpoint'].includes(key))
    || value.taskDraftCheckpoint!==undefined&&!assistantTaskDraftCheckpoint(value.taskDraftCheckpoint,plan.localAction)
    || value.taskSkillRead!==undefined&&(value.operation!=='skill_run'||value.visual!==undefined
      ||!matchesAssistantTaskSkillRead(value.taskSkillRead,{scope:plan.scope,parameters:plan.localAction.parameters,stdout:value.stdout}))
    || value.taskSkillArtifact!==undefined&&(value.operation!=='skill_run'||value.visual!==undefined||value.taskSkillRead!==undefined
      ||!matchesAssistantTaskSkillArtifact(value.taskSkillArtifact,{scope:plan.scope,parameters:plan.localAction.parameters,stdout:value.stdout}))
    || value.localWorkspaceState!==undefined&&(value.operation!=='status'||value.localWorkspaceState!=='unverified'
      ||!value.nativeRunStatus||value.stdout!==''||value.stderr!=='')
    || value.nativeRunStatus!==undefined&&(value.operation!=='status'
      ||JSON.stringify(value.nativeRunStatus)!==JSON.stringify(assistantNativeRunStatus(value.nativeRunStatus))))fail('ASSISTANT_WORKSPACE_RESULT_INVALID');
  if(value.visual!==undefined){
    if(value.operation!=='skill_run' || value.stdout!==undefined || value.stderr!==undefined
      || Buffer.byteLength(JSON.stringify(value))>3*1024*1024)fail('ASSISTANT_WORKSPACE_RESULT_INVALID');
    const {validateVisualResult}=await import('./trelio-visual-result.mjs');
    validateVisualResult(value.visual);
  }else if(typeof value.stdout!=='string' || Buffer.byteLength(JSON.stringify(value))>768*1024)fail('ASSISTANT_WORKSPACE_RESULT_INVALID');
  // Only the admitted guide command can acquire paging metadata. Ordinary
  // provider output, even guide-shaped JSON, cannot mint a continuation. The
  // child already checked ALL manifest rows against the signed package; this
  // boundary verifies the exact closed page frame before copying the SAME
  // native-selected action. No pass, proof, local path or executable is added.
  if(plan.localAction.operation==='skill_run'){
    const part=assistantSkillGuidePart(plan.localAction.parameters);
    if(part!==undefined){
      const page=projectAssistantSkillGuideResult(value,plan.localAction,part);
      if(!page)fail('ASSISTANT_SKILL_GUIDE_RESULT_INVALID');
      return page;
    }
  }
  return value;
};

// The isolated worker already reads the exact native Run for status. Expose
// only its closed lifecycle projection alongside local Git status; never
// expose the snapshot, lease ID, task materials, or a new access token.
const assistantNativeRunStatus=run=>{
  const head=value=>typeof value==='string'&&/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(value);
  if(!run||!['running','waiting_for_human','review','accepted','expired','cancelled','rejected','outdated'].includes(run.status)
    ||!head(run.baseHead)||run.candidateHead!=null&&!head(run.candidateHead))return undefined;
  return {status:run.status,baseHead:run.baseHead,candidateHead:run.candidateHead??null};
};

/** Exactly one command runs in this isolated process. chdir/stdout capture are
 * confined here, never a long-lived MCP/background host. All native Workspace
 * algorithms (safe materialization, dirty state, recovery, checkpoint and
 * acceptance) remain the common engine. No module is copied into this adapter. */
export const executeAssistantWorkspacePlan = async (raw,{withProfile=withProductionAssistantWorkspace,
  loadCommon=()=>import('./trelio-workspace.mjs'),loadContext=()=>import('./trelio-local-context.mjs'),
  readDraftRecovery=withProfile===withProductionAssistantWorkspace?readProductionWorkspaceDraftRecovery:async()=>null,
  expectedOrigin='https://trelio.ru'}={}) => {
  const plan=await validateAssistantWorkspacePlan(raw,{expectedOrigin});
  const encryptedInspection=plan.localAction.operation==='inspect' && Boolean(plan.encryptedInspection);
  // The signed caller has 240s for the whole inspection. Stop local Git
  // work in time to remove its own staging directory. Individual HTTPS
  // requests still use the common, shorter response/body deadline.
  const materializationFailure=encryptedInspection?'ASSISTANT_WORKSPACE_INSPECTION_TIMED_OUT':'ASSISTANT_WORKSPACE_OPEN_TIMED_OUT';
  const materialization=plan.localAction.operation==='open'
    ?AbortSignal.timeout(ASSISTANT_WORKSPACE_MATERIALIZATION_MS)
    :encryptedInspection?AbortSignal.timeout(taskSkillExecutionTimeoutMs-30_000):undefined;
  return withProfile(async({identity,client,store,host,withSecretGenerationKey,selectCompanySecretContext,prepareWorkspaceRun})=>{
    const common=await loadCommon(),context=await loadContext();
    const {validateAssistantActivePass}=await import('./trelio-assistant-hook.mjs');
    const active=validateAssistantActivePass(await host.readActivePass(),identity);
    if(active.retiredReconcile){
      const {assertAssistantReconcileTool}=await import('./trelio-assistant-hook.mjs');
      assertAssistantReconcileTool('continue_assistant_workspace_action',plan.localAction);
    }
    if(active.retiredPass){
      const { assertAssistantRetiredPassTool }=await import('./trelio-assistant-hook.mjs');
      const { operation,parameters }=plan.localAction;
      assertAssistantRetiredPassTool(active.retiredPass,'continue_assistant_workspace_action',{
        operation,runIdentity:plan.runIdentity,parameters:operation==='open'?plan.runIdentity:parameters,
      });
    }
    if(plan.localAction.operation==='skill_run'||active.retiredScheduled||plan.scope.retiredScheduled){
      const {sameAssistantReconcile,sameAssistantScheduledLink}=await import('./trelio-assistant-hook.mjs');
      if(!sameAssistantReconcile(active.retiredReconcile,plan.scope.retiredReconcile)||!sameAssistantScheduledLink(active.retiredScheduled,plan.scope.retiredScheduled))fail('ASSISTANT_WORKSPACE_BINDING_CHANGED');
    }
    if(identity.origin!==expectedOrigin || identity.assistantId!==plan.scope.assistantUserId || identity.deviceId!==plan.scope.deviceId
      || ['companyId','taskId','passId'].some(key=>active[key]!==plan.scope[key]))fail('ASSISTANT_WORKSPACE_BINDING_CHANGED');
    // A profile HTTP read consumes its own observed one-use proof and native
    // canonical target/own-Run checks, even for local status or heartbeat.
    const token=await common.requireToken(identity.origin);
    const inspecting=plan.localAction.operation==='inspect';
    const skill=plan.localAction.operation==='skill_run';
    const runLifecycle=['open','status','heartbeat','checkpoint','finish','pause'].includes(plan.localAction.operation);
    const encryption=runLifecycle||['secret_skill_run','secret_browser_fill','secret_generate','secret_company_create','secret_input'].includes(plan.localAction.operation)?await prepareWorkspaceRun():null;
    if(plan.encryptedLifecycle && (!encryption || encryption.requestOrigin!==plan.encryptedLifecycle.requestOrigin
      || encryption.runtime.company.id!==plan.encryptedLifecycle.companyId))fail('ASSISTANT_WORKSPACE_BINDING_CHANGED');
    let nativeRunStatus, nativeRunSnapshot;
    if(!skill && !(inspecting && plan.encryptedInspection)){
      const response=await common.request(encryption?.requestOrigin??identity.origin,token,`/api/agent-workspaces/workspaces/${plan.runIdentity.workspaceId}/${inspecting?'read-snapshot':`runs/${plan.runIdentity.runId}`}`);
      const snapshot=encryption?await common.currentWorkspaceExecutionProfile().readWorkspaceJsonResponse(response)
        :JSON.parse((await common.readBoundedResponseBuffer(response,512*1024,inspecting?'Assistant accepted Workspace':'Assistant Run')).toString('utf8'));
      if(inspecting ? snapshot.workspace?.id!==plan.runIdentity.workspaceId || snapshot.workspace.scopeType!=='task'
        || snapshot.workspace.scopeKey!==`task:${plan.scope.taskId}`
        : snapshot.run?.id!==plan.runIdentity.runId || snapshot.run.workspaceId!==plan.runIdentity.workspaceId)fail('ASSISTANT_WORKSPACE_BINDING_CHANGED');
      if(plan.localAction.operation==='status')nativeRunStatus=assistantNativeRunStatus(snapshot.run);
      if(plan.localAction.operation==='open')nativeRunSnapshot=snapshot;
    }
    if(plan.localAction.operation==='open' || skill || plan.localAction.operation==='secret_skill_run') {
      const runtime=await store.get({origin:identity.origin,kind:'runtime',id:active.passId});
      const selected=plan.localAction.operation==='secret_skill_run'?plan.localAction.parameters.skill.runtimeSessionId:plan.localAction.parameters.runtimeSessionId;
      if(runtime?.ended || runtime?.state?.runtimeSessionId!==selected)fail('ASSISTANT_WORKSPACE_SESSION_REQUIRED');
    }
    const config=host.configurationDirectory??common.resolveWorkspaceBridgeConfigDirectory();
    if(!inspecting)await rejectLegacyAssistantTaskStorage(config,assistantPlanTaskScope(plan,expectedOrigin));
    // Signed skill commands use the same task-local cwd, but need no invented
    // Workspace/Run. Their native resolver repeats task admission before launch.
    let root=skill?assistantTaskStorageDirectory(config,assistantPlanTaskScope(plan,expectedOrigin))
      :inspecting?assistantWorkspaceRoot(config,plan,expectedOrigin):await resolveAssistantWorkspaceRoot(config,plan,expectedOrigin);
    let directory=path.join(root,'workspace');
    const pending=runLifecycle&&!active.retiredPass?await readDraftRecovery(identity,host,active):null;
    const interruptedFinish=pending?.finishPending===true;
    const portableFinish=pending?.portableFinish;
    const localDraftRecovery=pending?.localDraft;
    const retained=pending?.retainedHandoff;
    const retainedTaskHandoff=retained?{...retained.locators,handoffSha256:retained.handoffSha256,
      automaticFiles:retained.automaticFiles,replacements:retained.replacements}:undefined;
    if(retainedTaskHandoff&&!encryption)fail('ASSISTANT_WORKSPACE_OUTCOME_REVIEW_REQUIRED');
    if(interruptedFinish&&(pending.workspaceId!==plan.runIdentity.workspaceId||pending.runId!==plan.runIdentity.runId))
      fail('ASSISTANT_WORKSPACE_BINDING_CHANGED');
    // The common opener claims a new root itself. Precreating that final
    // --dir makes it look like an unrelated existing directory and correctly
    // trips its ownership guard. Prepare ONLY its private parent for open;
    // never weaken that guard or adopt an unrecognized existing folder.
    const opening=plan.localAction.operation==='open';
    // Lifecycle reads never create a checkout. An empty root left by status
    // would otherwise divert a later open into incomplete-root recovery.
    if(opening||skill)await common.ensurePrivateDirectory(opening?path.dirname(root):root);
    if(!inspecting && !skill && !opening) {
      // The server already verified this Run. A missing checkout and a base
      // still owned by an earlier Run of this Workspace are the same for
      // status. In both cases skip local Git entirely. All other operations
      // still require the exact opened pair before touching the checkout.
      let local;
      try{
        await common.assertPrivatePathKind(root,'directory');
        local=await context.readOpenedWorkspaceRunIdentity(directory,identity.origin);
      }catch(error){
        if(!nativeRunStatus||!['ENOENT','LOCAL_WORKSPACE_RUN_MISMATCH'].includes(error?.code))throw error;
      }
      if(local&&local.workspaceId!==plan.runIdentity.workspaceId)fail('ASSISTANT_WORKSPACE_BINDING_CHANGED');
      if(local?.runId!==plan.runIdentity.runId){
        if(!nativeRunStatus)fail('ASSISTANT_WORKSPACE_BINDING_CHANGED');
        return {schemaVersion:1,operation:'status',stdout:'',stderr:'',nativeRunStatus,localWorkspaceState:'unverified'};
      }
      if((pending?.namedArchive===true||portableFinish||localDraftRecovery)
        &&plan.localAction.operation==='status'&&nativeRunStatus?.status==='accepted'){
        // An accepted server revision can arrive before its local terminal
        // marker. Prove exact clean Git state without running a second finish
        // or pretending the enclosing task's WORK.md was accepted.
        return common.withWorkspaceFinishLock(plan.runIdentity.runId,async()=>{
          const metadata=await common.readAssistantWorkspaceRunMetadata(root);
          const head=(await common.runGit(['rev-parse','HEAD'],{cwd:directory})).stdout.trim();
          if(!(portableFinish?metadata.scopeType==='task'&&head===portableFinish.draftHead
            :localDraftRecovery?metadata.scopeType==='task'&&head!==localDraftRecovery.basis.anchorHead
              &&metadata.baseHead===localDraftRecovery.basis.baseHead:['project','company'].includes(metadata.scopeType))
            ||metadata.workspaceId!==plan.runIdentity.workspaceId
            ||metadata.runId!==plan.runIdentity.runId||metadata.company?.id!==plan.scope.companyId
            ||metadata.origin!==identity.origin||!sameLocalPath(metadata.workspaceDirectory??'',directory)
            ||metadata.candidateHead!==head||metadata.materializedHead!==head
            ||metadata.baseHead!==nativeRunStatus.baseHead||head!==nativeRunStatus.candidateHead
            ||await common.getGitStatus(directory,metadata.objects??[]))fail('ASSISTANT_WORKSPACE_OUTCOME_REVIEW_REQUIRED');
          return {schemaVersion:1,operation:'status',stderr:'',nativeRunStatus,stdout:JSON.stringify({...plan.runIdentity,
            baseHead:metadata.baseHead,candidateHead:head,terminalStatus:'accepted',dirty:false})};
        });
      }
    }
    if(plan.localAction.operation==='secret_company_create'||plan.localAction.operation==='secret_input'){
      const {handleAssistantCompanySecretCreation}=await import('./trelio-secret-generate.mjs');
      const result=await handleAssistantCompanySecretCreation({origin:encryption?.requestOrigin??identity.origin,token,input:plan.localAction.parameters,
        scope:{assistantUserId:identity.assistantId,deviceId:identity.deviceId,companyId:active.companyId,taskId:active.taskId},
        withGenerationKey:withSecretGenerationKey,companyEncryption:encryption,onContext:selectCompanySecretContext});
      return {schemaVersion:1,operation:plan.localAction.operation,stdout:JSON.stringify(result),stderr:''};
    }
    if(plan.localAction.operation==='secret_generate'){
      const {handleAssistantGeneratedPrivateSecret}=await import('./trelio-secret-generate.mjs');
      const result=await handleAssistantGeneratedPrivateSecret({origin:encryption?.requestOrigin??identity.origin,token,input:plan.localAction.parameters,
        scope:{assistantUserId:identity.assistantId,deviceId:identity.deviceId,companyId:active.companyId,taskId:active.taskId},
        withGenerationKey:withSecretGenerationKey});
      return {schemaVersion:1,operation:'secret_generate',stdout:JSON.stringify(result),stderr:''};
    }
    let recovery=null;
    const action=await(async()=>{
      const parameters={...plan.localAction.parameters,...(plan.localAction.operation==='open'?{directory:root}:{})};
      const handoff=plan.localAction.operation==='finish' || plan.localAction.operation==='checkpoint'
        && plan.localAction.parameters.type==='handoff';
      if(handoff){
        // A task pass can legitimately write an independently selected named
        // Workspace. Its target scope, not the enclosing pass, determines the
        // common handoff ABI: task Runs require no_status_change; named Runs
        // must omit taskOutcome. Read the exact native target under the SAME
        // own-Run/recipient profile rather than trusting a model/local hint.
        const response=await common.request(encryption?.requestOrigin??identity.origin,token,
          `/api/agent-workspaces/workspaces/${plan.runIdentity.workspaceId}`);
        const overview=encryption?await common.currentWorkspaceExecutionProfile().readWorkspaceJsonResponse(response)
          :JSON.parse((await common.readBoundedResponseBuffer(response,512*1024,'Assistant handoff Workspace')).toString('utf8'));
        const target=overview.workspace;
        if(target?.id!==plan.runIdentity.workspaceId || active.retiredReconcile&&target.scopeType!=='task' || !(target.scopeType==='task'
          ?target.scopeKey===`task:${plan.scope.taskId}`
          :['project','company'].includes(target.scopeType)&&target.scopeKey===`workspace:${plan.runIdentity.workspaceId}`)
          || overview.company?.id!==plan.scope.companyId)fail('ASSISTANT_WORKSPACE_BINDING_CHANGED');
        delete parameters.taskOutcome;
        if(target.scopeType==='task')parameters.taskOutcome='no_status_change';
      }
      // Ordinary draft/blocker continuity still carries no injected outcome.
      // Native ACL, own-Run lease, handoff validation and acceptance CAS remain
      // authoritative; this translation grants no task/status permission.
      return {...plan.localAction,parameters};
    })();
    let nativeReason,nativeHealthCause,nativeCommandPolicyCause,openFailure,nativeBrowserPreflight,taskSkillRead,taskSkillArtifact,taskDraftCheckpoint;
    try {
      const managedBrowserFill=action.operation==='secret_browser_fill'&&action.parameters.observation!==undefined;
      const dispatched=managedBrowserFill?{...action,parameters:{grantId:action.parameters.grantId}}:assistantSkillActionWithoutGuidePart(action);
      const result=await context.handleTrelioWorkspaceActionOperation(identity.origin,dispatched,{
      ...(managedBrowserFill?{managedBrowserFill:true}:{}),
      resolveRunRootDirectory:async()=>root,
      selectOpenRecovery:opening&&!interruptedFinish?async error=>{
        const d=error.details,base=assistantWorkspaceRoot(config,plan,expectedOrigin);
        if(!['TRELIO_WORKSPACE_LOCAL_RECOVERY_REQUIRED','TRELIO_WORKSPACE_DRAFT_RECOVERY_REQUIRED'].includes(error.code))return false;
        // Only a positive common LOCAL/DRAFT preflight can choose a new sibling.
        // No model path, foreign registry root, lease failure or missing source
        // metadata can enter this branch. Opening never copies/clears old work.
        if(d?.workspaceId!==plan.runIdentity.workspaceId
          ||(error.code==='TRELIO_WORKSPACE_LOCAL_RECOVERY_REQUIRED'?d.targetRunId:d.runId)!==plan.runIdentity.runId
          ||d.sourceFilesMustRemainUntouched!==true||!sameLocalPath(d.sourceDirectory,root)
          ||!sameLocalPath(d.sourceWorkspaceDirectory,directory)
          ||!sameLocalPath(d.suggestedDirectory,workspaceRecoveryDirectory(root,plan.runIdentity.workspaceId,plan.runIdentity.runId))
          ||!isAssistantWorkspaceRoot(d.suggestedDirectory,base))fail('ASSISTANT_WORKSPACE_BINDING_CHANGED');
        recovery={code:error.code,...d};root=d.suggestedDirectory;directory=path.join(root,'workspace');
        return true;
      }:undefined,
      runBridge:async(_origin,args,options)=>{
        if(options.cwd && path.resolve(options.cwd)!==directory)fail('ASSISTANT_WORKSPACE_BINDING_CHANGED');
        let stdout='',bytes=0;const write=process.stdout.write;
        const previousDirectory=process.cwd();
        process.stdout.write=function(chunk,encoding,callback){
          const part=Buffer.isBuffer(chunk)?chunk.toString('utf8'):String(chunk);bytes+=Buffer.byteLength(part);
          if(bytes>(skill?3:1)*1024*1024)fail('ASSISTANT_WORKSPACE_RESULT_INVALID');stdout+=part;
          const done=typeof encoding==='function'?encoding:callback;done?.();return true;
        };
        try {
          process.chdir(options.cwd??(inspecting?previousDirectory:opening?path.dirname(root):root));
          // The common CLI's `--` starts provider arguments. Keep host origin
          // before that boundary; appending it would mutate the provider's
          // command instead of selecting the authenticated native endpoint.
          const boundary=args.indexOf('--'),nativeArgs=[...args];
          nativeArgs.splice(boundary<0?args.length:boundary,0,'--origin',identity.origin);
          const guidePart=skill?assistantSkillGuidePart(action.parameters):undefined;
          if(interruptedFinish&&opening){
            // Take the same cross-process finish lock before inspecting the
            // candidate or claiming an expired lease. An old writer wins;
            // neither a stale status nor a model prompt can override it.
            await common.withWorkspaceFinishLock(plan.runIdentity.runId,async()=>{
              const {hasFinishRecoveryMarker}=await import('./trelio-workspace-finish-recovery.mjs');
              const metadata=await common.readAssistantWorkspaceRunMetadata(root);
              const local=await context.readOpenedWorkspaceRunIdentity(directory,identity.origin);
              const head=(await common.runGit(['rev-parse','HEAD'],{cwd:directory})).stdout.trim();
              if(local.workspaceId!==plan.runIdentity.workspaceId||local.runId!==plan.runIdentity.runId||local.terminalStatus
                ||metadata.company?.id!==plan.scope.companyId||metadata.origin!==identity.origin
                ||!sameLocalPath(metadata.workspaceDirectory??'',directory))
                fail('ASSISTANT_WORKSPACE_OUTCOME_REVIEW_REQUIRED');
              if(!localDraftRecovery&&(!hasFinishRecoveryMarker(metadata)||metadata.candidateHead!==head
                ||metadata.materializedHead!==head||metadata.baseHead===head
                ||!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(head)
                ||(!retainedTaskHandoff&&await common.getGitStatus(directory,metadata.objects??[]))))
                fail('ASSISTANT_WORKSPACE_OUTCOME_REVIEW_REQUIRED');
              if(localDraftRecovery){
                await common.verifyAssistantLocalDraft({metadata,...localDraftRecovery});
                const {basis}=localDraftRecovery;
                const draftHead=basis.checkpointId===null?null:basis.anchorHead;
                await common.runWorkspaceCommand(nativeArgs,{retainedAssistantFinish:{...plan.runIdentity,
                  baseHead:basis.baseHead,candidateHead:basis.anchorHead,draftHead,localDraftRecovery}});
                return;
              }
              if(retainedTaskHandoff){
                if(nativeRunSnapshot?.run?.status!=='expired'||nativeRunSnapshot.run.baseHead!==metadata.baseHead
                  ||nativeRunSnapshot.run.draftHead!==retainedTaskHandoff.draftHead||nativeRunSnapshot.run.candidateHead
                  ||nativeRunSnapshot.latestCheckpoint?.id!==retainedTaskHandoff.checkpointId)
                  fail('ASSISTANT_WORKSPACE_OUTCOME_REVIEW_REQUIRED');
                // The common opener loads and decrypts the exact checkpoint
                // before its claim. This outer read contains only locators.
              }
              if(portableFinish){
                // The final-draft receipt authorizes these exact bytes only.
                // The common opener also repeats this pre-claim check.
                await common.assertPortableAssistantFinish({metadata,snapshot:nativeRunSnapshot,
                  receipt:portableFinish,status:'expired'});
              }
              let draftHead;
              try{draftHead=await common.retainedAssistantFinishDraftHead(metadata,head);}
              catch{fail('ASSISTANT_WORKSPACE_OUTCOME_REVIEW_REQUIRED');}
              await common.runWorkspaceCommand(nativeArgs,{retainedAssistantFinish:{...plan.runIdentity,
                baseHead:metadata.baseHead,candidateHead:head,draftHead,retainedTaskHandoff,portableFinish}});
            });
          }else {
            const commandResult=await common.runWorkspaceCommand(nativeArgs,{
              assistantGuidePart:guidePart,assistantMaterializationSignal:materialization,
              retainedAssistantHandoff:pending?.namedArchive===true&&plan.localAction.operation==='finish',
              ...(plan.localAction.operation==='finish'&&retainedTaskHandoff?{retainedTaskHandoff}:{}),
              ...(plan.localAction.operation==='finish'&&portableFinish?{portableFinish}:{}),
              ...(plan.localAction.operation==='finish'&&localDraftRecovery?{localDraftRecovery}:{}),
              ...(opening&&typeof common.currentWorkspaceExecutionProfile==='function'&&common.currentWorkspaceExecutionProfile()?.kind==='digital_assistant'
                ?{assertAssistantMaterializationCurrent:async claimed=>{
                  materialization.throwIfAborted();
                  const response=await common.request(encryption?.requestOrigin??identity.origin,token,
                    `/api/agent-workspaces/workspaces/${plan.runIdentity.workspaceId}/runs/${plan.runIdentity.runId}`,{signal:materialization});
                  const latest=encryption?await common.currentWorkspaceExecutionProfile().readWorkspaceJsonResponse(response)
                    :JSON.parse((await common.readBoundedResponseBuffer(response,512*1024,'Assistant opened Run')).toString('utf8'));
                  const run=latest.run;
                  if(run?.id!==claimed.id||run.workspaceId!==claimed.workspaceId||run.status!=='running'
                    ||run.fencingToken!==claimed.fencingToken||run.leaseId!==claimed.leaseId
                    ||!(Date.parse(run.leaseExpiresAt)>Date.now()))fail('ASSISTANT_WORKSPACE_BINDING_CHANGED');
                }}:{}),
            });
            if(skill){
              taskSkillRead=commandResult?.taskSkillRead;
              taskSkillArtifact=commandResult?.taskSkillArtifact;
            }
            if(commandResult?.taskDraftCheckpoint!==undefined)
              taskDraftCheckpoint=assistantTaskDraftCheckpoint(commandResult.taskDraftCheckpoint,action);
          }
          return {stdout,stderr:''};
        }
        catch(error) {
          if(opening)openFailure=error?.workspaceOpenFailure;
          if(skill && browserProfileFailure(error)){
            // The common executor has already failed the provider invocation.
            // Send only the existing visual refusal through the validated
            // Workspace result channel. It carries no successful read/artifact
            // witness and the facade projects isError with shared recovery.
            return {stdout:JSON.stringify(visualStatus('error','profile_too_large')),stderr:''};
          }
          if(plan.localAction.operation==='secret_browser_fill' && isSecretBrowserPreflightRefusal(error)){
            // Carry the typed common refusal past the ordinary action wrapper.
            // Never recover this provenance from stderr or a provider result.
            nativeBrowserPreflight=error;
          }
          if(materialization?.aborted&&(error===materialization.reason||error?.cause===materialization.reason))
            nativeCommandPolicyCause=materializationFailure;
          // Reuse the ordinary in-process -> CLI error projection so common
          // lease/recovery and bounded HTTP classification remain identical.
          if(assistantHealthFailure(error))nativeHealthCause=error.code;
          // These are closed local policy outcomes, not provider stderr or an
          // HTTP diagnosis. Preserve them across the common CLI wrapper so a
          // missing provider opt-in is not reported as a transport outage.
          if(['ASSISTANT_CAPABILITY_UNAVAILABLE','ASSISTANT_SKILL_COMMAND_UNAVAILABLE','ASSISTANT_SKILL_COMMAND_POLICY_INVALID',
            'ASSISTANT_SKILL_COMMAND_DENIED','ASSISTANT_SKILL_GUIDE_INPUT_INVALID',
            'ASSISTANT_SKILL_GUIDE_RESULT_INVALID'].includes(error?.code))nativeCommandPolicyCause=error.code;
          if(interruptedFinish&&['ASSISTANT_WORKSPACE_OUTCOME_REVIEW_REQUIRED',
            'TRELIO_WORKSPACE_FINISH_IN_PROGRESS'].includes(error?.code))nativeCommandPolicyCause=error.code;
          if(error?.code==='TRELIO_RUNTIME_HOOK_REQUIRED' && ['missing','invalid','expired','replayed'].includes(error.payload?.reason))nativeReason=error.payload.reason;
          throw Object.assign(error,{stderr:'Ошибка: '+common.formatBridgeCommandError(error,args[0])});
        }
        finally {process.stdout.write=write;process.chdir(previousDirectory);}
      },
    });
      // Preserve the common bounded evidence for semantic reconciliation in
      // this SAME chat. It stays local, not in HTTP/SQLite or a second journal.
      // A fresh open is not saved material and never completes the task.
      const skillBinding={scope:plan.scope,parameters:plan.localAction.parameters,stdout:result.stdout};
      const skillRead=skill&&bindAssistantTaskSkillRead(taskSkillRead,skillBinding);
      const skillArtifact=skill&&bindAssistantTaskSkillArtifact(taskSkillArtifact,skillBinding);
      return recovery?{...result,stdout:result.stdout+'\n'+JSON.stringify({assistantLocalRecovery:recovery})+'\n'}
        :nativeRunStatus?{...result,nativeRunStatus}
        :skillRead?{...result,taskSkillRead:skillRead}
        :skillArtifact?{...result,taskSkillArtifact:skillArtifact}
        :taskDraftCheckpoint?{...result,taskDraftCheckpoint}:result;
    } catch(error) {
      if(materialization?.aborted && (error===materialization.reason || error?.cause===materialization.reason))
        fail(materializationFailure);
      if(nativeBrowserPreflight)throw nativeBrowserPreflight;
      // The common bridge already classifies local errors. HTTP is only
      // one possible cause. Keep its explicit refusal first, then use the
      // bridge's own closed local category, never command output or prose.
      const local=opening?error?.diagnosticCode:undefined;
      const diagnostic=error?.details?.http?.failureCode ?? (openFailure&&
        ['TRELIO_WORKSPACE_ACTION_FAILED','TRELIO_WORKSPACE_CHILD_PROCESS_FAILED'].includes(local)?openFailure:local);
      if(error?.code==='TRELIO_WORKSPACE_ACTION_FAILED' && typeof diagnostic==='string')error.code=diagnostic;
      if(nativeHealthCause)error.code=nativeHealthCause;
      if(nativeCommandPolicyCause)error.code=nativeCommandPolicyCause;
      if(error?.code==='TRELIO_RUNTIME_HOOK_REQUIRED' && nativeReason)error.reason=nativeReason;
      throw error;
    }
  },{signal:materialization,encryptedInspection:plan.encryptedInspection??null,
    ...(plan.localAction.operation==='skill_run'||plan.encryptedInspection?{taskSkillExecution:true}:{}),
    workspaceRun:['open','status','heartbeat','checkpoint','finish','pause'].includes(plan.localAction.operation)?plan.runIdentity:null,
    secretBrowserFill:plan.localAction.operation==='secret_browser_fill'
    ? {grantId:plan.localAction.parameters.grantId,...plan.runIdentity,
      ...(plan.localAction.parameters.observation?{observation:plan.localAction.parameters.observation,
        observedFrameSha256:plan.localAction.parameters.observedFrameSha256}:{})}:null,
    secretSkill:plan.localAction.operation==='secret_skill_run'
      ? {...plan.localAction.parameters,...plan.runIdentity}:null,
    secretGeneration:['secret_generate','secret_company_create','secret_input'].includes(plan.localAction.operation)?{...plan.localAction.parameters,workspaceId:plan.runIdentity.workspaceId}:null});
};

export const runAssistantWorkspaceWorker = async ({input=process.stdin,output=process.stdout,executePlan=executeAssistantWorkspacePlan}={}) => {
  let bytes=0;const chunks=[];
  for await(const chunk of input){const part=Buffer.from(chunk);bytes+=part.length;if(bytes>131072)fail('ASSISTANT_WORKSPACE_PLAN_INVALID');chunks.push(part);}
  let plan;
  try {
    plan=JSON.parse(Buffer.concat(chunks).toString('utf8'));
    output.write(JSON.stringify(await executePlan(plan))+'\n');
  }
  catch(error) {
    // The ordinary dispatcher has already projected typed HTTP/recovery errors.
    // Never return a native exception/cause/stack, arbitrary stderr or a private
    // store failure. Preserve just its closed code for explicit recovery.
    if(plan?.localAction?.operation==='secret_browser_fill' && isSecretBrowserPreflightRefusal(error)){
      process.stderr.write(JSON.stringify({code:secretBrowserPreflightFailure,reasonCode:error.reasonCode})+'\n');
      process.exitCode=1;
      return;
    }
    const {bridgeHttpDiagnosticCode}=await import('./trelio-bridge-http-diagnostics.mjs');
    const code=assistantHealthFailure(error)?error.code:Number.isInteger(error?.statusCode)?bridgeHttpDiagnosticCode(error.statusCode,error.code)
      : /^(?:ASSISTANT_|TRELIO_|LOCAL_WORKSPACE_|RUN_|LEASE_|STALE_)[A-Z_]{1,100}$/u.test(error?.code??'')?error.code:'ASSISTANT_WORKSPACE_EXECUTION_FAILED';
    const reason=error?.reason??error?.payload?.reason;
    process.stderr.write(JSON.stringify({code,...(code==='TRELIO_RUNTIME_HOOK_REQUIRED' && ['missing','invalid','expired','replayed'].includes(reason)?{reason}:{})})+'\n');process.exitCode=1;
  }
};

if (isDirectModuleInvocation(import.meta.url)) {
  runAssistantEntry(process.argv.slice(2)).catch(error => {
    if (process.argv[2] === 'hook') {
      // Preserve the common JSON-deny/exit-0 contract across Windows shells.
      // Broken input cannot silently turn a protected hook into permission.
      process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse',
        permissionDecision: 'deny', permissionDecisionReason: 'ASSISTANT_HOOK_UNAVAILABLE' } }) + '\n');
    } else {
      process.stderr.write((process.argv[2]?.startsWith('background-') ? safeError(error) : 'ASSISTANT_ENTRY_UNAVAILABLE') + '\n');
      process.exitCode = 1;
    }
  });
}
