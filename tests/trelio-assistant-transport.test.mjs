import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID, randomBytes, generateKeyPairSync, verify, webcrypto, createHash, createPublicKey } from 'node:crypto';
import fs from 'node:fs/promises';
import { createAssistantHttp, createAssistantDeviceClient, createAssistantPairingClient, AssistantTransportError, createAssistantMcpClient, assistantModelInputSchema, prepareAssistantCompanyEncryption, validateAssistantEncryptedTaskRead, materializeAssistantEncryptedTask, withAssistantManagedContentArguments, validateAssistantNativeInputShape, createAssistantCompanyReadPacer } from '../host-runtime/scripts/trelio-assistant-transport.mjs';
import { buildAgentDeviceRegistrationRecord, verifyCompanyEncryptionRecord, hpkeSeal, encryptCompanyPayload, buildCompanyEncryptedTextMarker, canonicalJson,
  encryptFileToCompanyContainer, decryptCompanyPayload, unlockRememberedAgentEncryptionDevice } from '../host-runtime/scripts/trelio-company-encryption.mjs';

const memoryStore = () => {
  const values=new Map(); const key=input=>JSON.stringify(input);
  return { get:async input=>structuredClone(values.get(key(input))??null),
    put:async(input,value)=>values.set(key(input),structuredClone(value)),remove:async input=>values.delete(key(input)) };
};

test('assistant file commands keep authority read-only and never overwrite a stale file or linked path',async t=>{
 const {executeAssistantRunFileCommand,parseAssistantRunFileCommand}=await import('../host-runtime/scripts/trelio-workspace-files.mjs');
 const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'trelio-assistant-files-')));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 await fs.mkdir(path.join(root,'workspace'));await fs.mkdir(path.join(root,'context'));
 const pinned='a'.repeat(7999)+'😀'+'end';
 await fs.writeFile(path.join(root,'context','agent-instructions.md'),pinned);
 const assertCurrent=async()=>{};
 const invoke=input=>executeAssistantRunFileCommand({root,input,assertCurrent});
 const read={action:'read',source:'authority',path:'agent-instructions.md'};
 const first=await invoke(read);
 assert.equal(first.nextOffset,7999);
 const second=await invoke({...read,offset:first.nextOffset});
 assert.equal(first.text+second.text,pinned);assert.equal(first.sha256,second.sha256);
 for(const bad of ['../context/user-profile.md','.git/config','AGENTS.md','agents.md','C:/x','result.md:secret','folder/COM1.txt','folder/a.']){
  assert.throws(()=>parseAssistantRunFileCommand({action:'read',path:bad}),{code:'ASSISTANT_WORKSPACE_FILE_INPUT_INVALID'});
 }
 assert.throws(()=>parseAssistantRunFileCommand({action:'replace',source:'authority',path:'agent-instructions.md',expectedSha256:null,text:'test'}),
  {code:'ASSISTANT_WORKSPACE_FILE_INPUT_INVALID'});
 const replace={action:'replace',path:'work/result.md',expectedSha256:null,text:'initial'};
 const initial=await invoke(replace);
 await assert.rejects(invoke({...replace,text:'stale'}),{code:'ASSISTANT_WORKSPACE_FILE_CHANGED'});
 const changed=await invoke({...replace,expectedSha256:initial.sha256,text:'verified'});
 const stored=await invoke({action:'read',path:replace.path});
 assert.equal(stored.text,'verified');assert.equal(stored.sha256,changed.sha256);
 await fs.link(path.join(root,'workspace',replace.path),path.join(root,'workspace','linked.md'));
 await assert.rejects(invoke({action:'read',path:'linked.md'}),{code:'ASSISTANT_WORKSPACE_FILE_UNSAFE'});
 assert.deepEqual((await invoke({action:'list'})).entries.map(entry=>entry.name),['linked.md','work']);
});

test('assistant signed guide pages never use provider paths as file authority',async()=>{
 const {assistantSkillGuidePage}=await import('../host-runtime/scripts/trelio-workspace.mjs');
 const runtimeDirectory=path.resolve('synthetic-signed-skill');
 const files=['scripts/instruction-guides/part-01.md','scripts/instruction-guides/part-02.md']
  .map((file,index)=>({path:file,bytes:Buffer.from(`Signed part ${index}\n`)}));
 const guides=files.map(file=>({path:path.join(runtimeDirectory,file.path),sizeBytes:file.bytes.length,
  sha256:createHash('sha256').update(file.bytes).digest('hex')}));
 const page=(rows,part=0)=>assistantSkillGuidePage({stdout:JSON.stringify({schemaVersion:1,requiredBeforeWork:'all_in_order',guides:rows}),
  runtimeDirectory,parsedPackage:{files},part});
 assert.equal(page(guides).text,'Signed part 0\n');assert.equal(page(guides).nextGuidePart,1);
 assert.equal(page(guides,1).nextGuidePart,null);
 for(const rows of [[{...guides[0],path:path.join(runtimeDirectory,'..','outside.md')}],
   [{...guides[0],sha256:'0'.repeat(64)}],[guides[0],guides[0]]]){
  assert.throws(()=>page(rows),{code:'ASSISTANT_SKILL_GUIDE_RESULT_INVALID'});
 }
});

test('assistant guides default to inline part zero and retain canonical account selection',async()=>{
 const {assistantSkillGuideSelection}=await import('../host-runtime/scripts/trelio-workspace.mjs');
 const account=randomUUID();
 for(const args of [['guides'],['guides','--local-account',account],['--local-account',account,'guides']]){
  assert.equal(assistantSkillGuideSelection(args),0);
  assert.equal(assistantSkillGuideSelection(args,3),3);
 }
 assert.equal(assistantSkillGuideSelection(['account','list']),undefined);
 assert.equal(assistantSkillGuideSelection(['read','--local-account',account]),undefined);
 for(const args of [['read'],['guides','extra'],['guides','--file','/private/other']]){
  assert.throws(()=>assistantSkillGuideSelection(args,0),{code:'ASSISTANT_SKILL_GUIDE_INPUT_INVALID'});
 }
 for(const part of [-1,64,0.5,'0',null]){
  assert.throws(()=>assistantSkillGuideSelection(['guides'],part),{code:'ASSISTANT_SKILL_GUIDE_INPUT_INVALID'});
 }
 for(const args of [['guides','--local-account','bad'],['guides',`--local-account=${account}`],
   ['guides','--local-account',account,'--local-account',account]]){
  assert.throws(()=>assistantSkillGuideSelection(args),{code:'ACCOUNT_SELECTOR_INVALID'});
 }
});

test('assistant file transport sends only structural Run admission and excludes intake execution',async()=>{
 const origin='https://files.test',assistantId=randomUUID(),deviceId=randomUUID(),store=memoryStore();
 const taskPass={companyId:randomUUID(),taskId:randomUUID(),passId:randomUUID()};
 const runIdentity={workspaceId:randomUUID(),runId:randomUUID()},runtimeSessionProof={runtimeSessionId:randomUUID()};
 const args={runIdentity,taskPass,runtimeSessionProof,command:{action:'replace',path:'PRIVATE_FILENAME.md',
  expectedSha256:null,text:'PRIVATE_DRAFT_TEXT'}};
 const modelSchema={type:'object',properties:{runIdentity:{type:'object'},command:{}},required:['runIdentity','command'],additionalProperties:false};
 const admission={type:'object',properties:{runIdentity:{type:'object'},localFileAction:{const:true},taskPass:{},runtimeSessionProof:{}},additionalProperties:false};
 const wire={type:'object',anyOf:[modelSchema,admission]};
 const name='use_assistant_workspace_files';let calls=0,materializations=0,pass=null;
 await store.put({origin,kind:'device',id:assistantId},{assistantId,deviceId,credential:`tda_${'a'.repeat(43)}`,expiresAt:1});
 const client=createAssistantMcpClient({origin,assistantId,deviceId,store,readActivePass:async()=>pass,
  materializeWorkspaceFiles:async request=>{materializations++;assert.deepEqual(request.arguments,args);return {content:[],structuredContent:{state:'draft_updated'}};},
  httpRequest:async ({config,payload,method})=>{
   const reply=result=>({sessionId:'fixture',message:{jsonrpc:'2.0',id:payload?.id,result}});
   if(method==='DELETE'||payload.method==='notifications/initialized')return reply({});
   if(payload.method==='initialize')return reply({protocolVersion:'2025-06-18'});
   if(payload.method==='tools/list')return reply({tools:[{name,description:'Native fixture',inputSchema:wire}]});
   assert.equal(config.headers['x-trelio-assistant-capability-profile'],'source_intake');
   assert.deepEqual(payload.params.arguments,{runIdentity,taskPass,runtimeSessionProof,localFileAction:true});
   assert.doesNotMatch(JSON.stringify(payload),/PRIVATE_FILENAME|PRIVATE_DRAFT_TEXT|expectedSha256/u);
   calls++;return reply({content:[],structuredContent:{kind:'assistant_workspace_files'}});
  }});
 assert.doesNotMatch(JSON.stringify(assistantModelInputSchema(wire)),/localFileAction|runtimeSessionProof|taskPass/u);
 assert.equal((await client.callTool(name,args)).structuredContent.state,'draft_updated');
 await assert.rejects(client.callTool(name,{...args,localFileAction:true}),/INPUT_INVALID/);
 await assert.rejects(client.callTool(name,{...args,command:{...args.command,path:'../outside.md'}}),/INPUT_INVALID/);
 pass={kind:'source_intake',intakeKind:'owner_question'};
 await assert.rejects(client.callTool(name,args),/CAPABILITY_UNAVAILABLE/);
 assert.equal(calls,1);assert.equal(materializations,1);
});

for(const mode of ['task','owner','legacy_owner'])test(`managed browser sends only structural admission and never replays an unknown local command (${mode})`,async()=>{
 const origin='https://assistant.test',assistantId=randomUUID(),deviceId=randomUUID(),store=memoryStore();
 const credential=`tda_${'b'.repeat(43)}`,taskPass={companyId:randomUUID(),taskId:randomUUID(),passId:randomUUID()},runtimeSessionProof={runtimeSessionId:randomUUID()};
 await store.put({origin,kind:'device',id:assistantId},{assistantId,deviceId,credential,expiresAt:1});
 const scope=mode==='task'?{taskPass}:{intakePass:{companyId:taskPass.companyId,sourceId:randomUUID(),intakeId:randomUUID()}};
 const supported=mode==='legacy_owner'?{}:{ownerInputVersion:1};
 const negotiated=mode==='owner'?supported:{};
 const args={siteOrigin:'https://private.example',command:{operation:'type-text',args:{frameId:'synthetic',text:'PRIVATE_INPUT'}},...scope,runtimeSessionProof};
 let admissions=0,executions=0,unknown=false,changedContract=false,nativeAdmissionAt;
 const canonical={type:'object',properties:{siteOrigin:{type:'string'},command:{type:'object'},taskPass:{},intakePass:{},runtimeSessionProof:{}},required:['siteOrigin','command'],additionalProperties:false};
 const wire={type:'object',anyOf:[canonical,{type:'object',properties:{localBrowserAction:{const:true},taskPass:{},intakePass:{},runtimeSessionProof:{}},additionalProperties:false}]};
 const httpRequest=async input=>{
  const response=result=>({sessionId:'fixture',message:{jsonrpc:'2.0',id:input.payload?.id,result}});
  if(input.method==='DELETE')return response({});
  if(input.payload.method==='initialize')return response({protocolVersion:'2025-06-18'});
  if(input.payload.method==='notifications/initialized')return response({});
  if(input.payload.method==='tools/list')return response({tools:['get_assistant_status','get_assistant_intake_context','resolve_assistant_intake','use_assistant_browser'].map(name=>({name,description:'Live browser schema',inputSchema:name==='use_assistant_browser'?wire:{type:'object',properties:{}}}))});
  if(input.payload.params.name==='get_trelio_tool_contract'){
   assert.deepEqual(input.payload.params.arguments,{name:'use_assistant_browser'});
   assert.equal(input.config.headers['x-trelio-assistant-capability-profile'],'source_intake');
   const schema=changedContract?{...canonical,properties:{...canonical.properties,command:{type:'object',properties:{operation:{const:'navigate'}}}}}:canonical;
   const full={schemaVersion:1,name:'use_assistant_browser',inputSchema:schema,...supported};
   // The installed host must use the advertised extension also for private
   // call validation. A legacy host still sees its narrower public schema.
   if(mode==='task')return response({content:[],
    structuredContent:{...full,inputSchema:{...canonical,properties:{...canonical.properties,command:{const:null}}}},
    _meta:{'trelio/assistant-browser-files-v1':full}});
   return response({content:[],structuredContent:full});
  }
  nativeAdmissionAt=performance.now();
  admissions++;assert.deepEqual(input.payload.params.arguments,{localBrowserAction:true,...scope,runtimeSessionProof,...negotiated});
  assert.doesNotMatch(JSON.stringify(input.payload),/PRIVATE_INPUT|private\.example|frameId|type-text/u);
  return response({content:[{type:'text',text:'Native structural receipt'}],structuredContent:{kind:'assistant_browser'}});
 };
 const options={origin,assistantId,deviceId,store,httpRequest};
 const closed=createAssistantMcpClient(options);
 assert.ok(!(await closed.listTools()).some(tool=>tool.name==='use_assistant_browser'));
 await assert.rejects(closed.callTool('use_assistant_browser',args),/CAPABILITY_UNAVAILABLE/);assert.equal(admissions,0);
 const delivered={content:[{type:'image',mimeType:'image/png',data:'synthetic'}]};
 const client=createAssistantMcpClient({...options,materializeBrowser:async request=>{
  executions++;assert.deepEqual(request.arguments,args);assert.equal(request.ownerInputVersion,negotiated.ownerInputVersion);
  assert.ok(Number.isFinite(request.admissionStartedAt)&&request.admissionStartedAt<=nativeAdmissionAt,
   'the trusted local deadline begins before native HTTP, never at callback arrival');
  if(unknown)throw new AssistantTransportError('ASSISTANT_BROWSER_OUTCOME_UNKNOWN');return delivered;
 }});
 const tool=(await client.listTools()).find(tool=>tool.name==='use_assistant_browser');
 assert.ok(tool);assert.doesNotMatch(JSON.stringify(tool.inputSchema),/localBrowserAction|taskPass|intakePass|runtimeSessionProof|ownerInputVersion/u);
 assert.deepEqual(await client.callTool('use_assistant_browser',args),delivered);
 changedContract=true;await assert.rejects(client.callTool('use_assistant_browser',args),/INPUT_INVALID/);
 assert.equal(admissions,1,'a changed live command schema refuses before its native one-use admission');changedContract=false;
 await assert.rejects(client.callTool('use_assistant_browser',{...args,localBrowserAction:true}),/INPUT_INVALID/);
 unknown=true;await assert.rejects(client.callTool('use_assistant_browser',args),/OUTCOME_UNKNOWN/);
 assert.equal(admissions,2);assert.equal(executions,2,'an unknown action never earns an automatic second attempt');
});

test('exact browser schema read is content-free metadata without a Workspace or company-content preparation',async()=>{
 const {withAssistantCompanyContentArguments}=await import('../host-runtime/scripts/trelio-assistant-entry.mjs');
 let sent;
 await withAssistantCompanyContentArguments({name:'get_trelio_tool_contract',args:{name:'use_assistant_browser',taskPass:{},runtimeSessionProof:{} }},
  value=>{sent=value;return {content:[]};},{withProfile:()=>assert.fail('browser schema metadata must not construct a writable profile')});
 assert.deepEqual(sent,{name:'use_assistant_browser'});
});

test('the exact Workspace command contract crosses company discovery without granting file execution',async()=>{
 const {withAssistantEncryptedWorkspaceArguments}=await import('../host-runtime/scripts/trelio-assistant-entry.mjs');
 const origin='https://workspace-contract.test',assistantId=randomUUID(),deviceId=randomUUID(),store=memoryStore();
 await store.put({origin,kind:'device',id:assistantId},{assistantId,deviceId,credential:`tda_${'e'.repeat(43)}`,expiresAt:1});
 const name='use_assistant_workspace_files',method='get_trelio_tool_contract';
 const contract={schemaVersion:1,name,inputSchema:{type:'object',properties:{command:{type:'object'}}}};
 const calls=[];
 const client=createAssistantMcpClient({origin,assistantId,deviceId,store,presentationProfile:'company_context',
  materializeWorkspaceFiles:()=>assert.fail('metadata must not materialize a Run'),
  withWorkspaceArguments:(request,send)=>withAssistantEncryptedWorkspaceArguments(request,send,{
   companyContextRead:true,withProfile:()=>assert.fail('metadata must not open a writable profile'),
   withManagedContent:()=>assert.fail('metadata must not stage managed content'),
  }),
  httpRequest:async input=>{
   const view=input.config.headers['x-trelio-assistant-capability-profile'];
   assert.equal(view,'company_context');
   const response=result=>({sessionId:'workspace-contract',message:{jsonrpc:'2.0',id:input.payload?.id,result}});
   if(input.method==='DELETE'||input.payload.method==='notifications/initialized')return response({});
   if(input.payload.method==='initialize')return response({protocolVersion:'2025-06-18'});
   if(input.payload.method==='tools/list')return response({tools:[{name:method,description:'Native contract metadata',
    inputSchema:{type:'object',properties:{name:{anyOf:[{enum:['get_task']},{const:name}]}},required:['name'],additionalProperties:false}}]});
   calls.push(input.payload.params);
   return response({content:[],structuredContent:contract,_meta:{'trelio/assistant-browser-files-v1':{...contract,description:'local import_download'}}});
  }});
 const result=await client.callTool(method,{name,taskPass:{passId:randomUUID()},runtimeSessionProof:{runtimeSessionId:randomUUID()}});
 assert.deepEqual(result.structuredContent,{...contract,description:'local import_download'});
 assert.deepEqual(JSON.parse(result.content[0].text),result.structuredContent);
 await assert.rejects(client.callTool(method,{name:'private company prose'}),{code:'ASSISTANT_MCP_INPUT_INVALID'});
 await assert.rejects(client.callTool(method,{name,text:'private company prose'}),{code:'ASSISTANT_MCP_INPUT_INVALID'});
 await assert.rejects(client.callTool(name,{command:{action:'read',path:'WORK.md'}}),{code:'ASSISTANT_CAPABILITY_UNAVAILABLE'});
 assert.deepEqual(calls,[{name:method,arguments:{name}}],'only the fixed schema locator may reach native HTTP');

 await assert.rejects(withAssistantEncryptedWorkspaceArguments({name:method,args:{name}},
  ()=>assert.fail('a non-company route cannot send this locator')),{code:'ASSISTANT_MCP_INPUT_INVALID'});
});

test('only a confirmed native outcome requests browser cleanup; cleanup failure never replays or masks completion',async()=>{
 const origin='https://cleanup.test',assistantId=randomUUID(),deviceId=randomUUID(),store=memoryStore();
 await store.put({origin,kind:'device',id:assistantId},{assistantId,deviceId,credential:`tda_${'c'.repeat(43)}`,expiresAt:1});
 let state='pending',cleanups=0,calls=0,cleanupCode;
 const httpRequest=async input=>{
  const response=result=>({sessionId:'fixture',message:{jsonrpc:'2.0',id:input.payload?.id,result}});
  if(input.method==='DELETE'||input.payload.method==='notifications/initialized')return response({});
  if(input.payload.method==='initialize')return response({protocolVersion:'2025-06-18'});
  if(input.payload.method==='tools/list')return response({tools:['get_assistant_status','complete_assistant_pass'].map(name=>({name,description:'Native outcome',inputSchema:{type:'object',properties:{taskPass:{},runtimeSessionProof:{}}}}))});
  calls++;return response({content:[{type:'text',text:'Native outcome'}],structuredContent:{state,receiptId:randomUUID()}});
 };
 const client=createAssistantMcpClient({origin,assistantId,deviceId,store,httpRequest,onBrowserScopeSettled:async()=>{
  cleanups++;throw Object.assign(Error('PRIVATE_CLEANUP_DETAIL'),{code:cleanupCode});
 }});
 await client.callTool('complete_assistant_pass',{});assert.equal(cleanups,0);
 state='confirmed';const result=await client.callTool('complete_assistant_pass',{});
 assert.equal(cleanups,1);assert.equal(calls,2);assert.equal(result.isError,undefined);assert.equal(result.structuredContent.state,'confirmed');
 assert.match(JSON.stringify(result.content),/native outcome is committed/);
 assert.doesNotMatch(JSON.stringify(result),/PRIVATE_CLEANUP_DETAIL/);
 for(cleanupCode of ['VISUAL_PROFILE_TOO_LARGE','VISUAL_PROFILE_SAVE_FAILED']){
  const completed=await client.callTool('complete_assistant_pass',{});
  assert.equal(completed.isError,undefined);
  assert.equal(completed.structuredContent.state,'confirmed');
  assert.equal(completed.content[0].text,'Native outcome');
  const warning=completed.content[1].text;
  assert.match(warning,/Не повторяйте действие/);
  assert.match(warning,/Сохранить изменения профиля браузера не удалось/);
  assert.equal(warning.includes('64 МиБ'),cleanupCode==='VISUAL_PROFILE_TOO_LARGE');
  assert.doesNotMatch(JSON.stringify(completed),/PRIVATE_CLEANUP_DETAIL|idle timeout/);
 }
 assert.equal(cleanups,3);
 assert.equal(calls,4);
});

test('a failed browser save remains visible after the final local intake receipt is prepared',async()=>{
 const origin='https://cleanup.test',assistantId=randomUUID(),deviceId=randomUUID(),store=memoryStore();
 await store.put({origin,kind:'device',id:assistantId},{assistantId,deviceId,credential:`tda_${'c'.repeat(43)}`,expiresAt:1});
 for(const [callback,args,state] of [
  ['materializeSourceReply',{decision:'reply_owner'},'reply_pending'],
  ['materializeSourceUnsubscribe',{decision:'ignore',unsubscribeEventIds:[randomUUID()]},'ignored'],
 ]){
  const receiptId=randomUUID();
  const finalReceipt={receiptId,state:state==='reply_pending'?'replied':state};
  const events=[];
  const client=createAssistantMcpClient({origin,assistantId,deviceId,store,readActivePass:async()=>({kind:'source_intake'}),
   httpRequest:async input=>{
    const response=result=>({sessionId:'fixture',message:{jsonrpc:'2.0',id:input.payload?.id,result}});
    if(input.method==='DELETE'||input.payload.method==='notifications/initialized')return response({});
    if(input.payload.method==='initialize')return response({protocolVersion:'2025-06-18'});
    if(input.payload.method==='tools/list')return response({tools:[{name:'resolve_assistant_intake',description:'Native intake',inputSchema:{type:'object'}}]});
    events.push('native');
    return response({content:[],structuredContent:{receiptId,state}});
   },
   onBrowserScopeSettled:async()=>{
    events.push('close');
    throw Object.assign(Error('PRIVATE_SAVE_DETAIL'),{code:'VISUAL_PROFILE_TOO_LARGE'});
   },
   [callback]:async({result})=>{
    events.push(callback);
    assert.deepEqual(result.content,[]);
    return {content:[{type:'text',text:'Local outcome'}],structuredContent:finalReceipt};
   }});
  const result=await client.callTool('resolve_assistant_intake',args);
  assert.deepEqual(events,['native','close',callback]);
  assert.deepEqual(result.structuredContent,finalReceipt);
  assert.equal(result.isError,undefined);
  assert.equal(result.content[0].text,'Local outcome');
  assert.match(result.content[1].text,/64 МиБ/);
  assert.doesNotMatch(JSON.stringify(result),/PRIVATE_SAVE_DETAIL|idle timeout/);
 }
});

test('a task imports the original file and the exact displayed frame into its open Run',async t=>{
 const {materializeAssistantBrowser}=await import('../host-runtime/scripts/trelio-assistant-entry.mjs');
 const {visualFrame,visualStatus,visualMcpResult,BROWSER_FILE_KIND}=await import('../host-runtime/scripts/trelio-visual-result.mjs');
 const {resolveAssistantDownload}=await import('../host-runtime/scripts/trelio-local-attachments.mjs');
 const {readAssistantDownloadBytes,executeAssistantRunFileCommand}=await import('../host-runtime/scripts/trelio-workspace-files.mjs');
 const {syntheticPng}=await import('./fixtures/visual-test-png.mjs');
 const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'assistant-browser-files-')));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const identity={origin:'https://assistant.test',assistantId:randomUUID(),deviceId:randomUUID()};
 const pass={schemaVersion:1,assistantId:identity.assistantId,deviceId:identity.deviceId,companyId:randomUUID(),
  taskId:randomUUID(),passId:randomUUID(),deliveryId:randomUUID(),threadId:randomUUID(),bindingId:randomUUID(),bindingRevision:0};
 const runtimeSessionId=randomUUID(),memberId=randomUUID(),sessionId=randomUUID(),store=memoryStore();
 const host={configurationDirectory:root,readActivePass:async()=>pass};
 await store.put({origin:identity.origin,kind:'runtime',id:pass.passId},{threadId:pass.threadId,state:{runtimeSessionId,
  expiresAt:new Date(Date.now()+3600000).toISOString()}});
 const grant={schemaVersion:1,kind:'assistant_browser',companyId:pass.companyId,memberId,scopeId:pass.passId,
  runtimeSessionId,assistantUserId:identity.assistantId,deviceId:identity.deviceId,readOnly:false,expiresAt:new Date(Date.now()+5000).toISOString()};
 const view=(command,run)=>materializeAssistantBrowser({identity,host,store,result:{structuredContent:grant},admissionStartedAt:performance.now(),
  arguments:{siteOrigin:'https://example.test',command,runtimeSessionProof:{runtimeSessionId}},run});
 const png=syntheticPng(320,240),frame=visualFrame({sessionId,png,width:320,height:240,
  scroll:{up:false,down:false,left:false,right:false}});
 const screen=await view({operation:'screenshot',args:{retainFile:true}},async options=>{
  assert.deepEqual(options.args,{});return frame;
 });
 // This exact envelope can pass even the already-running previous facade.
 assert.deepEqual(screen,visualMcpResult(frame));
 const input={frameId:frame.frameId,x:16,y:20};
 const original=Buffer.from('original fixture file');const filePath=path.join(root,'original.txt');
 await fs.writeFile(filePath,original,{mode:0o600});
 const originalSha=createHash('sha256').update(original).digest('hex');
 const downloaded=await view({operation:'download-attachment',args:input},async options=>{
  assert.equal(options.attachmentDownloads,true);assert.deepEqual(options.attachmentFilePolicy,{origins:[]});
  assert.equal(options.operation,'download-attachment');assert.deepEqual(options.args,input);
  return {kind:BROWSER_FILE_KIND,state:'ready',reason:'none',sessionId,filePath,mimeType:'text/plain',sizeBytes:original.length,
   sha256:originalSha,expiresAt:Date.now()+3600000};
 });
 assert.doesNotMatch(JSON.stringify(downloaded),/original\.txt|filePath|original fixture/);
 const protectedFrame=visualStatus('manual_input_required','manual_control_active');
 const unavailable=await view({operation:'screenshot',args:{retainFile:true}},async()=>protectedFrame);
 assert.deepEqual(unavailable,visualMcpResult(protectedFrame));
 const received=downloaded.structuredContent.downloadReceipt;
 const cache=path.join(root,'assistant-browser-downloads');
 const assistantScope=JSON.stringify([identity.origin,identity.assistantId,identity.deviceId,pass.companyId,pass.taskId,pass.passId]);
 const resolve=downloadId=>resolveAssistantDownload({root:cache,downloadId,assistantScope});
 await assert.rejects(resolveAssistantDownload({root:cache,downloadId:received.downloadId,assistantScope:'another-pass'}),/UNAVAILABLE/);
 await assert.rejects(resolveAssistantDownload({root:cache,downloadId:received.downloadId,assistantScope,now:Date.now()+7200000}),/UNAVAILABLE/);
 await fs.mkdir(path.join(root,'workspace'));
 const importFile=(downloadId,name,expectedSha256=null)=>executeAssistantRunFileCommand({root,assertCurrent:async()=>{},
  input:{action:'import_download',downloadId,path:'files/'+name,expectedSha256},readDownload:async id=>{
   const receipt=await resolve(id);return {bytes:await readAssistantDownloadBytes(receipt),sourceKind:receipt.sourceKind};
  }});
 assert.deepEqual(await importFile(received.downloadId,'saved.txt'),{sha256:originalSha,state:'draft_updated',sourceKind:'original'});
 assert.deepEqual(await fs.readFile(path.join(root,'workspace/files/saved.txt')),original);
 const screenSha=createHash('sha256').update(png).digest('hex');
 assert.deepEqual(await importFile(frame.frameId,'screen.png'),{sha256:screenSha,state:'draft_updated',sourceKind:'screen_copy'});
 assert.deepEqual(await fs.readFile(path.join(root,'workspace/files/screen.png')),png);
 assert.equal((await importFile(frame.frameId,'screen.png')).sha256,screenSha);
 await assert.rejects(importFile(received.downloadId,'screen.png'),/FILE_CHANGED/);
 assert.equal((await importFile(received.downloadId,'screen.png',screenSha)).sha256,originalSha);
 await fs.writeFile((await resolve(received.downloadId)).filePath,'wrong file');
 await assert.rejects(importFile(received.downloadId,'changed.txt'),/FILE_CHANGED/);
});

test('managed browser binds owner input to negotiated native admission and keeps protected input task-only',async()=>{
 const {materializeAssistantBrowser}=await import('../host-runtime/scripts/trelio-assistant-entry.mjs');
 const {visualStatus}=await import('../host-runtime/scripts/trelio-visual-result.mjs');
 const identity={origin:'https://assistant.test',assistantId:randomUUID(),deviceId:randomUUID()};
 const ordinary={schemaVersion:1,assistantId:identity.assistantId,deviceId:identity.deviceId,companyId:randomUUID(),taskId:randomUUID(),
  passId:randomUUID(),deliveryId:randomUUID(),threadId:randomUUID(),bindingId:randomUUID(),bindingRevision:0};
 let pass=ordinary;
 const runtimeSessionId=randomUUID(),memberId=randomUUID(),store=memoryStore(),clock=Date.now();let ran=0,selected,monotonicClock=1000;
 const host={readActivePass:async()=>structuredClone(pass)};
 const save=()=>store.put({origin:identity.origin,kind:'runtime',id:pass.passId},{passId:pass.passId,threadId:pass.threadId,state:{runtimeSessionId,expiresAt:new Date(clock+3600000).toISOString()}});
 await save();
 const grant=()=>({schemaVersion:1,kind:'assistant_browser',companyId:pass.companyId,memberId,scopeId:pass.passId,runtimeSessionId,
  assistantUserId:identity.assistantId,deviceId:identity.deviceId,readOnly:pass.kind==='source_intake'||Boolean(pass.retiredReconcile),
  expiresAt:new Date(clock+5000).toISOString()});
 const invoke=(command,patch={},local={})=>materializeAssistantBrowser({identity,host,store,now:()=>clock,
  admissionStartedAt:monotonicClock,monotonic:()=>monotonicClock,
  result:{structuredContent:{...grant(),...patch}},arguments:{siteOrigin:'https://example.test',command,runtimeSessionProof:{runtimeSessionId}},
  run:async value=>{ran++;selected=value;return visualStatus('ready');},...local});
 await invoke({operation:'navigate',args:{url:'https://example.test/article'}},{expiresAt:new Date(clock+65000).toISOString()});assert.equal(ran,1);
 assert.equal(selected.env.TRELIO_SKILL_RUNTIME_SESSION_ID,runtimeSessionId);
 assert.equal(selected.env.TRELIO_SKILL_COMPANY_ID,pass.companyId);
 assert.equal(selected.presentation,'hidden','the trusted digital route selects production hidden presentation, never a caller flag');
 const originalAccount=selected.env.TRELIO_SKILL_ACCOUNT_JSON;
 await invoke({operation:'screenshot',args:{}},{expiresAt:new Date(clock-55000).toISOString()});assert.equal(ran,2,
  'a server clock one minute ahead or behind does not change a genuinely fresh local admission');
 await assert.rejects(invoke({operation:'key',args:{frameId:'frame',key:'Enter'}},{scopeId:randomUUID()}),/ADMISSION_CHANGED/);
 await assert.rejects(invoke({operation:'key',args:{frameId:'frame',key:'Enter'}},{expiresAt:'invalid'}),/ADMISSION_CHANGED/);
 for(const admissionStartedAt of [undefined,monotonicClock+1,monotonicClock-5000])
  await assert.rejects(invoke({operation:'screenshot',args:{}},{},{admissionStartedAt}),/ADMISSION_CHANGED/);
 await assert.rejects(invoke({operation:'screenshot',args:{}},{},{store:{get:async input=>{
  const value=await store.get(input);monotonicClock+=5000;return value;
 }}}),/ADMISSION_CHANGED/);
 assert.equal(ran,2,'late HTTP or private I/O cannot renew the local five-second budget');
 await store.put({origin:identity.origin,kind:'runtime',id:pass.passId},{ended:true});
 await assert.rejects(invoke({operation:'screenshot',args:{}}),/ADMISSION_CHANGED/);assert.equal(ran,2);
 pass={schemaVersion:1,kind:'source_intake',assistantId:identity.assistantId,deviceId:identity.deviceId,companyId:pass.companyId,
  sourceId:randomUUID(),sourceRevision:0,passId:randomUUID(),deliveryId:randomUUID(),eventId:randomUUID(),threadId:randomUUID()};await save();
 for(const action of [{operation:'download-attachment',args:{frameId:randomUUID(),x:0,y:0}},
  {operation:'screenshot',args:{retainFile:true}}])await assert.rejects(invoke(action,{ownerInputAllowed:true},{ownerInputVersion:1}),/READ_ONLY/);
 const ownerCommands=[
  {operation:'click',args:{frameId:'frame',x:1,y:2}},
  {operation:'type-text',args:{frameId:'frame',text:'synthetic query'}},
  {operation:'key',args:{frameId:'frame',key:'Enter'}},
 ];
 for(const command of ownerCommands){
  await assert.rejects(invoke(command),/READ_ONLY/);
  await assert.rejects(invoke(command,{},{ownerInputVersion:1}),/READ_ONLY/);
  await assert.rejects(invoke(command,{ownerInputAllowed:true}),/ADMISSION_CHANGED/);
  await invoke(command,{ownerInputAllowed:true},{ownerInputVersion:1});
  assert.equal(selected.operation,command.operation);
  assert.deepEqual(selected.args,command.args);
  assert.equal(selected.assistantBrowserSecrets,undefined,'owner input does not bind the protected Secret channel');
 }
 await invoke({operation:'screenshot',args:{}},{},{ownerInputVersion:1});assert.equal(ran,6);
 assert.equal(selected.env.TRELIO_SKILL_ACCOUNT_JSON,originalAccount,'same assistant/company/site can reuse its saved login across own passes');
 pass={...pass,companyId:randomUUID()};await save();await invoke({operation:'screenshot',args:{}});
 assert.notEqual(selected.env.TRELIO_SKILL_ACCOUNT_JSON,originalAccount,'company contexts never share a generic saved browser profile');

 const writerRetirementReceiptId=randomUUID();
 pass={...ordinary,passId:randomUUID(),deliveryId:randomUUID(),
  retiredReconcile:{passId:ordinary.passId,writerRetirementReceiptId,expectedLeaseRevision:0}};
 await save();
 await invoke({operation:'screenshot',args:{}});
 assert.equal(selected.externalNavigation,false);
 await assert.rejects(invoke(ownerCommands[1]),/READ_ONLY/);
 pass={...pass,retiredScheduled:{writerRetirementReceiptId,dueAt:clock-60000}};
 await invoke({operation:'navigate',args:{url:'https://example.test/article'}});
 assert.equal(selected.env.TRELIO_SKILL_ACCOUNT_JSON,originalAccount);
 assert.equal(selected.externalNavigation,false);
 assert.equal(selected.assistantBrowserSecrets,undefined);
 await invoke({operation:'screenshot',args:{}});
 await invoke(ownerCommands[0]);
 assert.equal(selected.operation,'follow-link','the read-only scheduled grant cannot dispatch a mouse click');
 assert.deepEqual(selected.args,ownerCommands[0].args);
 for(const command of ownerCommands.slice(1))await assert.rejects(invoke(command),/READ_ONLY/);
 await assert.rejects(invoke({operation:'screenshot',args:{}},{readOnly:false}),/ADMISSION_CHANGED/);
 await assert.rejects(invoke({operation:'screenshot',args:{}},{ownerInputAllowed:true},{ownerInputVersion:1}),/ADMISSION_CHANGED/);
 await assert.rejects(invoke({operation:'navigate',args:{url:'https://elsewhere.test/'} }),/ADMISSION_CHANGED/);
 assert.equal(ran,11,'only same-origin read commands reached the worker');

 const portal='https://portal.example.test',foreign='https://foreign.example.test';
 const browse=(command,patch={},worker)=>invoke(command,{},{
  arguments:{siteOrigin:portal,command,runtimeSessionProof:{runtimeSessionId},...patch},
  ...(worker?{run:worker}:{}),
 });
 await browse({operation:'status',args:{}});
 const portalAccount=selected.env.TRELIO_SKILL_ACCOUNT_JSON;
 await browse({operation:'navigate',args:{url:portal+'/'}});
 assert.equal(selected.env.TRELIO_SKILL_ACCOUNT_JSON,portalAccount);
 assert.deepEqual(selected.origins,[portal]);
 assert.equal(selected.externalNavigation,false);
 assert.equal(selected.assistantBrowserSecrets,undefined);
 for(const url of [foreign+'/',foreign+'/app',portal+'.foreign.example.test/'])
  await assert.rejects(browse({operation:'navigate',args:{url}}),/ADMISSION_CHANGED/);
 await assert.rejects(browse({operation:'navigate',args:{url:portal+'/'}},{siteOrigin:foreign}),/ADMISSION_CHANGED/);
 await assert.rejects(browse(ownerCommands[1]),/READ_ONLY/);
 const iframeRefusal=await browse(ownerCommands[0],{},async value=>{
  assert.equal(value.operation,'follow-link');
  return visualStatus('error','navigation_frame_unavailable');
 });
 const guidance=JSON.parse(iframeRefusal.content[0].text);
 assert.equal(guidance.reason,'navigation_frame_unavailable');
 assert.equal(guidance.instruction,undefined);

 // The detached worker may still be opening the same restricted profile.
 // The original command must report its actual refusal, without asking the
 // model to race startup with a screenshot or reissue the navigation.
 const opening=[];
 const opened=await browse({operation:'navigate',args:{url:portal+'/'}},{},async value=>{
  opening.push(value);
  return value.operation==='navigate'?visualStatus('preparing'):visualStatus('error','document_blocked');
 });
 assert.equal(JSON.parse(opened.content[0].text).reason,'document_blocked');
 assert.deepEqual(opening.map(value=>[value.operation,value.args]),[
  ['navigate',{url:portal+'/'}],['wait',{}],
 ]);
 assert.deepEqual(opening[1].env,opening[0].env);
 assert.deepEqual(opening[1].origins,opening[0].origins);

 const redirect=await browse({operation:'navigate',args:{url:portal+'/'}},{},async value=>{
  assert.equal(value.operation,'navigate');
  return visualStatus('error','navigation_origin_mismatch');
 });
 const recovery=JSON.parse(redirect.content[0].text);
 assert.equal(recovery.reason,'navigation_origin_mismatch');
 assert.equal(recovery.instruction,undefined);
 await browse({operation:'navigate',args:{url:portal+'/app/#home'}});
 assert.equal(selected.env.TRELIO_SKILL_ACCOUNT_JSON,portalAccount);
 assert.equal(selected.externalNavigation,false);
});

test('prepared reply device wire is structural, closed and never retries an unknown outcome',async()=>{
 const {assistantPreparedOwnerReplyReceipt}=await import('../host-runtime/scripts/trelio-assistant-transport.mjs');
 const origin='https://assistant.test',assistantId=randomUUID(),deviceId=randomUUID(),companyId=randomUUID();
 const locator={companyId,sourceId:randomUUID(),intakeId:randomUUID()},input={...locator,originalReceiptId:randomUUID(),
  terminalTurnId:randomUUID(),clientRequestId:randomUUID(),previousPrerequisiteKey:'a'.repeat(64),prerequisiteKey:'b'.repeat(64)};
 const grant={schemaVersion:1,intakeId:locator.intakeId,sourceId:locator.sourceId,sourceRevision:0,deviceId,
  localAccountId:randomUUID(),ownerIdentityId:randomUUID(),ownerUserId:randomUUID(),eventId:randomUUID(),threadId:randomUUID(),
  ...Object.fromEntries(Object.entries(input).filter(([key])=>!['companyId','sourceId','intakeId'].includes(key))),
  receiptId:randomUUID(),leaseExpiresAt:new Date(Date.now()+1800000).toISOString(),state:'pending',confirmedAt:null};
 for(const patch of [{replyText:'FORBIDDEN_CONTENT'},{messageId:91},{safe:true},{previousPrerequisiteKey:['a'.repeat(64)]},
  {prerequisiteKey:'a'.repeat(64)},{sourceRevision:-1},{state:'replied'},{confirmedAt:new Date().toISOString()}])
  assert.throws(()=>assistantPreparedOwnerReplyReceipt({...grant,...patch}),/INVALID_RESPONSE|INVALID_INPUT/);
 let privateReads=0,posts=0,mode='missing';
 const client=createAssistantDeviceClient({origin,assistantId,deviceId,
  store:{get:async()=>{privateReads++;return {assistantId,deviceId,credential:`tda_${'x'.repeat(43)}`,expiresAt:1};}},
  http:createAssistantHttp({origin,fetchImpl:async(url,options)=>{
   const body=JSON.parse(options.body);
   if(url.endsWith('/reply-delivery/read')){assert.deepEqual(body,locator);return new Response(JSON.stringify({schemaVersion:1,delivery:mode==='missing'?null:grant}),{headers:{'content-type':'application/json'}});}
   assert.ok(url.endsWith('/reply-delivery/prepare'));posts++;assert.deepEqual(body,input);throw new TypeError('synthetic unknown commit');
  }})});
 for(const patch of [{replyText:'FORBIDDEN_CONTENT'},{safe:true},{prerequisiteKey:['b'.repeat(64)]}])
  await assert.rejects(client.prepareOwnerReplyDelivery({...input,...patch}),/INVALID_INPUT/);
 assert.equal(privateReads,0,'reject content/container smuggling before credential I/O');
 await assert.rejects(client.prepareOwnerReplyDelivery(input),/TRANSPORT_UNAVAILABLE/);assert.equal(posts,1);
 assert.equal(await client.readOwnerReplyDelivery(locator),null);assert.equal(posts,1,'absent read-back never retries prepare');
 mode='visible';assert.equal((await client.readOwnerReplyDelivery(locator)).receiptId,grant.receiptId);assert.equal(posts,1);
});

test('native intake budget preserves full authority in both routes and refuses before model-read evidence',async()=>{
  const {completeAssistantSourceIntakeDelivery}=await import('../host-runtime/scripts/trelio-assistant-transport.mjs');
  let confirmations=0;
  // Both real backend intake routes include complete scoped authority above
  // the skill-specific cap. Preserve BOTH representations byte-for-byte.
  const owner={effectiveInstructions:{compiledMarkdown:'SYNTHETIC_RULE '.repeat(5000)},
    metadata:{project:{id:randomUUID()}},ownerMessage:{text:'Synthetic question',verifiedNativeOwner:true}};
  const delivered=await completeAssistantSourceIntakeDelivery({value:owner,kind:'owner_command',confirmModelRead:async()=>{confirmations++;}});
  assert.ok(Buffer.byteLength(JSON.stringify(delivered))>40000);
  assert.deepEqual(delivered.structuredContent,owner);
  assert.deepEqual(JSON.parse(delivered.content[0].text),owner);
  assert.equal(confirmations,1);
  const routing={effectiveInstructions:owner.effectiveInstructions,sourceMessages:[{eventId:randomUUID(),text:'Synthetic marketing'}]};
  const full=await completeAssistantSourceIntakeDelivery({value:routing,kind:'route_existing',confirmModelRead:async()=>{confirmations++;}});
  assert.ok(Buffer.byteLength(JSON.stringify(full))>40000);assert.deepEqual(JSON.parse(full.content[0].text),routing);
  for(const kind of ['owner_command','route_existing']){
    const large={effectiveInstructions:{compiledMarkdown:'я'.repeat(150000)}};
    await assert.rejects(completeAssistantSourceIntakeDelivery({value:large,kind,confirmModelRead:async()=>{confirmations++;}}),
      error=>error.code==='ASSISTANT_SOURCE_CONTEXT_LIMIT');
    assert.equal(confirmations,2,'a refused response cannot enable ACK or unsubscribe');
  }
  const small={sourceMessages:[{eventId:randomUUID(),text:'Synthetic marketing'}]};
  const routed=await completeAssistantSourceIntakeDelivery({value:small,kind:'route_existing',confirmModelRead:async()=>{confirmations++;}});
  assert.deepEqual(JSON.parse(routed.content[0].text),small);assert.equal(confirmations,3);
});

test('cold company admission pacing preserves a finite minute budget without caching or retrying native authority',async()=>{
  let clock=0;const dispatch=[];
  const pace=createAssistantCompanyReadPacer({monotonic:()=>clock,wait:async ms=>{clock+=ms;}});
  for(let index=0;index<3000;index++){await pace();dispatch.push(clock);}
  assert.ok(dispatch.at(-1)<300000,'representative cold work still fits its unchanged ten-minute deadline');
  for(const start of [0,60000,120000,180000])assert.ok(dispatch.filter(at=>at>=start&&at<start+60000).length<=750);
  clock+=60000;await pace();assert.equal(clock,dispatch.at(-1)+60000,'idle time earns no burst of saved permits');
  const controller=new AbortController(),reason=new Error('SYNTHETIC_ORIGINAL_DEADLINE');controller.abort(reason);
  await assert.rejects(pace(controller.signal),error=>error===reason);
  const real=createAssistantCompanyReadPacer(),pending=new AbortController();await real();
  const waited=real(pending.signal);pending.abort(reason);
  await assert.rejects(waited,error=>error.name==='AbortError'&&error.code==='ABORT_ERR'&&error.cause===reason,
    'queued waits preserve the exact original deadline/cancellation identity');
});

test('native MAX selectors are canonical nonzero signed 64-bit IDs, never zero aliases',async()=>{
  const {assistantMaxChatUrl}=await import('../host-runtime/scripts/trelio-assistant-transport.mjs');
  for(const id of ['1','-1','9223372036854775807','-9223372036854775808'])assert.equal(assistantMaxChatUrl(`https://web.max.ru/${id}`),true);
  for(const id of ['0','-0','01','-01','+1','9223372036854775808','-9223372036854775809','1/','1?next=2','@owner'])
    assert.equal(assistantMaxChatUrl(`https://web.max.ru/${id}`),false);
});

test('managed encryption enrollment uses common registration, persists before HTTP and recovers a lost response without a second registration',async()=>{
  const identity={schemaVersion:1,origin:'https://enrollment.test',assistantId:randomUUID(),deviceId:randomUUID()},companyId=randomUUID();
  const store=memoryStore(),credential=`tda_${'e'.repeat(43)}`,cryptoDeviceId=randomUUID();
  await store.put({origin:identity.origin,kind:'device',id:identity.assistantId},{assistantId:identity.assistantId,deviceId:identity.deviceId,credential,expiresAt:1});
  let selectedIdentity=identity,available=true,registered=null,loseResponse=true,envelopeAvailable=false,posts=0,gets=0;
  const input={identity,host:{readIdentity:async()=>selectedIdentity},client:{companies:async()=>available?[{companyId,encryptionState:'encrypted'}]:[]},
    store,companyId,companySlug:'encrypted',lockDirectory:os.tmpdir(),lock:async(_file,action)=>action()};
  const previousFetch=globalThis.fetch;
  globalThis.fetch=async(url,options)=>{
    url=new URL(url);assert.equal(url.origin,identity.origin);
    assert.equal(options.redirect,'error');assert.equal(options.credentials,'omit');assert.equal(options.cache,'no-store');
    assert.equal(options.headers.get('authorization'),`Bearer ${credential}`);
    assert.equal(options.headers.get('x-trelio-assistant-encryption-protocol'),'1');
    assert.equal(options.headers.get('cookie'),null);assert.equal(options.headers.get('x-trelio-assistant-proof'),null);
    const json=value=>new Response(JSON.stringify(value),{headers:{'content-type':'application/json'}});
    if(url.pathname==='/api/digital-assistants/runtime/encryption/devices'){
      assert.equal(options.method,'POST');posts++;
      const body=JSON.parse(options.body);
      const persisted=await store.get({origin:identity.origin,kind:'company_encryption',id:companyId,deviceId:identity.deviceId});
      assert.equal(persisted.record.fingerprint,body.fingerprint,'OS store read-back precedes exposing the fingerprint');
      assert.equal(await verifyCompanyEncryptionRecord(body.publicSigningJwk,buildAgentDeviceRegistrationRecord({companyId,
        userId:identity.assistantId,...body}),body.registrationSignature),true,'the SAME native registration carries a real P-256 proof');
      assert.doesNotMatch(options.body,/trustedUnlockKey|wrappedPrivateBundle|privateKeys|encryptionSecret/);
      registered=body;
      if(loseResponse){loseResponse=false;throw new Error('synthetic response lost after commit');}
      return json({device:{id:cryptoDeviceId,fingerprint:body.fingerprint}});
    }
    assert.equal(url.pathname,'/api/digital-assistants/runtime/encryption/runtime');gets++;
    assert.equal(url.searchParams.get('companySlug'),'encrypted');
    const found=registered&&url.searchParams.get('fingerprint')===registered.fingerprint;
    return json({state:'encrypted',suite:'trelio-e2ee-v1',company:{id:companyId,slug:'encrypted',name:'PUBLIC_NAME'},
      viewer:{userId:identity.assistantId},device:found?{id:cryptoDeviceId,fingerprint:registered.fingerprint}:null,
      // These invalid bytes used to be sufficient for envelope_available.
      // Current setup must attempt real key opening and refuse them.
      scope:found?{id:randomUUID(),epoch:1}:null,envelope:envelopeAvailable?{ciphertext:'CIPHERTEXT_CANARY'}:null,
      accessState:found?envelopeAvailable?'ready':'access_pending':url.searchParams.has('fingerprint')?'registration_required':'device_required'});
  };
  try{
    await assert.rejects(prepareAssistantCompanyEncryption(input));assert.equal(posts,1);
    const recovered=await prepareAssistantCompanyEncryption(input);
    assert.equal(posts,1,'read-back of the SAME persisted fingerprint avoids mutation replay after a lost response');
    assert.equal(recovered.state,'awaiting_company_key');assert.equal(recovered.cryptoDeviceId,cryptoDeviceId);
    assert.equal(recovered.fingerprint,registered.fingerprint);assert.equal(recovered.businessReady,false);
    envelopeAvailable=true;
    await assert.rejects(prepareAssistantCompanyEncryption(input));assert.equal(posts,1);
    available=false;const before=gets;
    await assert.rejects(prepareAssistantCompanyEncryption(input),{code:'ASSISTANT_WORKSPACE_BINDING_CHANGED'});
    assert.equal(gets,before,'removed company authority fails before the encryption HTTP/key path');
    available=true;selectedIdentity={...identity,deviceId:randomUUID()};
    await assert.rejects(prepareAssistantCompanyEncryption(input),{code:'ASSISTANT_WORKSPACE_BINDING_CHANGED'});
    assert.equal(posts,1);
  }finally{globalThis.fetch=previousFetch;}
});

test('managed key readiness opens a real recipient envelope and verifies the common container without persisting scope keys',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'assistant-key-readiness-'));
  const previousTmp=Object.fromEntries(['TMPDIR','TMP','TEMP'].map(key=>[key,process.env[key]]));
  for(const key of Object.keys(previousTmp))process.env[key]=root;
  const identity={schemaVersion:1,origin:'https://key-ready.test',assistantId:randomUUID(),deviceId:randomUUID()},companyId=randomUUID();
  const scopeId=randomUUID(),cryptoDeviceId=randomUUID(),store=memoryStore();
  const keyPair=await webcrypto.subtle.generateKey({name:'ECDH',namedCurve:'P-256'},true,['deriveBits']);
  const scopePublicEncryptionJwk=await webcrypto.subtle.exportKey('jwk',keyPair.publicKey);
  const scopePrivateEncryptionJwk=await webcrypto.subtle.exportKey('jwk',keyPair.privateKey);
  await store.put({origin:identity.origin,kind:'device',id:identity.assistantId},
    {assistantId:identity.assistantId,deviceId:identity.deviceId,credential:`tda_${'k'.repeat(43)}`,expiresAt:1});
  let registered=null,envelope=null,mode='valid',posts=0,available=true;
  const pass={schemaVersion:1,assistantId:identity.assistantId,deviceId:identity.deviceId,companyId,taskId:randomUUID(),
    passId:randomUUID(),deliveryId:randomUUID(),threadId:randomUUID(),bindingId:randomUUID(),bindingRevision:1};
  // The exact native shape is also consumed by the production hook validator.
  const host={readIdentity:async()=>identity,readActivePass:async()=>pass};
  const client={companies:async()=>available?[{companyId,companySlug:'encrypted',encryptionState:'encrypted'}]:[],
    readTaskPass:async()=>({...pass,state:'leased',leaseExpiresAt:new Date(Date.now()+600000).toISOString()})};
  const mentionMemberId=randomUUID(),mentionGroupId=randomUUID();
  const staged=new Map();let preparations=0,resolves=0,businessCalls=0,customFieldDefinition=null,commentFileDefinition=null,operationDefinition=null;
  const input={identity,host,client,
    store,companyId,companySlug:'encrypted',lockDirectory:root,lock:async(_file,action)=>action()};
  const previousFetch=globalThis.fetch;
  globalThis.fetch=async(url,options)=>{
    url=new URL(url);assert.equal(url.origin,identity.origin);
    const json=value=>new Response(JSON.stringify(value),{headers:{'content-type':'application/json'}});
    if(url.pathname==='/api/digital-assistants/runtime/encryption/devices'){
      posts++;registered=JSON.parse(options.body);
      const aad={suite:'trelio-e2ee-v1',companyId,scopeId,scopeEpoch:1,recipientType:'agent_device',recipientId:cryptoDeviceId};
      const plaintext=Buffer.from(JSON.stringify({suite:'trelio-e2ee-v1',version:1,scopePrivateEncryptionJwk}));
      try{
        const sealed=await hpkeSeal({recipientPublicEncryptionJwk:registered.publicEncryptionJwk,plaintext,aad});
        envelope={id:randomUUID(),recipientType:'agent_device',recipientId:cryptoDeviceId,scopeId,scopeEpoch:1,
          hpkeEnc:sealed.enc,ciphertext:sealed.ciphertext,aad};
      }finally{plaintext.fill(0);}
      return json({device:{id:cryptoDeviceId,fingerprint:registered.fingerprint}});
    }
    if(url.pathname.startsWith('/api/digital-assistants/runtime/workspace/encryption/payloads')){
      assert.equal(options.headers.get('x-trelio-assistant-content-preparation'),'1');
      assert.equal(options.headers.get('x-trelio-assistant-proof'),null);
      const body=JSON.parse(options.body),{signature,...preparation}=body.preparation;
      const target=JSON.parse(options.headers.get('x-trelio-assistant-content-target'));
      const active=await host.readActivePass();
      assert.deepEqual(target,active.kind==='source_intake'?{kind:'source_intake',pass:{companyId,sourceId:active.sourceId,intakeId:active.passId}}
        :{kind:'task',pass:{companyId,taskId:pass.taskId,passId:pass.passId}});
      assert.equal(await verifyCompanyEncryptionRecord(registered.publicSigningJwk,{protocol:'assistant-managed-content/v1',
        phase:'preparation',companyId,target,nativeTool:preparation.nativeTool,arguments:preparation.arguments,
        ...(preparation.customField?{customField:preparation.customField}:{}),
        ...(preparation.commentFiles?{commentFiles:preparation.commentFiles}:{}),
        ...(preparation.commentMentions?{commentMentions:preparation.commentMentions}:{}),
        ...(preparation.secretRecipe?{secretRecipe:preparation.secretRecipe}:{}),
        ...(preparation.operationDefinition?{action:{operationDefinition:true}}:preparation.commentDefinition?{action:{commentDefinition:true}}:preparation.commentFileDefinition?{action:{commentFileDefinition:preparation.commentFileDefinition}}:preparation.customFieldDefinition?{action:{customFieldDefinition:true}}:preparation.actionPreview?{action:{preview:true}}:preparation.ownerActionContent?{action:{content:preparation.ownerActionContent}}:{})},signature),true);
      assert.doesNotMatch(options.body,/MANAGED_QUESTION_CANARY|RICH_BODY_CANARY|FIRST_OPTION_CANARY|FIELD_VALUE_CANARY|SECRET_NUMBER_CANARY|SECRET_CHECKBOX_CANARY|UNKNOWN_OPTION_CANARY|UNKNOWN_USER_CANARY|UNKNOWN_GROUP_CANARY|SECRET_NESTED_CANARY|FILE_NAME_CANARY|DELIVERABLE_PATH_CANARY|ARGV_TEXT_CANARY|PRIVATE_RECIPE_ARGV_CANARY|CANCEL_REASON_CANARY|CANCEL_DIFFERENT_CANARY/);
      if(preparation.operationDefinition){
        assert.equal(body.payloads.length,0);assert.ok(operationDefinition);
        assert.doesNotMatch(options.body,/REGISTRY_PRIVATE_KEY|REGISTRY_PRIVATE_TEXT/);
        return json(await operationDefinition(preparation.arguments));
      }
      if(preparation.commentFileDefinition){
        assert.equal(preparation.nativeTool,'create_comment');
        assert.deepEqual(Object.keys(preparation.arguments).sort(),['clientRequestId','expectedTaskUpdatedAt']);
        assert.equal(body.payloads.length,0,'source discovery has no plaintext path or body and stages nothing');
        assert.equal(preparation.commentFileDefinition.runId,commentFileDefinition.runId);
        assert.equal(preparation.commentFileDefinition.ordinal,0);
        return json(commentFileDefinition);
      }
      if(preparation.commentDefinition){
        assert.ok(['create_comment','update_comment'].includes(preparation.nativeTool));
        assert.equal(body.payloads.length,0,'mention discovery never stages raw comment text');
        return json({schemaVersion:1,commentDefinition:{members:[{memberId:mentionMemberId,displayName:'Exact task member',username:'fixture_owner'}],groupIds:[mentionGroupId]}});
      }
      if(preparation.customFieldDefinition){
        assert.equal(preparation.nativeTool,'update_task_custom_field');
        assert.deepEqual(Object.keys(preparation.arguments).sort(),['clientRequestId','expectedTaskUpdatedAt','fieldId']);
        assert.equal(body.payloads.length,0,'type discovery never stages or accepts a raw value');
        return json({schemaVersion:1,customField:customFieldDefinition});
      }
      if(url.pathname.endsWith('/resolve')){resolves++;return json({payloads:body.entityIds.map(id=>staged.get(id)).filter(Boolean)});}
      preparations++;
      if(body.payloads.some(payload=>staged.has(payload.entityId)))return new Response('{}',{status:409});
      for(const payload of body.payloads){
        assert.equal(payload.writerDeviceId,cryptoDeviceId);staged.set(payload.entityId,payload);
        const opened=await decryptCompanyPayload({encryptedPayload:payload,scopePrivateKey:keyPair.privateKey,scopePrivateJwk:scopePrivateEncryptionJwk});
        assert.ok(opened.values,'SAME payload crypto opens actual business content');
      }
      if(preparation.actionPreview&&preparation.nativeTool==='request_assistant_profile_update')return json({schemaVersion:1,companyId,
        recipientDeviceId:cryptoDeviceId,envelopeId:envelope.id,scopeId,scopeEpoch:1,context:{
          snapshot:{memberId:identity.assistantId,expectedRevisionId:preparation.arguments.expectedRevisionId},
          questionText:`Native full profile: ${preparation.arguments.instructionsMarkdown}\nReason: ${preparation.arguments.reason}`},encryptedPayloads:[...staged.values()]});
      if(preparation.actionPreview)return json({schemaVersion:1,companyId,recipientDeviceId:cryptoDeviceId,envelopeId:envelope.id,
        scopeId,scopeEpoch:1,context:{snapshot:preparation.arguments.operation==='create_private_secret'?{neutralPrivateMetadata:{name:'Personal secret'}}
          :{control:{id:preparation.arguments.fields.controlId,note:preparation.arguments.reason}},
          requiredActions:[preparation.arguments.operation==='create_private_secret'?'classify_secret':'change_other_control'],
          questionText:`Native preview: ${preparation.arguments.reason}`},encryptedPayloads:[...staged.values()]});
      return json({stored:body.payloads.length});
    }
    assert.equal(url.pathname,'/api/digital-assistants/runtime/encryption/runtime');
    const found=registered&&url.searchParams.get('fingerprint')===registered.fingerprint;
    let selected=found?structuredClone(envelope):null;
    if(found&&mode==='recipient')selected.recipientId=randomUUID();
    if(found&&mode==='epoch')selected.scopeEpoch=2;
    if(found&&mode==='ciphertext'){
      const bytes=Buffer.from(selected.ciphertext,'base64url');bytes[0]^=1;selected.ciphertext=bytes.toString('base64url');
    }
    if(found&&mode==='revoke')available=false;
    return json({state:'encrypted',suite:'trelio-e2ee-v1',requestOrigin:identity.origin,company:{id:companyId,slug:'encrypted',name:'PUBLIC'},
      viewer:{userId:identity.assistantId},device:found?{id:cryptoDeviceId,fingerprint:registered.fingerprint}:null,
      scope:found?{id:scopeId,epoch:1,publicEncryptionJwk:mode==='public_key'?registered.publicEncryptionJwk:scopePublicEncryptionJwk}:null,
      envelope:selected,accessState:found?'ready':url.searchParams.has('fingerprint')?'registration_required':'device_required'});
  };
  try{
    const ready=await prepareAssistantCompanyEncryption(input);
    assert.equal(ready.state,'key_verified');assert.equal(ready.businessReady,false);assert.equal(posts,1);
    assert.deepEqual(await fs.readdir(root),[],'the common self-test removes its exact private canary staging');
    const persisted=await store.get({origin:identity.origin,kind:'company_encryption',id:companyId,deviceId:identity.deviceId});
    for(const value of [ready,persisted]){
      assert.equal(JSON.stringify(value).includes(scopePrivateEncryptionJwk.d),false,'scope private key never enters result or OS device slot');
    }
    const validSkill={schemaVersion:1,operation:'skill_run',parameters:{companyId,skillId:'email-imap-smtp',releaseId:randomUUID(),
      runtimeSessionId:randomUUID(),arguments:['send','--text','PRIVATE_ORIGINAL_CLI_CANARY','--local-account',randomUUID()]}};
    const beforeInvalidSkill=preparations;
    await assert.rejects(withAssistantManagedContentArguments({...input,name:'continue_assistant_workspace_action',
      args:{...validSkill,parameters:{...validSkill.parameters,unpublishedParameter:'PRIVATE_EXTRA_CLI_CANARY'}}},async()=>assert.fail('invalid native shape was dispatched')),
      {code:'ASSISTANT_ENCRYPTED_CONTENT_INVALID'});
    assert.equal(preparations,beforeInvalidSkill,'SAME pure continuation parser refuses extra generic parameters before any staging HTTP');
    const question={clientRequestId:randomUUID(),questionText:'MANAGED_QUESTION_CANARY',options:['FIRST_OPTION_CANARY','Second']};
    const send=async wire=>{
      businessCalls++;
      const {encryptedContent,...business}=wire;
      assert.equal(await verifyCompanyEncryptionRecord(registered.publicSigningJwk,{protocol:'assistant-managed-content/v1',
        phase:'publication',companyId,target:{kind:'task',pass:{companyId,taskId:pass.taskId,passId:pass.passId}},
        nativeTool:'ask_assistant_owner',arguments:business},encryptedContent.signature),true);
      assert.doesNotMatch(JSON.stringify(wire),/MANAGED_QUESTION_CANARY|FIRST_OPTION_CANARY/);
      return {content:[],structuredContent:{managedEncryptedContent:{schemaVersion:1,companyId,recipientDeviceId:cryptoDeviceId,
        envelopeId:envelope.id,scopeId,scopeEpoch:1,context:{questionText:wire.questionText,options:wire.options},encryptedPayloads:[...staged.values()]}}};
    };
    const result=await withAssistantManagedContentArguments({...input,name:'ask_assistant_owner',args:question},send);
    assert.equal(result.structuredContent.questionText,question.questionText);assert.deepEqual(result.structuredContent.options,question.options);
    await withAssistantManagedContentArguments({...input,name:'ask_assistant_owner',args:question},send);
    assert.equal(businessCalls,2,'one domain call per explicit invocation, never replayed by payload collision');
    assert.equal(resolves,1);assert.equal(preparations,2,'existing cipher is compared locally before reuse');
    const readsBefore=preparations;
    await assert.rejects(withAssistantManagedContentArguments({...input,name:'ask_assistant_owner',args:{...question,
      questionText:[...staged.values()][0].entityId?buildCompanyEncryptedTextMarker([...staged.keys()][0],'question_text'):''}},send),
      {code:'ASSISTANT_ENCRYPTED_CONTENT_INVALID'});
    assert.equal(preparations,readsBefore,'borrowed marker never gets a private signature or payload resolve');
    for(const options of [['Other','Second'],['Same','same'],['Only'],['x'.repeat(301),'Second']]){
      await assert.rejects(withAssistantManagedContentArguments({...input,name:'ask_assistant_owner',args:{...question,options}},send),
        {code:'ASSISTANT_ENCRYPTED_CONTENT_INVALID'});
    }
    assert.equal(preparations,readsBefore,'content-dependent choice refinements run before encryption/private I/O');
    // Exercise the actual production composition, not just the crypto helper:
    // deviceClient.identity has no storage schemaVersion, host.readIdentity does.
    const {withProductionAssistantManagedContent}=await import('../host-runtime/scripts/trelio-assistant-entry.mjs');
    host.configurationDirectory=root;
    const deviceIdentity=createAssistantDeviceClient({...identity,store,http:async()=>assert.fail('fixture native methods are selected below')}).identity;
    assert.equal(Object.hasOwn(deviceIdentity,'schemaVersion'),false);
    const comment=await withProductionAssistantManagedContent({name:'create_comment',args:{clientRequestId:randomUUID(),
      expectedTaskUpdatedAt:new Date().toISOString(),bodyText:'RICH_BODY_CANARY @fixture_owner'}},async wire=>{
      assert.equal(Object.hasOwn(wire,'bodyText'),false,'normalization cannot leave plaintext source aliases in final wire');
      assert.ok(wire.bodyJson.$trelioE2ee);
      assert.deepEqual(wire.encryptedContent.commentMentions,{memberIds:[mentionMemberId],groupIds:[]});
      const {encryptedContent,...business}=wire;
      assert.equal(await verifyCompanyEncryptionRecord(registered.publicSigningJwk,{protocol:'assistant-managed-content/v1',phase:'publication',
        companyId,target:{kind:'task',pass:{companyId,taskId:pass.taskId,passId:pass.passId}},nativeTool:'create_comment',arguments:business,
        commentMentions:encryptedContent.commentMentions},encryptedContent.signature),true);
      return {content:[],structuredContent:{recorded:true}};
    },{context:action=>action({...client,identity:deviceIdentity},host,store)});
    assert.equal(comment.structuredContent.recorded,true);
    const richPayload=[...staged.values()].find(payload=>payload.entityId!==[...staged.keys()][0]);
    const richOpened=await decryptCompanyPayload({encryptedPayload:richPayload,scopePrivateKey:keyPair.privateKey,scopePrivateJwk:scopePrivateEncryptionJwk});
    assert.equal(richOpened.values.body_json.type,'doc');
    const filesRoot=await fs.mkdtemp(path.join(root,'accepted-files-'));
    try{
      const runId=randomUUID(),workspaceId=randomUUID(),projectionId=randomUUID(),manifestFileId=randomUUID(),sourceFileId=randomUUID(),attachmentId=randomUUID();
      const filePath='DELIVERABLE_PATH_CANARY/FILE_NAME_CANARY.txt',workspaceHead='a'.repeat(40);
      const manifest={schemaVersion:1,kind:'agent-workspace-browser-manifest',workspaceId,workspaceHead,projectionId,
        files:[{id:sourceFileId,path:filePath,contentType:'text/plain',sizeBytes:7,plaintextSha256:'b'.repeat(64)}]};
      const sourcePath=path.join(filesRoot,'manifest.json'),destinationPath=path.join(filesRoot,'manifest.trelioe1');
      await fs.writeFile(sourcePath,JSON.stringify(manifest),{mode:0o600});
      await encryptFileToCompanyContainer({sourcePath,destinationPath,scopePublicEncryptionJwk,
        aad:{companyId,scopeId,scopeEpoch:1,entityType:'agent_workspace_browser_manifest',entityId:manifestFileId,entityRevision:1,schemaVersion:1},
        originalName:'manifest',mimeType:'application/json',writerDeviceId:cryptoDeviceId,signingPrivateKey:(await unlockRememberedAgentEncryptionDevice(persisted)).privateKeys.signingPrivateKey});
      const cipher=await fs.readFile(destinationPath);
      commentFileDefinition={schemaVersion:1,runId,workspaceId,workspaceHead,projectionId,projectionFileCount:1,manifestFileId,
        attachmentId,publicUrl:`${identity.origin}/api/companies/encrypted/projects/e-${randomUUID()}/tasks/30/attachments/${attachmentId}/download`,
        ciphertextSha256:createHash('sha256').update(cipher).digest('hex'),ciphertextBase64:cipher.toString('base64')};
      const fileArgs={clientRequestId:randomUUID(),expectedTaskUpdatedAt:new Date().toISOString(),bodyText:'RICH_BODY_CANARY',acceptedFiles:[{runId,filePath}]};
      let published=0;
      const publish=async wire=>{
        published++;assert.equal(wire.acceptedFiles,undefined);assert.equal(wire.encryptedFiles,undefined);
        assert.equal(wire.encryptedContent.commentFiles.length,1);
        assert.equal(wire.encryptedContent.commentFiles[0].sourceFileId,sourceFileId);
        assert.match(wire.encryptedContent.commentFiles[0].filePath,/^~e1:/u);
        assert.match(wire.encryptedContent.commentFiles[0].fileName,/^~e1:/u);
        assert.match(wire.encryptedContent.commentFiles[0].contentType,/^~e1:/u);
        assert.doesNotMatch(JSON.stringify(wire),/RICH_BODY_CANARY|FILE_NAME_CANARY|DELIVERABLE_PATH_CANARY/);
        const {encryptedContent,...business}=wire;
        assert.equal(await verifyCompanyEncryptionRecord(registered.publicSigningJwk,{protocol:'assistant-managed-content/v1',phase:'publication',
          companyId,target:{kind:'task',pass:{companyId,taskId:pass.taskId,passId:pass.passId}},nativeTool:'create_comment',arguments:business,
          commentFiles:encryptedContent.commentFiles,commentMentions:encryptedContent.commentMentions},encryptedContent.signature),true);
        const opened=await decryptCompanyPayload({encryptedPayload:staged.get(wire.bodyJson.$trelioE2ee.id),scopePrivateKey:keyPair.privateKey,scopePrivateJwk:scopePrivateEncryptionJwk});
        assert.equal(opened.values.body_json.content[0].content[0].text,'RICH_BODY_CANARY');
        const linked=opened.values.body_json.content.at(-1).content[0];
        assert.equal(linked.text,'FILE_NAME_CANARY.txt');assert.equal(linked.marks[0].attrs.taskAttachmentId,attachmentId);
        assert.equal(linked.marks[0].attrs.href,commentFileDefinition.publicUrl);
        return {content:[],structuredContent:{receiptId:randomUUID()}};
      };
      await withAssistantManagedContentArguments({...input,name:'create_comment',args:fileArgs},publish);
      await withAssistantManagedContentArguments({...input,name:'create_comment',args:fileArgs},publish);
      assert.equal(published,2,'an explicit retry compares persisted ciphertext but does not internally replay a domain request');
      const validProjection=commentFileDefinition.projectionId;commentFileDefinition.projectionId=randomUUID();
      await assert.rejects(withAssistantManagedContentArguments({...input,name:'create_comment',args:fileArgs},async()=>assert.fail('wrong projection reached MCP')));
      commentFileDefinition.projectionId=validProjection;
      for(const filePath of ['WORKSPACE_CONTEXT.md','worklog/private.md','assistants/someone/WORK.md']){
        await assert.rejects(withAssistantManagedContentArguments({...input,name:'create_comment',args:{...fileArgs,acceptedFiles:[{runId,filePath}]}},async()=>assert.fail('private context attachment reached MCP')));
      }
      await assert.rejects(withAssistantManagedContentArguments({...input,name:'create_comment',args:{...fileArgs,encryptedFiles:[]}},publish),{code:'ASSISTANT_CAPABILITY_UNAVAILABLE'});
      assert.equal(published,2);
    }finally{commentFileDefinition=null;await fs.rm(filesRoot,{recursive:true,force:true});}

    assert.equal(richOpened.values.body_json.content[0].content.at(-1).type,'mention');
    assert.equal(richOpened.values.body_json.content[0].content.at(-1).attrs.id,mentionMemberId,
      'the SAME local canonicalizer stores the current native member ID inside encrypted rich text');
    const noForeign=preparations;
    await assert.rejects(withAssistantManagedContentArguments({...input,name:'update_comment',args:{clientRequestId:randomUUID(),
      expectedTaskUpdatedAt:new Date().toISOString(),commentId:randomUUID(),bodyJson:{type:'doc',content:[{type:'mention',attrs:{id:randomUUID(),entityType:'member'}}]}}},
      async()=>assert.fail('foreign mention cannot reach final native publication')));
    assert.equal(preparations,noForeign,'foreign mention node fails before staging its body');
    await withAssistantManagedContentArguments({...input,name:'update_comment',args:{clientRequestId:randomUUID(),
      expectedTaskUpdatedAt:new Date().toISOString(),commentId:randomUUID(),bodyJson:{type:'doc',content:[{type:'paragraph',content:[
        {type:'mention',attrs:{id:mentionGroupId,entityType:'group',label:'Group'}}]}]}}},async wire=>{
      assert.deepEqual(wire.encryptedContent.commentMentions,{memberIds:[],groupIds:[mentionGroupId]},
        'group metadata contains only its exact native ID, never copied member assignments');
      const payload=staged.get(wire.bodyJson.$trelioE2ee.id),opened=await decryptCompanyPayload({encryptedPayload:payload,
        scopePrivateKey:keyPair.privateKey,scopePrivateJwk:scopePrivateEncryptionJwk});
      assert.equal(opened.values.body_json.content[0].content[0].attrs.id,mentionGroupId);
      return {content:[],structuredContent:{recorded:true}};
    });
    const previewed=await withAssistantManagedContentArguments({...input,name:'get_assistant_owner_question',args:{questionId:randomUUID()}},async()=>({content:[],
      structuredContent:{managedEncryptedContent:{schemaVersion:1,companyId,recipientDeviceId:cryptoDeviceId,envelopeId:envelope.id,scopeId,scopeEpoch:1,
        context:{questionText:`Complete document: ${buildCompanyEncryptedTextMarker(richPayload.entityId,'body_json')}`},encryptedPayloads:[richPayload]}}}));
    assert.match(previewed.structuredContent.questionText,/RICH_BODY_CANARY/);assert.doesNotMatch(previewed.structuredContent.questionText,/\[object Object\]/);
    const metadataStages=preparations,secretId=randomUUID(),sourceTaskId=randomUUID();
    const listedSecrets=await withAssistantManagedContentArguments({...input,name:'continue_assistant_workspace_action',
      args:{schemaVersion:1,operation:'secret_list',parameters:{holder:'company',sourceTaskId,limit:20}}},async wire=>{
        assert.deepEqual(wire.parameters,{holder:'company',sourceTaskId,limit:20});
        assert.equal(wire.encryptedContent.fingerprint,registered.fingerprint);
        assert.equal(wire.encryptedContent.signature,undefined,'metadata read is not staged or signed as a mutation');
        return {content:[],structuredContent:{managedEncryptedContent:{schemaVersion:1,companyId,recipientDeviceId:cryptoDeviceId,
          envelopeId:envelope.id,scopeId,scopeEpoch:1,context:{secrets:[{id:secretId,
            name:buildCompanyEncryptedTextMarker(richPayload.entityId,'body_plain_text'),fields:[]}]},encryptedPayloads:[richPayload]}}};
      });
    assert.match(listedSecrets.structuredContent.secrets[0].name,/RICH_BODY_CANARY/);
    assert.equal(preparations,metadataStages,'the SAME selected-snapshot hydrator adds no payload write or general resolver');
    await assert.rejects(withAssistantManagedContentArguments({...input,name:'continue_assistant_workspace_action',
      args:{schemaVersion:1,operation:'secret_list',parameters:{holder:'company',query:'SECRET_METADATA_PROSE_CANARY'}}},()=>assert.fail('ignored metadata prose reached native HTTP')),
      {code:'ASSISTANT_ENCRYPTED_CONTENT_INVALID'});

    const planned=await withAssistantManagedContentArguments({...input,name:'request_assistant_action',args:{operation:'clear_task_control',
      fields:{controlId:randomUUID()},clientRequestId:randomUUID(),expectedTaskUpdatedAt:new Date().toISOString(),reason:'ACTION_REASON_CANARY'}},async wire=>{
      const {encryptedContent,...business}=wire;
      assert.equal(await verifyCompanyEncryptionRecord(registered.publicSigningJwk,{protocol:'assistant-managed-content/v1',phase:'publication',
        companyId,target:{kind:'task',pass:{companyId,taskId:pass.taskId,passId:pass.passId}},nativeTool:'request_assistant_action',
        arguments:business,action:encryptedContent.action},encryptedContent.signature),true);
      assert.match(encryptedContent.action.snapshot.control.note,/^~e1:/u,'native CAS snapshot keeps its original ciphertext marker');
      const intent=encryptedContent.action.intentJson.$trelioE2ee,opened=await decryptCompanyPayload({encryptedPayload:staged.get(intent.id),
        scopePrivateKey:keyPair.privateKey,scopePrivateJwk:scopePrivateEncryptionJwk});
      assert.equal(opened.values.intent_json.reason,'ACTION_REASON_CANARY');
      assert.equal(opened.values.question_text,'Native preview: ACTION_REASON_CANARY');
      assert.doesNotMatch(JSON.stringify(wire),/ACTION_REASON_CANARY/,'entire final action and original reason are ciphertext before remote MCP');
      return {content:[],structuredContent:{questionId:randomUUID(),state:'pending'}};
    });
    assert.equal(planned.structuredContent.state,'pending');
    const neutralFields={metadataMode:'neutral',cardType:'password',runId:randomUUID(),generatedFields:[{key:'password',generator:'password',length:32}]};
    const neutralAction={operation:'create_private_secret',fields:neutralFields,reason:'NEUTRAL_PRIVATE_PURPOSE_CANARY',
      clientRequestId:randomUUID(),expectedTaskUpdatedAt:new Date().toISOString()};
    const plannedPrivate=await withAssistantManagedContentArguments({...input,name:'request_assistant_action',args:neutralAction},async wire=>{
      assert.deepEqual(wire.fields,neutralFields);assert.doesNotMatch(JSON.stringify(wire),/NEUTRAL_PRIVATE_PURPOSE_CANARY/);
      const ref=wire.encryptedContent.action.intentJson.$trelioE2ee;
      const opened=await decryptCompanyPayload({encryptedPayload:staged.get(ref.id),scopePrivateKey:keyPair.privateKey,scopePrivateJwk:scopePrivateEncryptionJwk});
      assert.equal(opened.values.intent_json.reason,neutralAction.reason);
      assert.deepEqual(opened.values.intent_json.fields,neutralFields);return {content:[],structuredContent:{state:'pending'}};
    });
    assert.equal(plannedPrivate.structuredContent.state,'pending');
    const stageCount=preparations;
    for(const fields of [{...neutralFields,name:'TASK_NAME_CANARY'},{...neutralFields,generatedFields:[{key:'password',generator:'password',length:32,executable:'cmd'}]},
      {...neutralFields,publicDescription:'TASK_DESCRIPTION_CANARY'}, {...neutralFields,cardType:'username'}])
      await assert.rejects(withAssistantManagedContentArguments({...input,name:'request_assistant_action',args:{...neutralAction,fields}},()=>assert.fail('no native mutation')));
    assert.equal(preparations,stageCount,'private text/unknown policy slots never reach preparation HTTP');
    const fieldId=randomUUID(),fieldUpdatedAt=new Date().toISOString(),optionId=randomUUID(),memberId=randomUUID();
    for(const [fieldType,value] of [['text','  FIELD_VALUE_CANARY\n  second line  '],['number',42],['checkbox',false],['date','2026-10-24'],
      ['select',[optionId]],['user',memberId],['group',[memberId]],['user_or_group',{entityType:'member',id:memberId}]]){
      customFieldDefinition={id:fieldId,fieldType,updatedAt:fieldUpdatedAt,...(fieldType==='select'?{optionIds:[optionId]}:{})};
      const expectedField={id:fieldId,fieldType,updatedAt:fieldUpdatedAt};
      const result=await withAssistantManagedContentArguments({...input,name:'update_task_custom_field',args:{
        fieldId,value,clientRequestId:randomUUID(),expectedTaskUpdatedAt:new Date().toISOString()}},async wire=>{
        const {encryptedContent,...business}=wire;
        assert.deepEqual(encryptedContent.customField,expectedField);
        assert.equal(await verifyCompanyEncryptionRecord(registered.publicSigningJwk,{protocol:'assistant-managed-content/v1',phase:'publication',
          companyId,target:{kind:'task',pass:{companyId,taskId:pass.taskId,passId:pass.passId}},nativeTool:'update_task_custom_field',
          arguments:business,customField:expectedField},encryptedContent.signature),true);
        if(fieldType==='text'){
          assert.match(wire.value,/^~e1:/u);assert.doesNotMatch(JSON.stringify(wire),/FIELD_VALUE_CANARY/);
          const entityId=wire.value.split(':')[1];
          const opened=await decryptCompanyPayload({encryptedPayload:staged.get(entityId),scopePrivateKey:keyPair.privateKey,scopePrivateJwk:scopePrivateEncryptionJwk});
          assert.equal(opened.values.value,value,'SAME field protector and payload codec preserve the original text');
        }else assert.deepEqual(wire.value,value,'structural values stay native, never encrypted prose');
        return {content:[],structuredContent:{recorded:true}};
      });
      assert.equal(result.structuredContent.recorded,true);
    }
    for(const [fieldType,value] of [['number','SECRET_NUMBER_CANARY'],['checkbox','SECRET_CHECKBOX_CANARY'],['date','2026-02-30'],
      ['select','UNKNOWN_OPTION_CANARY'],['user','UNKNOWN_USER_CANARY'],['group',['UNKNOWN_GROUP_CANARY']],
      ['user_or_group',{entityType:'member',id:memberId,note:'SECRET_NESTED_CANARY'}],['text','x'.repeat(256)]]){
      customFieldDefinition={id:fieldId,fieldType,updatedAt:fieldUpdatedAt,...(fieldType==='select'?{optionIds:[optionId]}:{})};
      const before=preparations;
      await assert.rejects(withAssistantManagedContentArguments({...input,name:'update_task_custom_field',args:{fieldId,value,
        clientRequestId:randomUUID(),expectedTaskUpdatedAt:new Date().toISOString()}},async()=>assert.fail('malformed value reached business MCP')),
        {code:'ASSISTANT_ENCRYPTED_CONTENT_INVALID'});
      assert.equal(preparations,before,'invalid prose never reaches a payload store or domain call');
    }
    customFieldDefinition={id:randomUUID(),fieldType:'text',updatedAt:fieldUpdatedAt};
    await assert.rejects(withAssistantManagedContentArguments({...input,name:'update_task_custom_field',args:{fieldId,value:'PRIVATE_UNKNOWN_FIELD',
      clientRequestId:randomUUID(),expectedTaskUpdatedAt:new Date().toISOString()}},async()=>assert.fail('foreign field reached MCP')),
      {code:'ASSISTANT_MCP_INVALID_RESPONSE'});
    const registryId=randomUUID(),columnId=randomUUID(),rowIds=[randomUUID(),randomUUID()],keyIds=[randomUUID(),randomUUID()];
    const sourcePayload=async(entityId,values)=>{const aad={companyId,scopeId,scopeEpoch:1,entityType:'api.browser_mutation',entityId,entityRevision:1,schemaVersion:1,purpose:'content'};
      return {...aad,...await encryptCompanyPayload({scopePublicEncryptionJwk,aad,payload:{values}})};};
    const labels=await sourcePayload(columnId,{label:'Text'}),keys=await Promise.all(keyIds.map((id,index)=>sourcePayload(id,{row_key:`REGISTRY_PRIVATE_KEY_${index}`})));
    const registryUpdatedAt=new Date().toISOString();let definitionPages=0;
    operationDefinition=async args=>{
      const offset=args.offset??0;assert.ok(offset===0||offset===1);definitionPages++;
      if(offset)assert.equal(args.expectedRegistryUpdatedAt,registryUpdatedAt);
      const row={id:rowIds[offset],rowKey:buildCompanyEncryptedTextMarker(keyIds[offset],'row_key')};
      return {schemaVersion:1,companyId,recipientDeviceId:cryptoDeviceId,envelopeId:envelope.id,scopeId,scopeEpoch:1,
        context:{schemaVersion:1,operationDefinition:{registryUpdatedAt,nextOffset:offset===0?1:null,
          registryDocument:{id:registryId,type:'registry',projectSlug:null,projectId:null,payload:{registry:{slug:`e-${registryId}`,
            columns:[{key:'text',label:buildCompanyEncryptedTextMarker(columnId,'label'),type:'text'}]},rows:[row]}},
          registryRowLocators:{[registryId]:{[row.id]:row.rowKey}}}},encryptedPayloads:[labels,keys[offset]]};
    };
    await withAssistantManagedContentArguments({...input,name:'execute_assistant_operation',args:{operation:'upsert_registry_rows',
      arguments:{registrySlug:`e-${registryId}`,rows:[{rowKey:'REGISTRY_PRIVATE_KEY_1',expectedRevision:1,values:{text:'REGISTRY_PRIVATE_TEXT'}}],changeSummary:'Update'},
      clientRequestId:randomUUID(),expectedTaskUpdatedAt:new Date().toISOString()}},async wire=>{
      assert.equal(wire.arguments.rows[0].rowKey,buildCompanyEncryptedTextMarker(keyIds[1],'row_key'),'the second page retains its original source locator after hydration');
      assert.doesNotMatch(JSON.stringify(wire),/REGISTRY_PRIVATE_KEY|REGISTRY_PRIVATE_TEXT/);
      const marker=wire.arguments.rows[0].values.text,opened=await decryptCompanyPayload({encryptedPayload:staged.get(marker.split(':')[1]),scopePrivateKey:keyPair.privateKey,scopePrivateJwk:scopePrivateEncryptionJwk});
      assert.equal(Object.values(opened.values)[0],'REGISTRY_PRIVATE_TEXT');return {content:[],structuredContent:{recorded:true}};
    });
    assert.equal(definitionPages,2);operationDefinition=null;
    const vector=['send','--account',randomUUID(),'--chat','123','--text','ARGV_TEXT_CANARY \n exact spacing'];
    const vectorArgs={schemaVersion:1,operation:'skill_run',parameters:{companyId,skillId:'signed-fixture',releaseId:randomUUID(),
      runtimeSessionId:randomUUID(),arguments:vector}};
    const protectedVector=await withAssistantManagedContentArguments({...input,name:'continue_assistant_workspace_action',args:vectorArgs},async wire=>{
      const {encryptedContent,...business}=wire;
      assert.equal(await verifyCompanyEncryptionRecord(registered.publicSigningJwk,{protocol:'assistant-managed-content/v1',phase:'publication',
        companyId,target:{kind:'task',pass:{companyId,taskId:pass.taskId,passId:pass.passId}},nativeTool:'continue_assistant_workspace_action',arguments:business},
        encryptedContent.signature),true);
      assert.deepEqual(wire.parameters.arguments,[]);assert.doesNotMatch(JSON.stringify(wire),/ARGV_TEXT_CANARY/);
      const marker=wire.parameters.encryptedArguments.$trelioE2ee??wire.parameters.encryptedArguments[0].$trelioE2ee;
      assert.equal(marker.field,'skill_arguments_json');
      const payload=staged.get(marker.id),opened=await decryptCompanyPayload({encryptedPayload:payload,
        scopePrivateKey:keyPair.privateKey,scopePrivateJwk:scopePrivateEncryptionJwk});
      assert.deepEqual(opened.values.skill_arguments_json,vector,'the exact whole vector uses the SAME payload codec');
      return {content:[],structuredContent:{managedEncryptedContent:{schemaVersion:1,companyId,recipientDeviceId:cryptoDeviceId,
        envelopeId:envelope.id,scopeId,scopeEpoch:1,context:{prepared:true,localAction:{schemaVersion:1,operation:'skill_run',parameters:wire.parameters},
          scope:{companyId,taskId:pass.taskId,passId:pass.passId,assistantUserId:identity.assistantId,deviceId:identity.deviceId}},encryptedPayloads:[payload]}}};
    });
    assert.deepEqual(protectedVector.structuredContent.localAction.parameters,vectorArgs.parameters,
      'ordinary continuation receives the original vector before the SAME signed policy/account/process execution');
    assert.equal(Object.hasOwn(protectedVector.structuredContent.localAction.parameters,'encryptedArguments'),false);
    const {createAssistantWorkspaceExecutor}=await import('../host-runtime/scripts/trelio-assistant-entry.mjs');
    let executions=0;
    const executor=await createAssistantWorkspaceExecutor({configDirectory:root,runPlan:async plan=>{
      executions++;assert.equal(plan.localAction.operation,'skill_run');
      assert.deepEqual(plan.localAction.parameters.arguments,vector,'SAME continuation validator/executor sees the opened original vector');
      assert.equal(Object.hasOwn(plan.localAction.parameters,'encryptedArguments'),false);
      return {operation:'skill_run',exitCode:0};
    }});
    await executor.execute(protectedVector.structuredContent);assert.equal(executions,1);

    await assert.rejects(withAssistantManagedContentArguments({...input,name:'continue_assistant_workspace_action',args:vectorArgs},async()=>({
      content:[],structuredContent:{prepared:true,localAction:{operation:'skill_run',parameters:{arguments:vector}}}})),{code:'ASSISTANT_MCP_INVALID_RESPONSE'},
      'a plaintext plan or missing native-selected bundle cannot execute');
    for(const args of [{...vectorArgs,operation:'secret_skill_run'},
      {...vectorArgs,parameters:{...vectorArgs.parameters,encryptedArguments:vector}},
      {...vectorArgs,parameters:{...vectorArgs.parameters,arguments:[]}}])
      await assert.rejects(withAssistantManagedContentArguments({...input,name:'continue_assistant_workspace_action',args},async()=>assert.fail('invalid vector reached native MCP')));
    // Isolate the managed carrier between two independently exercised native
    // contracts: actual signed/TRELIOE1 inspector/child (source-reader suite)
    // and actual PostgreSQL P256/grant/consume (backend dispatch suite).
    const command={id:'login',purpose:'authenticate',arguments:['login','PRIVATE_RECIPE_ARGV_CANARY'],bindingKey:'credential',fieldKey:'value',environmentVariable:'TRELIO_SERVICE_PASSWORD'};
    const privateArgs={schemaVersion:1,operation:'secret_skill_prepare',parameters:{secretId:randomUUID(),runId:randomUUID(),fieldKey:command.fieldKey,
      environmentVariable:command.environmentVariable,skill:{companyId,skillId:'signed-fixture',releaseId:randomUUID(),runtimeSessionId:randomUUID(),commandId:command.id}}};
    const common=await import('../host-runtime/scripts/trelio-workspace.mjs');
    const privateSkillPreparation={parameters:{...privateArgs.parameters,encryptionFingerprint:registered.fingerprint},privateRuntime:true,recipe:command};
    let privateCalls=0;
    let inspections=0;host.configurationDirectory=root;
    const protectedPrivate=await withProductionAssistantManagedContent({name:'continue_assistant_workspace_action',args:privateArgs},async wire=>{
      privateCalls++;assert.doesNotMatch(JSON.stringify(wire),/PRIVATE_RECIPE_ARGV_CANARY/);
      assert.equal(Object.hasOwn(wire,'secretRecipe'),false,'host metadata stays inside the existing hidden envelope');
      const {encryptedContent,...business}=wire,recipe=encryptedContent.secretRecipe;
      assert.equal(await verifyCompanyEncryptionRecord(registered.publicSigningJwk,{protocol:'assistant-managed-content/v1',phase:'publication',companyId,
        target:{kind:'task',pass:{companyId,taskId:pass.taskId,passId:pass.passId}},nativeTool:'continue_assistant_workspace_action',arguments:business,secretRecipe:recipe},encryptedContent.signature),true);
      const marker=recipe.command.$trelioE2ee;
      const opened=await decryptCompanyPayload({encryptedPayload:staged.get(marker.id),scopePrivateKey:keyPair.privateKey,scopePrivateJwk:scopePrivateEncryptionJwk});
      assert.deepEqual(opened.values.skill_setup_command_json,command,'whole original recipe uses the existing payload codec');
      return {content:[],structuredContent:{prepared:true,localAction:{schemaVersion:1,operation:'secret_skill_run',runIdentity:{workspaceId:randomUUID(),runId:privateArgs.parameters.runId},
        parameters:{grantId:randomUUID(),fieldKey:command.fieldKey,environmentVariable:command.environmentVariable,
          skill:{...privateArgs.parameters.skill,arguments:recipe.command}}}}};
    },{context:action=>action({...client,identity},host,store),withProfile:async(action,options)=>{
      assert.equal(options.encryptedSkillRead.projectId,null);inspections++;
      return action({identity,preparePrivateSkillArguments:async(parameters,_signal,config)=>{
        assert.equal(config.inspectRecipe,true);assert.deepEqual(parameters,privateArgs.parameters);return privateSkillPreparation;}});
    }});
    assert.deepEqual(protectedPrivate.structuredContent.localAction.parameters.skill.arguments,command.arguments);
    assert.equal(privateCalls,1,'only one native preparation, never a consume or provider launch');assert.equal(inspections,1);
    delete host.configurationDirectory;
    // The production facade owns an empty lock directory; remove that exact
    // fixture directory before the independent no-canary self-test assertions.
    await fs.rm(path.join(root,'digital-assistants'),{recursive:true,force:true});
    const exercisePersonalProfile=async()=>{
      const profile={clientRequestId:randomUUID(),expectedRevisionId:null,instructionsMarkdown:'PROFILE_RUNTIME_CANARY\r\n',
        changeSummary:'PROFILE_RUNTIME_SUMMARY_CANARY',reason:'PROFILE_RUNTIME_REASON_CANARY'};
      let calls=0;
      const result=await withAssistantManagedContentArguments({...input,name:'request_assistant_profile_update',args:profile},async wire=>{
        calls++;assert.doesNotMatch(JSON.stringify(wire),/PROFILE_RUNTIME_/);
        const {encryptedContent,...business}=wire,active=await host.readActivePass();
        const target=active.kind==='source_intake'?{kind:'source_intake',pass:{companyId,sourceId:active.sourceId,intakeId:active.passId}}
          :{kind:'task',pass:{companyId,taskId:pass.taskId,passId:pass.passId}};
        assert.equal(await verifyCompanyEncryptionRecord(registered.publicSigningJwk,{protocol:'assistant-managed-content/v1',
          phase:'publication',companyId,target,nativeTool:'request_assistant_profile_update',arguments:business,action:encryptedContent.action},encryptedContent.signature),true);
        assert.match(encryptedContent.action.questionText,/^~e1:/u);assert.ok(encryptedContent.action.intentJson);
        return {content:[],structuredContent:{state:'pending',questionId:randomUUID()}};
      });
      assert.equal(result.structuredContent.state,'pending');assert.equal(calls,1,'planning never performs an automatic owner approval or publication');
      const before=preparations;
      await assert.rejects(withAssistantManagedContentArguments({...input,name:'request_assistant_profile_update',
        args:{...profile,clientRequestId:randomUUID(),instructionsMarkdown:'я'.repeat(8192)}},()=>assert.fail('oversized profile was sent')),
        {code:'LOCAL_ACTION_AGENT_INSTRUCTIONS_TOO_LARGE'});
      assert.equal(preparations,before,'same shared 16-KiB guard runs before content staging');
    };
    await exercisePersonalProfile();
    const cancellation={runId:randomUUID(),reason:'CANCEL_REASON_CANARY'};
    let cancellationCalls=0,cancellationMarker=null;
    const cancelSend=async wire=>{
      cancellationCalls++;
      assert.doesNotMatch(JSON.stringify(wire),/CANCEL_REASON_CANARY/);
      assert.match(wire.reason,/^~e1:[0-9a-f-]{36}:cancellation_reason~$/u);
      if(cancellationMarker)assert.equal(wire.reason,cancellationMarker,'same Run/intent keeps its immutable opaque audit reference');
      cancellationMarker=wire.reason;
      const {encryptedContent,...argumentsValue}=wire;
      assert.equal(await verifyCompanyEncryptionRecord(registered.publicSigningJwk,{protocol:'assistant-managed-content/v1',
        phase:'publication',companyId,target:{kind:'task',pass:{companyId,taskId:pass.taskId,passId:pass.passId}},
        nativeTool:'cancel_agent_workspace_run',arguments:argumentsValue},encryptedContent.signature),true);
      if(cancellationCalls===1)throw new Error('SYNTHETIC_CANCELLATION_RESPONSE_LOST');
      return {content:[],structuredContent:{run:{id:cancellation.runId,status:'cancelled'}}};
    };
    await assert.rejects(withAssistantManagedContentArguments({...input,name:'cancel_agent_workspace_run',args:cancellation},cancelSend),/RESPONSE_LOST/);
    assert.equal(cancellationCalls,1,'no automatic business retry follows a lost cancellation response');
    await withAssistantManagedContentArguments({...input,name:'cancel_agent_workspace_run',args:cancellation},cancelSend);
    assert.equal(cancellationCalls,2,'explicit recovery opens the SAME selected stored ciphertext and compares the original reason locally');
    const cancellationPayload=staged.get(cancellationMarker.slice(4,40));
    assert.equal(cancellationPayload.entityType,'agent_workspace.cancellation');
    assert.equal(cancellationPayload.aad.entityType,'agent_workspace.cancellation');
    await assert.rejects(withAssistantManagedContentArguments({...input,name:'cancel_agent_workspace_run',
      args:{...cancellation,reason:'CANCEL_DIFFERENT_CANARY'}},cancelSend));
    assert.equal(cancellationCalls,2,'a different reason cannot silently adopt the staged immutable intent');
    const intake={schemaVersion:1,kind:'source_intake',assistantId:identity.assistantId,deviceId:identity.deviceId,companyId,
      sourceId:randomUUID(),sourceRevision:3,passId:randomUUID(),deliveryId:randomUUID(),eventId:randomUUID(),threadId:randomUUID()};
    let intakeState='leased',intakeReads=0;
    host.readActivePass=async()=>intake;
    client.readSourceIntake=async()=>{intakeReads++;return {state:intakeState,threadId:intake.threadId,eventId:intake.eventId,
      sourceRevision:intake.sourceRevision,leaseExpiresAt:new Date(Date.now()+600000).toISOString()};};
    try{
      await exercisePersonalProfile();
      const result=await withAssistantManagedContentArguments({...input,name:'resolve_assistant_intake',args:{decision:'create_task',
        intakePass:{companyId,sourceId:intake.sourceId,intakeId:intake.passId},clientRequestId:intake.passId,projectId:randomUUID(),
        fields:{title:'New owner goal'}}},async wire=>{
        assert.equal(Object.hasOwn(wire,'taskPass'),false,'taskless intake never constructs a fake task profile');
        assert.deepEqual(wire.intakePass,{companyId,sourceId:intake.sourceId,intakeId:intake.passId});
        assert.match(wire.fields.title,/^~e1:/u);intakeState='created';
        return {content:[],structuredContent:{state:'created',receiptId:randomUUID(),taskId:randomUUID()}};
      });
      assert.equal(result.structuredContent.state,'created');assert.ok(intakeReads>=3,'terminal native read-back is not treated as an executable lease');
      intakeState='leased';
      const reply=await withAssistantManagedContentArguments({...input,name:'resolve_assistant_intake',args:{
        decision:'reply_owner',replyText:'OWNER_REPLY_BODY_CANARY',clientRequestId:intake.passId,
        intakePass:{companyId,sourceId:intake.sourceId,intakeId:intake.passId}}},async wire=>{
        assert.doesNotMatch(JSON.stringify(wire),/OWNER_REPLY_BODY_CANARY/);
        assert.match(wire.replyText,/^~e1:[0-9a-f-]{36}:reply_text~$/u);
        intakeState='reply_pending';return {content:[],structuredContent:{state:'reply_pending',receiptId:randomUUID()}};
      });
      assert.equal(reply.structuredContent.state,'reply_pending');
      intakeState='leased';
      const creationProjectId=randomUUID();
      const creationContext=(configured=false)=>({content:[],structuredContent:{managedEncryptedContent:{
        schemaVersion:1,companyId,recipientDeviceId:cryptoDeviceId,envelopeId:envelope.id,scopeId,scopeEpoch:1,
        context:{projectId:creationProjectId,sourceRead:{projectId:configured?creationProjectId:null},
          metadata:{structuredContent:{project:{id:creationProjectId},creatorFieldsCanary:'COMPLETE_CREATOR_CORE'},content:[]},
          creationAuthority:{company:{id:companyId,slug:'encrypted'},viewer:{memberId:randomUUID()},
            projects:[{id:creationProjectId,slug:'selected-project'}],instructions:{company:{compiledMarkdown:'COMPANY_SCOPE_RULES'},
              projects:[{projectId:creationProjectId,snapshot:{compiledMarkdown:`COMPANY_SCOPE_RULES\nPROJECT_SCOPE_RULES ${buildCompanyEncryptedTextMarker(richPayload.entityId,'body_plain_text')}`}}],userProfile:null}}},
        encryptedPayloads:[richPayload]}}});
      // Explicit project reads and owner-configured project sources retain all
      // project authority once, rather than applying an eligible project's
      // rules to an unrelated company question or duplicating full metadata.
      for(const configured of [false,true]){
        const selected=await withAssistantManagedContentArguments({...input,name:'get_assistant_intake_context',args:{
          intakePass:{companyId,sourceId:intake.sourceId,intakeId:intake.passId},...(configured?{}:{projectId:creationProjectId})}},
          async()=>creationContext(configured));
        assert.equal(selected.structuredContent.effectiveInstructions.scope.project.id,creationProjectId);
        assert.match(selected.structuredContent.effectiveInstructions.layers[0].markdown,/COMPANY_SCOPE_RULES.*PROJECT_SCOPE_RULES.*RICH_BODY_CANARY/su);
        assert.equal(selected.structuredContent.metadata.structuredContent.effectiveInstructions,undefined);
        assert.deepEqual(selected.structuredContent.metadata.content,[]);
        assert.equal(selected.structuredContent.metadata.structuredContent.creatorFieldsCanary,'COMPLETE_CREATOR_CORE');
      }
      const companyContext=creationContext();
      const companyValue=companyContext.structuredContent.managedEncryptedContent.context;
      companyValue.metadata=null;companyValue.metadataNextCall={tool:'get_assistant_intake_context',arguments:{projectId:creationProjectId}};
      companyValue.creationAuthority.projects=[];companyValue.creationAuthority.instructions.projects=[];
      companyContext.structuredContent.managedEncryptedContent.encryptedPayloads=[];
      const companyRead=await withAssistantManagedContentArguments({...input,name:'get_assistant_intake_context',args:{
        intakePass:{companyId,sourceId:intake.sourceId,intakeId:intake.passId}}},async()=>companyContext);
      assert.equal(companyRead.structuredContent.effectiveInstructions.scope.project,null);
      assert.match(companyRead.structuredContent.effectiveInstructions.layers[0].markdown,/COMPANY_SCOPE_RULES/u);
      assert.doesNotMatch(JSON.stringify(companyRead),/PROJECT_SCOPE_RULES/u);
      assert.deepEqual(companyRead.structuredContent.metadataNextCall,{tool:'get_assistant_intake_context',arguments:{projectId:creationProjectId}});
      await assert.rejects(withAssistantManagedContentArguments({...input,name:'get_assistant_intake_context',args:{
        intakePass:{companyId,sourceId:intake.sourceId,intakeId:intake.passId},projectId:randomUUID()}},async()=>creationContext()),/INVALID_RESPONSE/);
      intake.intakeKind='route_existing';intake.eventIds=[intake.eventId,randomUUID()];intakeState='leased';
      const projectId=randomUUID(),taskId=randomUUID();
      client.readSourceIntake=async()=>({state:intakeState,kind:'route_existing',eventIds:intake.eventIds,threadId:intake.threadId,eventId:intake.eventId,
        sourceRevision:intake.sourceRevision,leaseExpiresAt:new Date(Date.now()+600000).toISOString()});
      const context=await withAssistantManagedContentArguments({...input,name:'get_assistant_intake_context',
        args:{intakePass:{companyId,sourceId:intake.sourceId,intakeId:intake.passId}}},async()=>({content:[],structuredContent:{managedEncryptedContent:{
          schemaVersion:1,companyId,recipientDeviceId:cryptoDeviceId,envelopeId:envelope.id,scopeId,scopeEpoch:1,
          context:{kind:'route_existing',projectId,candidates:[{taskId,title:buildCompanyEncryptedTextMarker(richPayload.entityId,'body_plain_text')}],
            creationAuthority:{company:{id:companyId,slug:'encrypted'},viewer:{memberId:randomUUID()},projects:[{id:projectId,slug:'selected-project'}],
              instructions:{company:{compiledMarkdown:'COMPANY_RULES'},projects:[{projectId,snapshot:{compiledMarkdown:`SELECTED_PROJECT ${buildCompanyEncryptedTextMarker(richPayload.entityId,'body_plain_text')}`}}],userProfile:null}}},
          encryptedPayloads:[richPayload]}}}));
      assert.match(context.structuredContent.candidates[0].title,/RICH_BODY_CANARY/);
      assert.equal(context.structuredContent.effectiveInstructions.scope.project.id,projectId);
      assert.match(context.structuredContent.effectiveInstructions.layers[0].markdown,/SELECTED_PROJECT.*RICH_BODY_CANARY/);
      assert.equal(context.structuredContent.creationAuthority,undefined,'SAME selected bundle hydrator exposes authority once, without general payload resolve');
      // History uses the signed source runtime after native E2EE admission;
      // unlike the candidate read it carries no creation/rule documents. It
      // must still match this specific recipient, source, batch and project.
      const locator={companyId,sourceId:intake.sourceId,intakeId:intake.passId},historyRequest={...input,
        name:'get_assistant_intake_context',args:{intakePass:locator,history:{}}};
      const historyRead={schemaVersion:1,kind:'conversation_history',...locator,projectId,sourceRevision:intake.sourceRevision,
        localAccountId:randomUUID(),skillId:'telegram-mtproto',threadId:intake.threadId,eventId:intake.eventId,eventIds:intake.eventIds};
      const historyValue={schemaVersion:1,kind:'route_existing',companyId,projectId,sourceRead:historyRead};
      const historyResult=(context,recipient=cryptoDeviceId)=>({content:[],structuredContent:{managedEncryptedContent:{
        schemaVersion:1,companyId,recipientDeviceId:recipient,envelopeId:envelope.id,scopeId,scopeEpoch:1,context,encryptedPayloads:[]}}});
      const admitted=await withAssistantManagedContentArguments(historyRequest,async wire=>{
        assert.deepEqual(wire.history,{});return historyResult(historyValue);
      });
      assert.deepEqual(admitted.structuredContent,historyValue);
      await assert.rejects(withAssistantManagedContentArguments(historyRequest,async()=>({content:[],structuredContent:historyValue})),/INVALID_RESPONSE/);
      const extra=historyResult(historyValue);extra.structuredContent.managedEncryptedContent.encryptedPayloads=[richPayload];
      await assert.rejects(withAssistantManagedContentArguments(historyRequest,async()=>extra),/INVALID_RESPONSE/);
      await assert.rejects(withAssistantManagedContentArguments(historyRequest,async()=>historyResult(historyValue,randomUUID())),/INVALID_RESPONSE/);
      await assert.rejects(withAssistantManagedContentArguments(historyRequest,async()=>historyResult({...historyValue,
        sourceRead:{...historyRead,eventIds:[randomUUID()]}})),/INTAKE_CHANGED/);
      await assert.rejects(withAssistantManagedContentArguments(historyRequest,async()=>historyResult({...historyValue,projectId:randomUUID()})),/INTAKE_CHANGED/);
      const beforeTriage=preparations;
      await assert.rejects(withAssistantManagedContentArguments({...input,name:'resolve_assistant_intake',args:{decision:'create_task',clientRequestId:intake.passId,fields:{title:'UNAUTHORIZED_TRIAGE_TITLE'}}},()=>assert.fail('triage cannot stage a new task')),/CAPABILITY_UNAVAILABLE/);
      assert.equal(preparations,beforeTriage,'owner creation fields cannot reach staging under a triage role');

    }finally{host.readActivePass=async()=>pass;}
    for(mode of ['recipient','epoch','ciphertext','public_key','revoke']){
      await assert.rejects(prepareAssistantCompanyEncryption(input));
      assert.equal(posts,1,'malformed keys or revoked authority never reset/re-register the persisted device');
      assert.deepEqual(await fs.readdir(root),[],'failed opening/self-test retains no canary files');
    }
  }finally{
    globalThis.fetch=previousFetch;
    for(const [key,value] of Object.entries(previousTmp)){if(value===undefined)delete process.env[key];else process.env[key]=value;}
    await fs.rm(root,{recursive:true,force:true});
  }
});

test('pending registration mode is not available to a human or a caller-provided setup flag',async()=>{
  const previousFetch=globalThis.fetch;let calls=0;
  globalThis.fetch=async()=>{calls++;throw new Error('must not reach HTTP');};
  try{
    for(const options of [{allowPendingRegistration:true},{registrationOnly:true},{allowPendingRegistration:'yes'}]){
      await assert.rejects(ensureCompanyEncryptionContext({origin:'https://key-ready.test',token:'synthetic',
        company:{id:randomUUID(),slug:'encrypted'},...options}),{code:'ASSISTANT_WORKSPACE_PROFILE_DENIED'});
    }
    assert.equal(calls,0);
  }finally{globalThis.fetch=previousFetch;}
});

test('enrollment refuses a foreign company/viewer before creating a managed key and never opens a human form',async()=>{
  const identity={schemaVersion:1,origin:'https://enrollment-denial.test',assistantId:randomUUID(),deviceId:randomUUID()},companyId=randomUUID();
  const store=memoryStore();await store.put({origin:identity.origin,kind:'device',id:identity.assistantId},
    {assistantId:identity.assistantId,deviceId:identity.deviceId,credential:`tda_${'d'.repeat(43)}`,expiresAt:1});
  const input={identity,host:{readIdentity:async()=>identity},client:{companies:async()=>[{companyId,encryptionState:'encrypted'}]},
    store,companyId,companySlug:'encrypted',lockDirectory:os.tmpdir(),lock:async(_file,action)=>action()};
  const previousFetch=globalThis.fetch;let mismatch='company',calls=0;
  globalThis.fetch=async()=>{calls++;return new Response(JSON.stringify({state:'encrypted',suite:'trelio-e2ee-v1',
    company:{id:mismatch==='company'?randomUUID():companyId,slug:'encrypted'},viewer:{userId:mismatch==='viewer'?randomUUID():identity.assistantId}}),
    {headers:{'content-type':'application/json'}});};
  try{
    for(mismatch of ['company','viewer']){
      await assert.rejects(prepareAssistantCompanyEncryption(input),{code:'ASSISTANT_WORKSPACE_PROFILE_DENIED'});
      assert.equal(await store.get({origin:identity.origin,kind:'company_encryption',id:companyId,deviceId:identity.deviceId}),null);
    }
    assert.equal(calls,2);
    for(const bad of [{companyId:'not-a-uuid'},{companySlug:'bad\nslug'},{companySlug:''}])await assert.rejects(prepareAssistantCompanyEncryption({...input,...bad}),{code:'ASSISTANT_TRANSPORT_INVALID_INPUT'});
    assert.equal(calls,2,'invalid input does not reach HTTP');
  }finally{globalThis.fetch=previousFetch;}
});
test('fixed HTTPS requests omit cookies, refuse redirects and redact raw failures', async () => {
  let count=0;
  const http=createAssistantHttp({ origin:'https://assistant.test',fetchImpl:async(url,options)=>{
    count++; assert.equal(url,'https://assistant.test/api/digital-assistants/runtime/companies');
    assert.equal(options.redirect,'error'); assert.equal(options.credentials,'omit'); assert.equal(options.cache,'no-store');
    assert.equal(options.headers.authorization,`Bearer tda_${'a'.repeat(43)}`);
    return new Response(JSON.stringify({code:'ASSISTANT_DEVICE_REVOKED',message:'PRIVATE SERVER TEXT'}),{status:401,headers:{'content-type':'application/json'}});
  } });
  await assert.rejects(http('companies',undefined,`tda_${'a'.repeat(43)}`),error=>error.code==='ASSISTANT_DEVICE_REVOKED' && error.status===401 && !error.message.includes('PRIVATE'));
  await assert.rejects(http('https://other.test',{},`tda_${'a'.repeat(43)}`),/INVALID_INPUT/); assert.equal(count,1);
  await assert.rejects(http('companies',undefined),/INVALID_INPUT/);
  assert.throws(()=>createAssistantHttp({origin:'https://assistant.test/path'}),/INVALID_INPUT/);
  const broken=createAssistantHttp({origin:'https://assistant.test',fetchImpl:async()=>{throw new Error('PRIVATE URL TOKEN');}});
  await assert.rejects(broken('companies',undefined,`tda_${'a'.repeat(43)}`),error=>error.message==='ASSISTANT_TRANSPORT_UNAVAILABLE');
});

test('native pre-handler rate limiting has a closed distinct result and never retries HTTP',async()=>{
  for(const [status,code,expected] of [[429,'REQUEST_RATE_LIMITED','ASSISTANT_TRANSPORT_RATE_LIMITED'],
    [403,'REQUEST_RATE_LIMITED','ASSISTANT_TRANSPORT_REJECTED'],[429,'OTHER_PRIVATE_CODE','ASSISTANT_TRANSPORT_REJECTED']]){
    let calls=0;
    const http=createAssistantHttp({origin:'https://assistant.test',fetchImpl:async()=>{
      calls++;return new Response(JSON.stringify({code,message:'PRIVATE SERVER TEXT'}),
        {status,headers:{'content-type':'application/json','retry-after':'60'}});
    }});
    await assert.rejects(http('passRead',{companyId:randomUUID(),taskId:randomUUID(),passId:randomUUID()},`tda_${'a'.repeat(43)}`),
      error=>error.code===expected&&error.status===status&&!error.message.includes('PRIVATE'));
    assert.equal(calls,1,'rate limiting does not repeat a request or issue a new pass/proof');
  }
});

test('fixed control-plane task admission carries the current loader version independently of model body fields',async()=>{
  const {getHostRuntimeVersion}=await import('../host-runtime/scripts/trelio-component-versions.mjs');
  const paths=['task','task/claim','schedule','task-pass/begin'];let calls=0;
  const http=createAssistantHttp({origin:'https://assistant.test',fetchImpl:async(url,options)=>{
    const route=paths[calls++];
    assert.equal(url,'https://assistant.test/api/digital-assistants/runtime/'+route);
    assert.equal(options.headers['x-trelio-assistant-start-protocol'],route==='task-pass/begin'?'1':undefined);
    assert.equal(options.headers['x-trelio-host-runtime-version'],getHostRuntimeVersion());
    assert.notEqual(options.headers['x-trelio-host-runtime-version'],'999.0.0');
    assert.equal(options.headers.authorization,`Bearer tda_${'a'.repeat(43)}`);
    assert.equal(options.redirect,'error');assert.equal(options.credentials,'omit');
    return new Response('{}',{headers:{'content-type':'application/json'}});
  }});
  for(const operation of ['task','claim','report','passBegin'])await http(operation,
    {hostRuntimeVersion:'999.0.0','x-trelio-host-runtime-version':'999.0.0'},`tda_${'a'.repeat(43)}`);
  assert.equal(calls,4,'one request per explicit operation, no version negotiation/retry');
});

test('device client loads only its exact private slot and projects server content away', async () => {
  const origin='https://assistant.test',assistantId=randomUUID(),deviceId=randomUUID(),companyId=randomUUID(),memberId=randomUUID();
  const store=memoryStore(); await store.put({origin,kind:'device',id:assistantId},{assistantId,deviceId,credential:`tda_${'a'.repeat(43)}`,expiresAt:10000});
  let calls=0;
  const client=createAssistantDeviceClient({origin,assistantId,deviceId,store,now:()=>100,http:async(operation,_body,credential)=>{
    calls++; assert.equal(operation,'companies'); assert.match(credential,/^tda_/u);
    return {assistantUserId:assistantId,bindingId:deviceId,companies:[{id:companyId,memberId,encryptionState:null,secret:'PRIVATE',slug:'PRIVATE'}]};
  }});
  assert.deepEqual(await client.companies(),[{companyId,memberId,companySlug:'PRIVATE',encryptionState:null,execution:{state:'unconfigured',configuration:null,policyRevisionId:null}}]);
  const other=createAssistantDeviceClient({origin,assistantId,deviceId:randomUUID(),store,http:async()=>{calls++;},now:()=>100});
  await assert.rejects(other.companies(),/DEVICE_REQUIRED/); assert.equal(calls,1);
});

test('owner identity reads use the fixed device-only endpoint and preserve opaque provider ids', async () => {
  const origin='https://assistant.test', assistantId=randomUUID(), deviceId=randomUUID(), ownerUserId=randomUUID();
  const store=memoryStore(), credential=`tda_${'i'.repeat(43)}`;
  await store.put({origin,kind:'device',id:assistantId},{assistantId,deviceId,credential,expiresAt:1});
  let calls=0;
  const bindingId=randomUUID(), externalUserId='900719925474099312345';
  const raw={schemaVersion:1,assistantUserId:assistantId,ownerUserId,bindingRevision:'a'.repeat(64),identities:[
    {bindingId,provider:'telegram',externalUserId,username:'PRIVATE_USERNAME',payload:{token:'PRIVATE_TOKEN'}},
  ],notificationPreferences:{private:'PRIVATE_PREFS'}};
  const signal=new AbortController().signal;
  const http=createAssistantHttp({origin,fetchImpl:async(url,options)=>{
    calls++;
    assert.equal(url,`${origin}/api/digital-assistants/runtime/owner-identities`);
    assert.equal(options.method,'GET'); assert.equal(options.body,undefined);
    assert.equal(options.headers.authorization,`Bearer ${credential}`);
    assert.equal(options.credentials,'omit'); assert.equal(options.redirect,'error');
    assert.equal(options.cache,'no-store'); assert.ok(options.signal);
    return new Response(JSON.stringify(raw),{headers:{'content-type':'application/json'}});
  }});
  const client=createAssistantDeviceClient({origin,assistantId,deviceId,store,http});
  const result=await client.ownerIdentities(signal);
  assert.deepEqual(result,{schemaVersion:1,assistantUserId:assistantId,ownerUserId,bindingRevision:'a'.repeat(64),
    identities:[{bindingId,provider:'telegram',externalUserId}]});
  assert.ok(!JSON.stringify(result).includes('PRIVATE'));
  assert.ok(Object.isFrozen(result)); assert.ok(Object.isFrozen(result.identities)); assert.ok(Object.isFrozen(result.identities[0]));
  assert.throws(()=>{result.identities[0].externalUserId='another';},TypeError);
  // Unlink/relink must be visible immediately. A previously returned result is
  // independent of the next read and never functions as an admission cache.
  raw.identities=[]; raw.bindingRevision='b'.repeat(64);
  const absent=await client.ownerIdentities();
  assert.deepEqual(absent.identities,[]); assert.equal(absent.bindingRevision,'b'.repeat(64));
  assert.equal(result.identities[0].externalUserId,externalUserId); assert.equal(calls,2);
});

test('malformed, ambiguous or unavailable owner bindings never become an empty identity list', async () => {
  const origin='https://assistant.test',assistantId=randomUUID(),deviceId=randomUUID(),ownerUserId=randomUUID(),store=memoryStore();
  await store.put({origin,kind:'device',id:assistantId},{assistantId,deviceId,credential:`tda_${'j'.repeat(43)}`,expiresAt:1});
  const row={bindingId:randomUUID(),provider:'telegram',externalUserId:'321'};
  const valid={schemaVersion:1,assistantUserId:assistantId,ownerUserId,bindingRevision:'c'.repeat(64),identities:[row]};
  let response=valid,calls=0;
  const client=createAssistantDeviceClient({origin,assistantId,deviceId,store,http:async()=>{
    calls++; if(response instanceof Error)throw response; return response;
  }});
  const malformed=[null,{}, {...valid,schemaVersion:2},{...valid,assistantUserId:randomUUID()},
    {...valid,ownerUserId:assistantId},{...valid,ownerUserId:'broken'}, {...valid,bindingRevision:'not-a-hash'},
    {...valid,identities:null},{...valid,identities:[row,{...row,bindingId:randomUUID()}]},
    {...valid,identities:[row,{...row,provider:'max'}]},
    ...['email','Telegram','@owner_alias'].map(provider=>({...valid,identities:[{...row,provider}]})),
    ...['',' 321','321\n','x'.repeat(257),321].map(externalUserId=>({...valid,identities:[{...row,externalUserId}]})),
    {...valid,identities:[{...row,bindingId:'bad'}]},
  ];
  for(response of malformed)await assert.rejects(client.ownerIdentities(),error=>error.code==='ASSISTANT_TRANSPORT_INVALID_RESPONSE');
  response=new AssistantTransportError('ASSISTANT_ACCESS_DENIED',403);
  await assert.rejects(client.ownerIdentities(),error=>error.code==='ASSISTANT_ACCESS_DENIED'&&error.status===403);
  assert.equal(calls,malformed.length+1,'no retries, identity guessing, cache fallback or human reauthentication');
  const two={...valid,identities:[row,{bindingId:randomUUID(),provider:'max',externalUserId:'001-AbC'}]};
  response=two;
  assert.equal((await client.ownerIdentities()).identities[1].externalUserId,'001-AbC','opaque ids are not normalized');
  const {ASSISTANT_MCP_TOOLS}=await import('../host-runtime/scripts/trelio-assistant-transport.mjs');
  assert.ok(!ASSISTANT_MCP_TOOLS.includes('ownerIdentities'));
  assert.ok(!ASSISTANT_MCP_TOOLS.includes('get_assistant_owner_identities'));
});

test('source configuration uses one fixed device GET and returns immutable scoped refs, never a login claim', async () => {
  const origin='https://assistant.test',assistantId=randomUUID(),deviceId=randomUUID(),companyId=randomUUID();
  const slot={origin,kind:'device',id:assistantId},store=memoryStore(),credential=`tda_${'s'.repeat(43)}`;
  await store.put(slot,{assistantId,deviceId,credential,expiresAt:1});
  const row={id:randomUUID(),companyId,deviceId,localAccountId:randomUUID(),projectId:null,
    skillId:'telegram-mtproto',state:'active',revision:0,provisionLocalAccount:false,executionVerified:false};
  const wire={schemaVersion:1,assistantUserId:assistantId,deviceId,companyId,
    sources:[{...row,label:'PRIVATE_LABEL',selectors:{chat:'PRIVATE_CHAT'}}],private:'PRIVATE_EXTRA'};
  let calls=0;
  const http=createAssistantHttp({origin,fetchImpl:async(url,options)=>{
    calls++;assert.equal(url,`${origin}/api/digital-assistants/runtime/source-skills/accounts?companyId=${companyId}`);
    assert.equal(options.method,'GET');assert.equal(options.body,undefined);assert.equal(options.headers['content-type'],undefined);
    assert.equal(options.headers.authorization,`Bearer ${credential}`);assert.equal(options.credentials,'omit');
    assert.equal(options.redirect,'error');assert.equal(options.cache,'no-store');assert.ok(options.signal);
    return new Response(JSON.stringify(wire),{headers:{'content-type':'application/json'}});
  }});
  const client=createAssistantDeviceClient({origin,assistantId,deviceId,store,http});
  const result=await client.sourceAccounts(companyId.toUpperCase(),new AbortController().signal);
  assert.deepEqual(result,[row]);assert.ok(Object.isFrozen(result));assert.ok(Object.isFrozen(result[0]));
  assert.throws(()=>{result[0].state='revoked';},TypeError);assert.ok(!JSON.stringify(result).includes('PRIVATE'));
  // A fresh, identity-bound empty list is real absence. It cannot be supplied
  // by a failed request, another company's response or stale admission cache.
  wire.sources=[{...row,provisionLocalAccount:true}];
  assert.equal((await client.sourceAccounts(companyId))[0].provisionLocalAccount,true,'native new-account intent is retained, not inferred');
  wire.sources=[{...row,provisionLocalAccount:undefined}];
  assert.equal((await client.sourceAccounts(companyId))[0].provisionLocalAccount,false,'older references cannot silently authorize creation');
  wire.sources=[];assert.deepEqual(await client.sourceAccounts(companyId),[]);assert.equal(calls,4);
  assert.equal(result[0].state,'active');
  for(const bad of [{companyId,selector:'x'},{companyId:'bad'},undefined])
    await assert.rejects(http('sourceAccounts',bad,credential),/INVALID_INPUT/);
  assert.equal(calls,4,'bad queries never reach fetch');
  let reads=0;
  const invalid=createAssistantDeviceClient({origin,assistantId,deviceId,store:{get:async()=>{reads++;}},http});
  await assert.rejects(invalid.sourceAccounts('bad'),/INVALID_INPUT/);assert.equal(reads,0);
});

test('source config rejects scope/protocol/duplicate errors and never maps refusals to an empty list', async () => {
  const origin='https://assistant.test',assistantId=randomUUID(),deviceId=randomUUID(),companyId=randomUUID(),store=memoryStore();
  await store.put({origin,kind:'device',id:assistantId},{assistantId,deviceId,credential:`tda_${'u'.repeat(43)}`,expiresAt:1});
  const row={id:randomUUID(),companyId,deviceId,localAccountId:randomUUID(),projectId:randomUUID(),
    skillId:'email-imap-smtp',state:'paused',revision:2,executionVerified:false};
  const valid={schemaVersion:1,assistantUserId:assistantId,companyId,deviceId,sources:[row]};
  let response=valid,calls=0;
  const client=createAssistantDeviceClient({origin,assistantId,deviceId,store,http:async()=>{
    calls++;if(response instanceof Error)throw response;return response;
  }});
  const malformed=[null,{}, {...valid,schemaVersion:2},
    ...['assistantUserId','deviceId','companyId'].map(key=>({...valid,[key]:randomUUID(),sources:[]})),
    {...valid,sources:null},{...valid,sources:Array.from({length:129},()=>({...row,id:randomUUID()}))},
    {...valid,sources:[row,{...row,id:row.id.toUpperCase()}]},
    ...['id','companyId','deviceId','localAccountId','projectId'].map(key=>({...valid,sources:[{...row,[key]:'bad'}]})),
    ...['companyId','deviceId'].map(key=>({...valid,sources:[{...row,[key]:randomUUID()}]})),
    ...[true,undefined,'false'].map(executionVerified=>({...valid,sources:[{...row,executionVerified}]})),
    ...[null,0,'true',{}].map(provisionLocalAccount=>({...valid,sources:[{...row,provisionLocalAccount}]})),
    ...[null,0,'true',{}].map(interactiveSetupAllowed=>({...valid,sources:[{...row,interactiveSetupAllowed}]})),
    {...valid,sources:[{...row,interactiveSetupAllowed:true}]},
    {...valid,sources:[{...row,skillId:'max-web',provisionLocalAccount:false,interactiveSetupAllowed:true}]},
    ...[-1,1.5,2_147_483_648].map(revision=>({...valid,sources:[{...row,revision}]})),
    {...valid,sources:[{...row,skillId:'arbitrary-provider'}]},{...valid,sources:[{...row,state:'ready'}]},
  ];
  for(response of malformed)await assert.rejects(client.sourceAccounts(companyId),error=>error.code==='ASSISTANT_TRANSPORT_INVALID_RESPONSE');
  for(const [code,status] of [['ASSISTANT_ACCESS_DENIED',403],['ASSISTANT_DEVICE_REQUIRED',401],['ASSISTANT_TRANSPORT_REJECTED',404],['ASSISTANT_TRANSPORT_UNAVAILABLE',null]]){
    response=new AssistantTransportError(code,status);
    await assert.rejects(client.sourceAccounts(companyId),error=>error===response);
  }
  assert.equal(calls,malformed.length+4,'no hidden retry or human auth/account fallback');
  response={...valid,sources:[{...row,provisionLocalAccount:true,interactiveSetupAllowed:true}]};
  assert.equal((await client.sourceAccounts(companyId))[0].interactiveSetupAllowed,true,'separate native email permission survives bounded projection');
  response={...valid,sources:[{...row,skillId:'max-web',provisionLocalAccount:true,interactiveSetupAllowed:true}]};
  assert.equal((await client.sourceAccounts(companyId))[0].interactiveSetupAllowed,true,'MAX still requires a native provisioned source');
  response={...valid,sources:[{...row,skillId:'telegram-mtproto',provisionLocalAccount:true,interactiveSetupAllowed:true}]};
  assert.equal((await client.sourceAccounts(companyId))[0].interactiveSetupAllowed,true,'Telegram still requires its own native login admission after inventory');
  response={...valid,sources:['active','paused','revoked'].map((state,index)=>({...row,id:randomUUID(),state,revision:index}))};
  assert.equal((await client.sourceAccounts(companyId)).length,3,'desired states remain separate from verified execution');
  const {ASSISTANT_MCP_TOOLS}=await import('../host-runtime/scripts/trelio-assistant-transport.mjs');
  assert.ok(!ASSISTANT_MCP_TOOLS.includes('sourceAccounts'),'host-private discovery is not a model tool');
});

test('pairing persists verifier before I/O, handles pending and stages candidate without overwriting active device', async () => {
  const origin='https://assistant.test',enrollmentId=randomUUID(),pairingId=randomUUID(),assistantUserId=randomUUID(),deviceId=randomUUID();
  const store=memoryStore(); let exchanges=0,seenVerifier;
  const client=createAssistantPairingClient({origin,store,now:()=>100,http:async(operation,input)=>{
    const saved=await store.get({origin,kind:'pairing',id:enrollmentId});
    if(operation==='pair') {
      assert.equal(saved.phase,'prepared'); assert.equal(saved.verifier.length,43);
      return {pairingId,assistantUserId,state:'pending',recovery:null,verificationCode:'ABCDEF12',expiresAt:new Date(20000).toISOString()};
    }
    assert.equal(saved.phase,'exchanging'); assert.equal(input.verifier,saved.verifier); seenVerifier=input.verifier;
    if(!exchanges++) throw new AssistantTransportError('ASSISTANT_PAIRING_NOT_APPROVED',409);
    return {assistantUserId,deviceId,credential:`tda_${'b'.repeat(43)}`,expiresAt:new Date(30000).toISOString(),
      activation:{schemaVersion:1,mode:'initial',assistantUserId,replacesAssistantUserId:null,replacesDeviceId:null,authorizationId:pairingId}};
  }});
  const begin=await client.begin(enrollmentId,'Fixture'); assert.equal(begin.verificationCode,'ABCDEF12'); assert.doesNotMatch(JSON.stringify(begin),/verifier/);
  assert.deepEqual(await client.exchange(enrollmentId),{state:'pending'});
  assert.deepEqual(await client.exchange(enrollmentId),{state:'candidate',origin,assistantId:assistantUserId,deviceId});
  assert.ok(!(JSON.stringify(await store.get({origin,kind:'pairing',id:enrollmentId}))).includes(seenVerifier));
  assert.equal(await store.get({origin,kind:'device',id:assistantUserId}),null,'host activation owns the active write');
  assert.match((await store.get({origin,kind:'pairing',id:enrollmentId})).credential,/^tda_/u);
});

test('only exact not-approved exchange is waiting-owner; other known rejections preserve their native reason',async()=>{
  for(const code of ['ASSISTANT_PAIRING_NOT_APPROVED','ASSISTANT_HOST_PASS_REVIEW_REQUIRED','ASSISTANT_HOST_INTAKE_REVIEW_REQUIRED','ASSISTANT_STATE_CHANGED','ASSISTANT_UNKNOWN_CONFLICT']){
    const origin='https://assistant.test',enrollmentId=randomUUID(),pairingId=randomUUID(),assistantUserId=randomUUID(),store=memoryStore();let exchanges=0;
    const client=createAssistantPairingClient({origin,store,now:()=>100,http:async operation=>{
      if(operation==='pair')return {pairingId,assistantUserId,state:'pending',recovery:null,verificationCode:'ABCDEF12',expiresAt:new Date(20000).toISOString()};
      exchanges++;throw new AssistantTransportError(code,409);
    }});
    await client.begin(enrollmentId,'Fixture');
    if(code==='ASSISTANT_PAIRING_NOT_APPROVED')assert.deepEqual(await client.exchange(enrollmentId),{state:'pending'});
    else await assert.rejects(client.exchange(enrollmentId),{code:code==='ASSISTANT_UNKNOWN_CONFLICT'?'ASSISTANT_PAIRING_RECOVERY_REQUIRED':code});
    const saved=await store.get({origin,kind:'pairing',id:enrollmentId});
    assert.equal(saved.phase,code==='ASSISTANT_UNKNOWN_CONFLICT'?'exchanging':'pending');assert.equal(exchanges,1);
  }
});

test('lost exchange response is fenced across restarts and is never blindly repeated', async () => {
  const origin='https://assistant.test',enrollmentId=randomUUID(),assistantUserId=randomUUID(),store=memoryStore(); let exchanges=0;
  const http=async operation=>{
    if(operation==='pair') return {pairingId:randomUUID(),assistantUserId,state:'pending',recovery:null,verificationCode:'ABCDEF12',expiresAt:new Date(20000).toISOString()};
    exchanges++; throw new Error('response lost after server commit');
  };
  const client=createAssistantPairingClient({origin,store,http,now:()=>100}); await client.begin(enrollmentId,'Fixture');
  await assert.rejects(client.exchange(enrollmentId),/RECOVERY_REQUIRED/);
  const restarted=createAssistantPairingClient({origin,store,http,now:()=>100});
  await assert.rejects(restarted.exchange(enrollmentId),/RECOVERY_REQUIRED/); assert.equal(exchanges,1);
});


test('owner renewal recovers the same device after its cached pairing expiry without local re-pairing', async () => {
  const origin='https://assistant.test',assistantId=randomUUID(),deviceId=randomUUID(),store=memoryStore();
  const original={assistantId,deviceId,credential:`tda_${'c'.repeat(43)}`,expiresAt:1};
  const slot={origin,kind:'device',id:assistantId}; await store.put(slot,original);
  let renewed=false,calls=0;
  const client=createAssistantDeviceClient({origin,assistantId,deviceId,store,http:async(operation,body,credential)=>{
    calls++; assert.equal(operation,'heartbeat'); assert.equal(credential,original.credential);
    if(!renewed) throw new AssistantTransportError('ASSISTANT_ACCESS_DENIED',403);
    return {assistantUserId:assistantId,deviceId};
  }});
  await assert.rejects(client.heartbeat(),error=>error.code==='ASSISTANT_ACCESS_DENIED' && error.status===403);
  assert.deepEqual(await store.get(slot),original,'denial must not delete, replace or locally extend the credential');
  renewed=true;
  assert.deepEqual(await client.heartbeat(),{assistantId,deviceId});
  assert.equal(calls,2,'no hidden retry; only the next explicit polling pass contacts the server');
  assert.deepEqual(await store.get(slot),original,'server renewal needs no private store rewrite or key rotation');
});

test('task-pass and observed-runtime transport retain exact bindings and project away private server fields',async()=>{
  const origin='https://assistant.test',assistantId=randomUUID(),deviceId=randomUUID(),store=memoryStore();
  await store.put({origin,kind:'device',id:assistantId},{assistantId,deviceId,credential:`tda_${'x'.repeat(43)}`,expiresAt:1});
  const companyId=randomUUID(),taskId=randomUUID(),passId=randomUUID(),bindingId=randomUUID(),deliveryId=randomUUID(),threadId=randomUUID();
  const observation={schemaVersion:1,clientFamily:'codex',modelId:'gpt-6.1-sol',effortLevel:'high',evidenceLevel:'local_observed',source:'codex_hook',observedAt:new Date().toISOString()};
  const firstExpiry=new Date(Date.now()+60000).toISOString(),renewedExpiry=new Date(Date.now()+120000).toISOString();
  const expiredAt=new Date(Date.now()-1000).toISOString();
  const sessionId=randomUUID();let mismatch=false,expiredRenewal=false;const operations=[];
  const client=createAssistantDeviceClient({origin,assistantId,deviceId,store,http:async(operation,input)=>{
    operations.push(operation);
    if(['passBegin','passRead','passRenew'].includes(operation))return {passId,bindingId,bindingRevision:3,deliveryId,threadId,
      canReleaseStoppedWriter:true,state:operation==='passRenew'&&expiredRenewal?'review_required':'leased',
      leaseRevision:operation==='passRenew'?input.expectedLeaseRevision+1:0,
      leaseExpiresAt:operation==='passRenew'?(expiredRenewal?expiredAt:renewedExpiry):firstExpiry,
      execution:{modelId:'gpt-6.1-sol',effortLevel:'high',revision:1},secret:'PRIVATE'};
    if(operation==='endRuntime')return {ended:true,secret:'PRIVATE'};
    assert.ok(['registerRuntime','intakeRegister'].includes(operation));
    return {schemaVersion:1,passId:input.passId??input.intakeId,runtimeSessionId:sessionId,conversation:{provider:'codex',conversationId:mismatch?randomUUID():threadId,
      openProtocol:'codex-thread-v1'},expiresAt:new Date(Date.now()+300000).toISOString(),observation:input.observation,runtimeRefreshSupported:true,secret:'PRIVATE'};
  }});
  const begin=await client.beginTaskPass({companyId,taskId,bindingId,bindingRevision:3,deliveryId,threadId});
  assert.equal(begin.passId,passId);assert.ok(!JSON.stringify(begin).includes('PRIVATE'));
  assert.deepEqual(begin.execution,{modelId:'gpt-6.1-sol',effortLevel:'high',revision:1});
  const locator={companyId,taskId,passId};const live=await client.readTaskPass(locator);
  assert.equal(live.threadId,threadId);assert.equal(live.canReleaseStoppedWriter,true);
  const renewed=await client.renewTaskPass({...locator,expectedLeaseRevision:0,clientRequestId:randomUUID()});
  assert.deepEqual(renewed,{...begin,leaseRevision:1,leaseExpiresAt:renewedExpiry});
  expiredRenewal=true;
  const expiredIntent={...locator,expectedLeaseRevision:0,clientRequestId:randomUUID()};
  await assert.rejects(client.renewTaskPass(expiredIntent),/INVALID_RESPONSE/);
  assert.deepEqual(await client.renewTaskPass({...expiredIntent,preNativeRecovery:true}),{
    ...renewed,state:'review_required',leaseExpiresAt:expiredAt});
  const request={...locator,clientSessionId:threadId,observation,publicKeySpki:'a'.repeat(59)};
  const registered=await client.registerRuntime(request);assert.equal(registered.runtimeSessionId,sessionId);
  assert.ok(!JSON.stringify(registered).includes('PRIVATE'));
  const direct={...observation,source:'codex_mcp'},intakeId=randomUUID();
  assert.equal((await client.registerRuntime({...request,observation:direct})).observation.source,'codex_mcp');
  assert.equal((await client.registerIntakeRuntime({companyId,sourceId:randomUUID(),intakeId,clientSessionId:threadId,
    observation:direct,publicKeySpki:request.publicKeySpki})).passId,intakeId);
  mismatch=true;
  await assert.rejects(client.registerRuntime(request),/INVALID_RESPONSE/);
  await assert.rejects(client.registerRuntime({...request,observation:{...observation,source:'agent_request'}}),/INVALID_INPUT/);
  assert.deepEqual(await client.endRuntime({...locator,runtimeSessionId:sessionId}),{ended:true});
  assert.deepEqual(operations,['passBegin','passRead','passRenew','passRenew','passRenew','registerRuntime','registerRuntime','intakeRegister',
    'registerRuntime','endRuntime']);
});

test('first-start hint belongs only to the exact new lease in a begin response',async()=>{
  const origin='https://admission.test',assistantId=randomUUID(),deviceId=randomUUID(),store=memoryStore();
  await store.put({origin,kind:'device',id:assistantId},{assistantId,deviceId,credential:`tda_${'x'.repeat(43)}`,expiresAt:1});
  const companyId=randomUUID(),taskId=randomUUID(),passId=randomUUID();
  const request={companyId,taskId,bindingId:randomUUID(),bindingRevision:2,deliveryId:randomUUID(),threadId:randomUUID()};
  const response={...request,passId,state:'leased',leaseRevision:0,leaseExpiresAt:new Date().toISOString(),
    execution:{modelId:'gpt-6.1-sol',effortLevel:'high',revision:1}};
  const client=createAssistantDeviceClient({origin,assistantId,deviceId,store,http:async()=>response});
  assert.equal(Object.hasOwn(await client.beginTaskPass(request),'startState'),false);
  for(const state of ['created','observe']){
    response.startState=state;
    assert.equal((await client.beginTaskPass(request)).startState,state);
    assert.equal(Object.hasOwn(await client.readTaskPass({companyId,taskId,passId}),'startState'),false);
  }
  for(const invalid of [{startState:true},{startState:'created',leaseRevision:1},{startState:'created',leaseRevision:0,state:'closed'}]){
    Object.assign(response,invalid);
    await assert.rejects(client.beginTaskPass(request),/INVALID_RESPONSE/);
  }
});

test('native discussion mode survives task inventory, exact reads, event and pass projection; unknown modes fail closed',async()=>{
  const origin='https://discussion.test',assistantId=randomUUID(),deviceId=randomUUID(),store=memoryStore();
  await store.put({origin,kind:'device',id:assistantId},{assistantId,deviceId,credential:`tda_${'x'.repeat(43)}`,expiresAt:1});
  const companyId=randomUUID(),taskId=randomUUID(),bindingId=randomUUID(),passId=randomUUID(),deliveryId=randomUUID(),threadId=randomUUID();
  let mode='discussion';
  const client=createAssistantDeviceClient({origin,assistantId,deviceId,store,http:async operation=>{
    const binding={id:bindingId,taskId,state:'accepted',revision:2,...(mode===undefined?{}:{workMode:mode})};
    if(operation==='tasks')return {bindings:[binding],nextCursor:null};
    if(operation==='task')return {binding,hostState:'this_device',execution:{state:'unconfigured',configuration:null,policyRevisionId:null}};
    if(operation==='poll')return {events:[{id:randomUUID(),revision:'1',taskId,wake:true,bindingId,bindingRevision:2,taskState:'accepted',
      ...(mode===undefined?{}:{workMode:mode})}],nextCursor:'1',hasMore:false};
    assert.ok(['passBegin','passRead','passRenew'].includes(operation));
    return {passId,bindingId,bindingRevision:2,deliveryId,threadId,state:'leased',leaseRevision:operation==='passRenew'?1:0,
      leaseExpiresAt:new Date(Date.now()+60000).toISOString(),execution:{modelId:'gpt-6.1-sol',effortLevel:'high',revision:1},
      ...(mode===undefined?{}:{workMode:mode})};
  }});
  const reads=[async()=>(await client.tasks(companyId)).bindings[0],()=>client.task(companyId,taskId),
    async()=>(await client.poll(companyId)).events[0],()=>client.beginTaskPass({companyId,taskId,bindingId,bindingRevision:2,deliveryId,threadId}),
    ()=>client.readTaskPass({companyId,taskId,passId}),
    ()=>client.renewTaskPass({companyId,taskId,passId,expectedLeaseRevision:0,clientRequestId:randomUUID()})];
  for(const read of reads)assert.equal((await read()).workMode,'discussion');
  mode=undefined;for(const read of reads)assert.equal(Object.hasOwn(await read(),'workMode'),false,'legacy server keeps its existing projection');
  for(mode of [null,'admin','DISCUSSION',{},false])for(const read of reads)await assert.rejects(read(),/INVALID_RESPONSE/);
});

test('discussion completion forwards its exact native reply without opening any material or company key',async()=>{
  const {withAssistantEncryptedMaterial}=await import('../host-runtime/scripts/trelio-assistant-entry.mjs');
  const taskPass={companyId:randomUUID(),taskId:randomUUID(),passId:randomUUID()};
  const args={taskPass,clientRequestId:randomUUID(),replyCommentId:randomUUID(),goalState:'completed',noChange:false};
  let sends=0;
  const isolated={withProfile:()=>assert.fail('discussion cannot inspect a Workspace or private managed profile'),
    loadCommon:()=>assert.fail('discussion cannot open a material inspector')};
  const send=async wire=>{sends++;assert.equal(wire,args);return {state:'confirmed',receiptId:randomUUID()};};
  assert.equal((await withAssistantEncryptedMaterial({args},send,isolated)).state,'confirmed');assert.equal(sends,1);
  for(const invalid of [{replyCommentId:'invalid'},{goalState:'active'},{noChange:true},
    {workspaceId:randomUUID()},{workspaceHead:'a'.repeat(40)},{acceptedRunId:randomUUID()},
    {encryptedMaterialWitness:{}},{sourceProcessingProof:{}},{processedSourceReferences:[{eventOrdinal:0}]},
    {processedSourceReferences:{}}]){
    await assert.rejects(withAssistantEncryptedMaterial({args:{...args,...invalid}},send,isolated),/PLAN_INVALID/);
  }
  assert.equal(sends,1,'mixed/fabricated material evidence never reaches native completion');
  const denial=Object.assign(new Error('native task-mode denial'),{code:'ASSISTANT_DISCUSSION_REQUIRED'});
  await assert.rejects(withAssistantEncryptedMaterial({args},async()=>{sends++;throw denial;},isolated),error=>error===denial);
  assert.equal(sends,2,'native rejection is preserved without a retry or material fallback');
  const ordinary={...args};delete ordinary.replyCommentId;
  await assert.rejects(withAssistantEncryptedMaterial({args:ordinary},send,isolated),/PLAN_INVALID/);
});

test('unchanged accepted material rejects an explicit Run ID before protected reads or completion',async()=>{
  const {withAssistantEncryptedWorkspaceArguments}=await import('../host-runtime/scripts/trelio-assistant-entry.mjs');
  const name='complete_assistant_pass';
  const unchanged={workspaceId:randomUUID(),workspaceHead:'a'.repeat(40),noChange:true};
  const result=await withAssistantEncryptedWorkspaceArguments({name,args:{...unchanged,acceptedRunId:randomUUID()}},
    ()=>assert.fail('invalid completion reached native'),{
      withProfile:()=>assert.fail('incompatible fields opened a protected profile'),
      loadCommon:()=>assert.fail('incompatible fields loaded a material inspector'),
    });
  assert.equal(result.isError,true);
  assert.deepEqual(result.structuredContent,{code:'ASSISTANT_MCP_INPUT_INVALID',
    recovery:{beforeDispatch:true,omitFields:['acceptedRunId']}});
  assert.match(result.content[0].text,/For noChange=true, omit acceptedRunId/u);

  const profile=await workspaceProfileFixture();
  let completions=0;
  const resultAfterCorrection=await withAssistantEncryptedWorkspaceArguments({name,args:unchanged},async wire=>{
    completions++;
    assert.deepEqual(wire,unchanged);
    return {state:'confirmed'};
  },{withProfile:action=>action({...profile,prepareWorkspaceMaterial:async()=>false})});
  assert.equal(resultAfterCorrection.state,'confirmed');
  assert.equal(completions,1,'the host forwards only the agent’s corrected call');
});

test('fresh company execution state is projected without accepting local defaults or private metadata',async()=>{
  const origin='https://assistant.test',assistantId=randomUUID(),deviceId=randomUUID(),companyId=randomUUID(),taskId=randomUUID(),store=memoryStore();
  await store.put({origin,kind:'device',id:assistantId},{assistantId,deviceId,credential:`tda_${'v'.repeat(43)}`,expiresAt:1});
  const selected={id:randomUUID(),modelId:'gpt-6.1-sol',effortLevel:'high',revision:3,secret:'PRIVATE'};
  let execution={state:'ready',configuration:selected,policyRevisionId:randomUUID(),content:'PRIVATE'};
  const client=createAssistantDeviceClient({origin,assistantId,deviceId,store,http:async()=>({
    binding:{id:randomUUID(),taskId,state:'accepted',revision:2},hostState:'this_device',execution,
  })});
  const projected=await client.task(companyId,taskId);
  assert.deepEqual(projected.execution.configuration,{modelId:selected.modelId,effortLevel:'high',revision:3});
  assert.ok(!JSON.stringify(projected).includes('PRIVATE'));
  execution={...execution,state:'policy_blocked'};
  assert.equal((await client.task(companyId,taskId)).execution.state,'policy_blocked');
  execution={...execution,configuration:{...selected,effortLevel:'high\n--flag'}};
  await assert.rejects(client.task(companyId,taskId),/INVALID_RESPONSE/);
});

test('checkpoint evidence uses one fixed native read and keeps intermediate and final stages independent',async()=>{
  const origin='https://assistant.test',assistantId=randomUUID(),deviceId=randomUUID(),store=memoryStore();
  await store.put({origin,kind:'device',id:assistantId},{assistantId,deviceId,credential:`tda_${'o'.repeat(43)}`,expiresAt:1});
  const pass={companyId:randomUUID(),taskId:randomUUID(),passId:randomUUID()};
  const checkpoint={workspaceId:randomUUID(),runId:randomUUID(),checkpointId:randomUUID(),draftHead:'a'.repeat(40)};
  let selector='intermediateDraftEvidence',value,status=200,calls=0;
  const client=createAssistantDeviceClient({origin,assistantId,deviceId,store,http:createAssistantHttp({origin,fetchImpl:async(url,options)=>{
    calls++;
    assert.equal(url,origin+'/api/digital-assistants/runtime/task-pass/read');
    assert.equal(options.method,'POST');
    assert.deepEqual(JSON.parse(options.body),{...pass,[selector]:{expectedLeaseRevision:2}});
    return Response.json(value,{status});
  }})});
  const input={...pass,expectedLeaseRevision:2};
  const projected={passId:pass.passId,leaseRevision:2,state:'review_required',workMode:'task',businessReady:false};
  value={...projected,[selector]:checkpoint};
  assert.deepEqual(await client.readTaskIntermediateDraftEvidence(input),checkpoint);
  for(const malformed of [
    {...projected,portableFinishEvidence:checkpoint},
    {...value,leaseRevision:1},
    {...value,workMode:'discussion'},
    {...value,[selector]:{...checkpoint,draftHead:[checkpoint.draftHead]}},
  ]) {
    const original=value;value=malformed;
    await assert.rejects(client.readTaskIntermediateDraftEvidence(input),{code:'ASSISTANT_TRANSPORT_INVALID_RESPONSE'});
    value=original;
  }
  value={...projected,[selector]:null};
  assert.equal(await client.readTaskIntermediateDraftEvidence(input),null);
  status=400;value={};
  assert.equal(await client.readTaskIntermediateDraftEvidence(input),null,'an older strict server supplies no proof');
  status=403;
  await assert.rejects(client.readTaskIntermediateDraftEvidence(input),error=>error.status===403);
  status=200;selector='portableFinishEvidence';value={...projected,[selector]:checkpoint};
  assert.deepEqual(await client.readTaskPortableFinishEvidence(input),checkpoint);
  assert.equal(calls,9,'neither selector retries or falls back to the other stage');
});

test('writer retirement uses one fixed device route and checks the exact original scope and receipt',async()=>{
  const origin='https://assistant.test',assistantId=randomUUID(),deviceId=randomUUID(),store=memoryStore();
  await store.put({origin,kind:'device',id:assistantId},{assistantId,deviceId,credential:`tda_${'s'.repeat(43)}`,expiresAt:1});
  const input={companyId:randomUUID(),taskId:randomUUID(),passId:randomUUID(),bindingId:randomUUID(),
    deliveryId:randomUUID(),threadId:randomUUID(),clientRequestId:randomUUID(),bindingRevision:4,leaseRevision:3};
  const {clientRequestId,...scope}=input;
  const eligible={schemaVersion:1,clientRequestId,state:'eligible',scope};
  const receipt={schemaVersion:1,state:'retired',receiptId:randomUUID(),assistantId,deviceId,...scope};
  const confirmed={schemaVersion:1,clientRequestId,state:'retired',receipt};
  let value=eligible,status=200,action='read',calls=0;
  const client=createAssistantDeviceClient({origin,assistantId,deviceId,store,http:createAssistantHttp({origin,fetchImpl:async(url,options)=>{
    calls++;
    assert.equal(url,origin+'/api/digital-assistants/runtime/task-pass/writer-retirement');
    assert.equal(options.method,'POST');
    assert.deepEqual(JSON.parse(options.body),{...input,action});
    return Response.json(value,{status});
  }})});
  assert.deepEqual(await client.readTaskWriterRetirement(input),{state:'eligible'});
  value=confirmed;
  assert.deepEqual(await client.readTaskWriterRetirement(input),{state:'retired',receipt});
  action='release';
  assert.deepEqual(await client.retireTaskWriter({...input,releaseStopped:true}),{state:'retired',receipt});
  action='retire';
  assert.deepEqual(await client.retireTaskWriter(input),{state:'retired',receipt});
  for(const altered of [eligible,{...confirmed,clientRequestId:randomUUID()},
    {...confirmed,receipt:{...receipt,deviceId:randomUUID()}},
    {...confirmed,receipt:{...receipt,leaseRevision:2}},
    {...confirmed,receipt:{...receipt,providerResult:'private'}}]){
    value=altered;
    await assert.rejects(client.retireTaskWriter(input),{code:'ASSISTANT_TRANSPORT_INVALID_RESPONSE'});
  }
  action='read';status=404;value={};
  assert.equal(await client.readTaskWriterRetirement(input),null);
  status=403;
  await assert.rejects(client.readTaskWriterRetirement(input),error=>error.status===403);
  action='retire';status=404;
  await assert.rejects(client.retireTaskWriter(input),error=>error.status===404);
  assert.equal(calls,12,'the transport never retries an attempted write or switches routes');
});

test('carried answer uses writer retirement with exact coordinates, including on read-back',async()=>{
  const origin='https://assistant.test',assistantId=randomUUID(),deviceId=randomUUID(),store=memoryStore();
  await store.put({origin,kind:'device',id:assistantId},{assistantId,deviceId,credential:`tda_${'s'.repeat(43)}`,expiresAt:1});
  const scope={companyId:randomUUID(),taskId:randomUUID(),passId:randomUUID(),bindingId:randomUUID(),
    deliveryId:randomUUID(),threadId:randomUUID(),bindingRevision:4,leaseRevision:3};
  const old={...scope,schemaVersion:1,state:'retired',receiptId:randomUUID(),assistantId,deviceId};
  const review={workspaceId:randomUUID(),runId:randomUUID(),checkpointId:randomUUID(),draftHead:'a'.repeat(40),
    dueAt:Date.now(),sourceMarkerId:scope.deliveryId,sourceTurnId:randomUUID(),previousReceiptId:randomUUID()};
  const previous=randomUUID(),receiptId=randomUUID();
  const result={schemaVersion:1,state:'read_only_settled',receipt:{...old,state:'read_only_settled',receiptId,
    acceptedReconciliationReceiptId:previous,writerRetirementReceiptId:old.receiptId,sourceTurnId:review.sourceTurnId}};
  let value={schemaVersion:1,state:'pending'},status=200,action='read_settlement',calls=0;
  const client=createAssistantDeviceClient({origin,assistantId,deviceId,store,http:createAssistantHttp({origin,fetchImpl:async(url,options)=>{
    calls++;
    assert.equal(url,origin+'/api/digital-assistants/runtime/task-pass/writer-retirement');
    assert.deepEqual(JSON.parse(options.body),{...scope,action,
      clientRequestId:old.receiptId,writerRetirementReceiptId:old.receiptId,acceptedReconciliationReceiptId:previous,review});
    return Response.json(value,{status});
  }})});
  const select=observe=>client.settleCarriedAnswer(old,previous,review,observe);
  assert.deepEqual(await select(true),{state:'pending'});
  status=400;value={};
  assert.equal(await select(true),null);
  status=200;value=result;action='settle_read_only';
  assert.deepEqual(await select(false),{state:'read_only_settled',receiptId});
  action='read_settlement';
  value={...result,receipt:{...result.receipt,acceptedReconciliationReceiptId:randomUUID()}};
  await assert.rejects(select(true),{code:'ASSISTANT_TRANSPORT_INVALID_RESPONSE'});
  value=result;
  assert.deepEqual(await select(true),{state:'read_only_settled',receiptId});
  assert.equal(calls,5);
});

test('empty reconciliation verifies both retirement receipts on the fixed device route',async()=>{
  const origin='https://assistant.test',assistantId=randomUUID(),deviceId=randomUUID(),store=memoryStore();
  await store.put({origin,kind:'device',id:assistantId},{assistantId,deviceId,credential:`tda_${'s'.repeat(43)}`,expiresAt:1});
  const scope={companyId:randomUUID(),taskId:randomUUID(),passId:randomUUID(),bindingId:randomUUID(),
    deliveryId:randomUUID(),threadId:randomUUID(),bindingRevision:4,leaseRevision:3};
  const original={...scope,schemaVersion:1,state:'retired',receiptId:randomUUID(),assistantId,deviceId};
  const successor={...original,passId:randomUUID(),deliveryId:randomUUID(),receiptId:randomUUID(),leaseRevision:0};
  const review={rootTurnId:randomUUID(),reconciliationTurnId:randomUUID(),
    workspaceId:randomUUID(),runId:randomUUID(),baseHead:'a'.repeat(40),dueAt:Date.now()};
  const proof={writerRetirementReceiptId:original.receiptId,reconciliationRetirementReceiptId:successor.receiptId,review};
  const receiptId=randomUUID(),result={schemaVersion:1,state:'empty_chain_settled',
    receipt:{...original,...proof,state:'empty_chain_settled',receiptId}};
  let action='read_empty_chain',status=200,value={schemaVersion:1,state:'pending'},calls=0;
  const client=createAssistantDeviceClient({origin,assistantId,deviceId,store,http:createAssistantHttp({origin,fetchImpl:async(url,options)=>{
    calls++;
    assert.equal(url,origin+'/api/digital-assistants/runtime/task-pass/writer-retirement');
    assert.deepEqual(JSON.parse(options.body),{...scope,action,clientRequestId:original.receiptId,...proof});
    return Response.json(value,{status});
  }})});
  const settle=observe=>client.settleEmptyReconciliation(original,successor,review,observe);
  assert.deepEqual(await settle(true),{state:'pending'});
  status=409;value={};
  assert.equal(await settle(true),null);
  action='settle_empty_chain';status=200;value=result;
  assert.deepEqual(await settle(false),{state:'empty_chain_settled',receiptId});
  action='read_empty_chain';value={...result,receipt:{...result.receipt,review:{...review,dueAt:review.dueAt+1}}};
  await assert.rejects(settle(true),{code:'ASSISTANT_TRANSPORT_INVALID_RESPONSE'});
  await assert.rejects(client.settleEmptyReconciliation(original,{...successor,deviceId:randomUUID()},review,false),
    {code:'ASSISTANT_TRANSPORT_INVALID_INPUT'});
  assert.equal(calls,4);
});

test('recovery context selects the original expired or retired pass without inferring an outcome',async()=>{
  const origin='https://assistant.test',assistantId=randomUUID(),deviceId=randomUUID(),store=memoryStore();
  await store.put({origin,kind:'device',id:assistantId},{assistantId,deviceId,credential:`tda_${'s'.repeat(43)}`,expiresAt:1});
  const locator={companyId:randomUUID(),taskId:randomUUID(),passId:randomUUID()};
  const binding={threadId:randomUUID(),deliveryId:randomUUID(),bindingId:randomUUID(),bindingRevision:1};
  const input={...locator,...binding,expectedLeaseRevision:2};
  const checkpoint={workspaceId:randomUUID(),runId:randomUUID(),checkpointId:randomUUID(),draftHead:'a'.repeat(40)};
  const {draftHead,...anchor}=checkpoint;
  const receipt={receiptId:randomUUID(),clientRequestId:randomUUID(),operation:'update_task_urgency'};
  const context={schemaVersion:1,draftEvidence:{intermediateDraft:checkpoint,
    localDraft:{...anchor,anchorHead:draftHead,baseHead:'b'.repeat(40)},portableFinish:null},
  materialBasis:{receiptId:randomUUID(),workspaceHead:'b'.repeat(40),workspaceId:checkpoint.workspaceId},
  operations:{coverage:'partial',receipts:[receipt],hasMore:false}};
  const projection={passId:locator.passId,...binding,leaseRevision:2,state:'review_required',workMode:'task',businessReady:false};
  let value={...projection,recoveryContext:context},status=200,expectedSelector={expectedLeaseRevision:2},calls=0;
  const client=createAssistantDeviceClient({origin,assistantId,deviceId,store,http:createAssistantHttp({origin,fetchImpl:async(url,options)=>{
    calls++;
    assert.equal(url,origin+'/api/digital-assistants/runtime/task-pass/read');
    assert.deepEqual(JSON.parse(options.body),{...locator,recoveryContext:expectedSelector});
    return Response.json(value,{status});
  }})});
  assert.deepEqual(await client.readTaskRecoveryContext(input),context);
  for(const corrupt of [
    {...value,threadId:randomUUID()},
    {...value,leaseRevision:1},
    {...value,state:'leased'},
    {...value,recoveryContext:{...context,operations:{...context.operations,coverage:'complete'}}},
    {...value,recoveryContext:{...context,operations:{...context.operations,receipts:[receipt,receipt]}}},
    {...value,recoveryContext:{...context,draftEvidence:{...context.draftEvidence,portableFinish:checkpoint}}},
    {...value,recoveryContext:{...context,draftEvidence:{...context.draftEvidence,localDraft:{...context.draftEvidence.localDraft,runId:randomUUID()}}}},
  ]){
    value=corrupt;
    await assert.rejects(client.readTaskRecoveryContext(input),{code:'ASSISTANT_TRANSPORT_INVALID_RESPONSE'});
  }
  status=400;value={};
  assert.equal(await client.readTaskRecoveryContext(input),null);
  status=403;
  await assert.rejects(client.readTaskRecoveryContext(input),error=>error.status===403);
  const writerRetirement={...locator,...binding,schemaVersion:1,state:'retired',
    receiptId:randomUUID(),assistantId,deviceId,leaseRevision:2};
  const readRetired={...input,writerRetirement};
  const beforeDenied=calls;
  for(const mismatch of [{deviceId:randomUUID()},{assistantId:randomUUID()},{taskId:randomUUID()},
    {deliveryId:randomUUID()},{bindingRevision:2},{leaseRevision:1},{state:'eligible'}]){
    await assert.rejects(client.readTaskRecoveryContext({...readRetired,writerRetirement:{...writerRetirement,...mismatch}}),
      {code:'ASSISTANT_TRANSPORT_INVALID_INPUT'});
  }
  assert.equal(calls,beforeDenied,'foreign scope never gets an HTTP read');
  expectedSelector={expectedLeaseRevision:2,writerRetirementReceiptId:writerRetirement.receiptId};
  status=200;value={...projection,state:'closed',recoveryContext:context};
  assert.deepEqual(await client.readTaskRecoveryContext(readRetired),context);
  const notificationId=randomUUID(),review={workspaceId:checkpoint.workspaceId,acceptedHead:context.materialBasis.workspaceHead,
    pendingOwnerCheck:{questionId:randomUUID(),priorReceiptId:context.materialBasis.receiptId,sourceMarkerId:binding.deliveryId,sourceTurnId:randomUUID()}};
  expectedSelector={...expectedSelector,review,notificationId};
  value={...value,recoveryContext:{...context,review:{questionState:'answered'}}};
  assert.deepEqual((await client.readTaskRecoveryContext({...readRetired,review,notificationId})).review,{questionState:'answered'});
  value={...value,recoveryContext:{...context,materialBasis:{...context.materialBasis,receiptId:randomUUID()},review:{questionState:'answered'}}};
  await assert.rejects(client.readTaskRecoveryContext({...readRetired,review,notificationId}),/INVALID_RESPONSE/);
  value={...value,recoveryContext:{...context,review:null}};
  assert.equal((await client.readTaskRecoveryContext({...readRetired,review,notificationId})).review,null);
  await assert.rejects(client.readTaskRecoveryContext({...readRetired,review}),/INVALID_INPUT/);
  const ordinary={...readRetired,review,notificationId,ordinaryDraft:true};
  expectedSelector={...expectedSelector,ordinaryDraft:true};
  value={...value,recoveryContext:{...context,ordinaryDraft:checkpoint}};
  assert.deepEqual((await client.readTaskRecoveryContext(ordinary)).ordinaryDraft,checkpoint);
  for(const changed of [{...checkpoint,checkpointId:randomUUID()},{...checkpoint,draftHead:'f'.repeat(40)}]){
    value={...value,recoveryContext:{...context,ordinaryDraft:changed}};
    await assert.rejects(client.readTaskRecoveryContext(ordinary),/INVALID_RESPONSE/);
  }
  value={...value,recoveryContext:{...context,ordinaryDraft:null}};
  assert.equal((await client.readTaskRecoveryContext(ordinary)).ordinaryDraft,null);
  await assert.rejects(client.readTaskRecoveryContext({...ordinary,reconcile:true}),/INVALID_INPUT/);
  expectedSelector={expectedLeaseRevision:2,writerRetirementReceiptId:writerRetirement.receiptId};
  value={...value,recoveryContext:context};
  const questionId=randomUUID(),previousReceiptId=randomUUID();
  const baseSelector=expectedSelector,baseResponse=value;
  for(const wake of [null,'answer','mention']){
    const selection={...readRetired,reconcile:true,...(wake?{notificationId}:{})};
    expectedSelector={...baseSelector,reconcile:true,...(wake?{notificationId}:{})};
    const admitted={eligible:true,previousReceiptId,...(wake?{notificationId}:{}),
      ...(wake==='answer'?{ownerQuestionId:questionId}:{})};
    value={...baseResponse,recoveryContext:{...context,reconcile:admitted}};
    assert.deepEqual((await client.readTaskRecoveryContext(selection)).reconcile,admitted);
    value={...baseResponse,recoveryContext:{...context,reconcile:{...admitted,notificationId:randomUUID()}}};
    await assert.rejects(client.readTaskRecoveryContext(selection),{code:'ASSISTANT_TRANSPORT_INVALID_RESPONSE'});
    value=baseResponse;
    await assert.rejects(client.readTaskRecoveryContext(selection),{code:'ASSISTANT_TRANSPORT_INVALID_RESPONSE'});
  }
  value=baseResponse;expectedSelector=baseSelector;
  for(const corrupt of [{...value,state:'review_required'},{...value,businessReady:true},
    {...value,recoveryContext:null},{...value,leaseRevision:3}]){
    value=corrupt;
    await assert.rejects(client.readTaskRecoveryContext(readRetired),{code:'ASSISTANT_TRANSPORT_INVALID_RESPONSE'});
  }
  status=400;value={};
  assert.equal(await client.readTaskRecoveryContext(readRetired),null,'an older backend may lack this exact selector');
  status=409;
  await assert.rejects(client.readTaskRecoveryContext(readRetired),error=>error.status===409);
});

test('an intermediate draft reservation requires its own exact native receipt',async()=>{
  const origin='https://assistant.test',assistantId=randomUUID(),deviceId=randomUUID(),store=memoryStore();
  await store.put({origin,kind:'device',id:assistantId},{assistantId,deviceId,credential:`tda_${'i'.repeat(43)}`,expiresAt:1});
  const intermediateDraft={workspaceId:randomUUID(),runId:randomUUID(),checkpointId:randomUUID(),draftHead:'b'.repeat(40)};
  const input={companyId:randomUUID(),taskId:randomUUID(),passId:randomUUID(),continuation:'review',automatic:true,
    expectedLeaseRevision:1,terminalTurnId:randomUUID(),clientRequestId:randomUUID(),intermediateDraft};
  const reviewId=randomUUID(),pass={passId:input.passId,bindingId:randomUUID(),bindingRevision:1,
    deliveryId:randomUUID(),threadId:randomUUID(),leaseRevision:1,leaseExpiresAt:new Date().toISOString(),
    state:'review_required',workMode:'task'};
  let calls=0,schemaVersion=6;
  const client=createAssistantDeviceClient({origin,assistantId,deviceId,store,http:async(operation,body)=>{
    calls++;assert.equal(operation,'passRenew');assert.deepEqual(body,input);
    return {schemaVersion,state:'approved',reviewId,invocationId:reviewId,terminalTurnId:input.terminalTurnId,
      expectedLeaseRevision:1,questionPath:null,resumed:null,pass};
  }});
  assert.equal((await client.continueTaskPass(input)).schemaVersion,6);
  const retained={...intermediateDraft,retainedLocalCheckpoint:true};
  const nativeInput={...input,intermediateDraft:retained};
  const withLocal=await createAssistantDeviceClient({origin,assistantId,deviceId,store,http:async(operation,body)=>{
    assert.equal(operation,'passRenew');
    assert.deepEqual(body,nativeInput,'native authorization receives the exact checkpoint, never local artifact digests');
    return {schemaVersion,state:'approved',reviewId,invocationId:reviewId,terminalTurnId:input.terminalTurnId,
      expectedLeaseRevision:1,questionPath:null,resumed:null,pass};
  }}).continueTaskPass({...input,intermediateDraft:{...retained,
    retainedArtifacts:[{pathSha256:'a'.repeat(64),contentSha256:'b'.repeat(64),sizeBytes:12}]}});
  assert.equal(withLocal.schemaVersion,6);
  schemaVersion=5;
  await assert.rejects(client.continueTaskPass(input),{code:'ASSISTANT_TRANSPORT_INVALID_RESPONSE'});
  await assert.rejects(client.continueTaskPass({...input,portableFinish:intermediateDraft}),{code:'ASSISTANT_TRANSPORT_INVALID_INPUT'});
  await assert.rejects(client.continueTaskPass({...input,automatic:undefined}),{code:'ASSISTANT_TRANSPORT_INVALID_INPUT'});
  assert.equal(calls,2);
});

test('business outcome read is fixed, exact and strict; pending never implies failure or permits a retry',async()=>{
  const origin='https://assistant.test',assistantId=randomUUID(),deviceId=randomUUID(),store=memoryStore();
  await store.put({origin,kind:'device',id:assistantId},{assistantId,deviceId,credential:`tda_${'o'.repeat(43)}`,expiresAt:1});
  const expected={assistantId,deviceId,companyId:randomUUID(),taskId:randomUUID(),bindingId:randomUUID(),
    bindingRevision:2,deliveryId:randomUUID(),threadId:randomUUID()};
  let value={schemaVersion:1,state:'pending'},calls=0;
  const client=createAssistantDeviceClient({origin,assistantId,deviceId,store,http:createAssistantHttp({origin,fetchImpl:async(url,options)=>{
    calls++;assert.equal(url,origin+'/api/digital-assistants/runtime/task-pass/outcome');assert.equal(options.method,'POST');
    assert.deepEqual(JSON.parse(options.body),Object.fromEntries(Object.entries(expected).filter(([key])=>!['assistantId','deviceId'].includes(key))));
    return Response.json(value);
  }})});
  assert.deepEqual(await client.readBusinessOutcome(expected),value);assert.equal(calls,1);
  value={schemaVersion:1,state:'confirmed',receiptId:randomUUID(),...expected,
    continuation:{goalState:'waiting_external',cadence:'weekly',timeZone:'Europe/Moscow'}};
  assert.deepEqual(await client.readBusinessOutcome(expected),value);assert.equal(calls,2);
  const good=value;
  for(const bad of [{...good,taskId:randomUUID()},{...good,body:'PRIVATE'},
    {...good,continuation:{...good.continuation,cadence:'every_second'}},{schemaVersion:1,state:'pending',receiptId:randomUUID()}]) {
    value=bad;await assert.rejects(client.readBusinessOutcome(expected),/INVALID_RESPONSE/);
  }
  assert.equal(calls,6,'one request per explicit read; malformed outcomes do not cause a hidden retry');
  const ref={sourceId:randomUUID(),sourceRevision:2,routeId:randomUUID(),eventOrdinal:1};
  value={...good,processedSourceReferences:[ref]};
  assert.deepEqual(await client.readBusinessOutcome(expected),value);
  for(const processedSourceReferences of [[],[ref,ref],[{...ref,eventOrdinal:100}],[{...ref,messageId:'PRIVATE'}],
    [{...ref,eventOrdinal:2},ref]]){
    value={...good,processedSourceReferences};await assert.rejects(client.readBusinessOutcome(expected),/INVALID_RESPONSE/);
  }
  assert.equal(calls,12,'no hidden retries while validating granular committed processing');
  await assert.rejects(client.readBusinessOutcome({...expected,assistantId:randomUUID()}),/INVALID_INPUT/);assert.equal(calls,12);
});


test('native input inventory rejects closed shape mismatches without copying domain schemas',()=>{
  const ref={type:'object',properties:{label:{type:'string'},targets:{type:'array',items:{$ref:'#/$defs/target'}}},
    required:['label','targets'],additionalProperties:false,
    $defs:{target:{oneOf:[{type:'object',properties:{kind:{const:'member'},id:{type:'string'}},required:['kind','id'],additionalProperties:false},
      {type:'object',properties:{kind:{const:'none'},value:{type:'null'}},required:['kind','value'],additionalProperties:false}]}}};
  const good={label:'exact',targets:[{kind:'member',id:'native-id'},{kind:'none',value:null}]};
  validateAssistantNativeInputShape(ref,good);
  const before=structuredClone(ref);
  for(const bad of [{...good,unknown:'PRIVATE_UNKNOWN_ROOT'},{...good,targets:[{...good.targets[0],extra:'PRIVATE_NESTED'}]},
    {...good,targets:[{kind:'member',id:{text:'PRIVATE_ID_OBJECT'}}]}, {...good,targets:{}}, {...good,label:[]},
    {...good,targets:[{kind:'other',id:'native-id'}]}, {label:'missing required targets'}])
    assert.throws(()=>validateAssistantNativeInputShape(ref,bad),{code:'ASSISTANT_MCP_INPUT_INVALID'});
  assert.deepEqual(ref,before,'live native schema is never rewritten or cached as an authorization profile');
  validateAssistantNativeInputShape({type:'object',properties:{parameters:{type:'object',additionalProperties:{type:'string'}}}},
    {parameters:{nativeOpenKey:'valid'}});
  assert.throws(()=>validateAssistantNativeInputShape({type:'object',properties:{parameters:{type:'object',additionalProperties:{type:'string'}}}},
    {parameters:{nativeOpenKey:{text:'not the advertised open value type'}}}),{code:'ASSISTANT_MCP_INPUT_INVALID'});
  for(const schema of [{type:'object',properties:{x:{$ref:'https://foreign.test/schema'}}},
    {type:'object',properties:{x:{$ref:'#/$defs/missing'}}},{type:'object',properties:{x:{type:'string',pattern:'['}}}])
    assert.throws(()=>validateAssistantNativeInputShape(schema,{x:'native'}),{code:'ASSISTANT_MCP_INVALID_RESPONSE'});
  const cycle={type:'object',properties:{x:{$ref:'#/$defs/cycle'}},$defs:{cycle:{$ref:'#/$defs/cycle'}}};
  assert.throws(()=>validateAssistantNativeInputShape(cycle,{x:1}),{code:'ASSISTANT_MCP_INVALID_RESPONSE'});
});

test('fresh native input shape is checked before managed preparation and never retries a mutation',async()=>{
  const origin='https://input-shape.test',assistantId=randomUUID(),deviceId=randomUUID(),store=memoryStore();
  await store.put({origin,kind:'device',id:assistantId},{assistantId,deviceId,credential:`tda_${'s'.repeat(43)}`,expiresAt:1});
  let nativeSchema={type:'object',properties:{bodyMarkdown:{type:'string'},selection:{type:'object',properties:{id:{type:'string',pattern:'^native-[0-9]+$'}},additionalProperties:false}},additionalProperties:false};
  let preparations=0,business=0,catalogs=0,lose=false;const wire=[];
  const proxy=createAssistantMcpClient({origin,assistantId,deviceId,store,
    withWorkspaceArguments:async({args},send)=>{preparations++;return send({...args,bodyMarkdown:'PROTECTED_MARKER'});},
    httpRequest:async(input,{signal})=>{
      assert.ok(signal);wire.push(JSON.stringify(input.payload??{}));
      const reply=result=>({sessionId:'fresh-shape',message:{jsonrpc:'2.0',id:input.payload?.id,result}});
      if(input.method==='DELETE'||input.payload.method==='notifications/initialized')return reply({});
      if(input.payload.method==='initialize')return reply({protocolVersion:'2025-06-18'});
      if(input.payload.method==='tools/list'){catalogs++;return reply({tools:[{name:'create_comment',description:'Exact current native shape',inputSchema:nativeSchema}]});}
      assert.equal(input.payload.method,'tools/call');business++;if(lose)throw new Error('synthetic unknown mutation outcome');
      return reply({content:[]});
    }});
  const canary='PRIVATE_INVALID_SHAPE_CANARY';
  for(const args of [{bodyMarkdown:'ok',unknown:canary},{bodyMarkdown:{unprotected:canary}},
    {bodyMarkdown:'ok',selection:{id:'native-1',unknown:canary}},{bodyMarkdown:'ok',selection:{id:canary}}])
    await assert.rejects(proxy.callTool('create_comment',args),{code:'ASSISTANT_MCP_INPUT_INVALID'});
  assert.equal(preparations,0,'no invalid root/nested shape reaches payload staging');assert.equal(business,0);
  assert.equal(wire.join('').includes(canary),false,'catalogue/initialize contain no caller data');
  await proxy.callTool('create_comment',{bodyMarkdown:'valid private content',selection:{id:'native-1'}});
  assert.equal(preparations,1);assert.equal(business,1);
  nativeSchema={...nativeSchema,properties:{...nativeSchema.properties,newNativeField:{type:'boolean'}}};
  await proxy.callTool('create_comment',{bodyMarkdown:'valid',newNativeField:true});
  assert.equal(business,2,'new native fields need no copied host schema or restart');
  nativeSchema={...nativeSchema,properties:{newNativeField:{type:'boolean'}}};
  await assert.rejects(proxy.callTool('create_comment',{bodyMarkdown:'now removed'}),{code:'ASSISTANT_MCP_INPUT_INVALID'});
  assert.equal(business,2,'a previously advertised field is not cached staging authority');
  lose=true;await assert.rejects(proxy.callTool('create_comment',{newNativeField:true}),{code:'ASSISTANT_MCP_UNAVAILABLE'});
  assert.equal(business,3,'lost mutation result is never replayed');assert.equal(catalogs,8);
});

test('fresh plain and encrypted skill workers preserve the task state understood by already loaded facades',async()=>{
  const origin='https://skill-presentation.test',assistantId=randomUUID(),deviceId=randomUUID(),store=memoryStore();
  await store.put({origin,kind:'device',id:assistantId},{assistantId,deviceId,credential:`tda_${'z'.repeat(43)}`,expiresAt:1});
  let encrypted=false,pending=false,nativeFailure=false,calls=0,hydrations=0;
  const nativePayload=()=>({assistantExecution:{state:'shared_runtime_setup',accountSetup:{state:'owner_review_required'},
    ...(pending?{runtimeConsent:{state:'owner_review_required'}}:{})},runtimeExecution:{nativePlan:'unchanged'}});
  const result=()=>{const structuredContent=nativePayload();return {content:[{type:'text',text:JSON.stringify(structuredContent)}],structuredContent};};
  const proxy=createAssistantMcpClient({origin,assistantId,deviceId,store,
    materializeEncryptedSkill:async({signal})=>{signal.throwIfAborted();hydrations++;return result();},
    httpRequest:async input=>{
      const reply=result=>({sessionId:'skill-presentation',message:{jsonrpc:'2.0',id:input.payload?.id,result}});
      if(input.method==='DELETE'||input.payload.method==='notifications/initialized')return reply({});
      if(input.payload.method==='initialize')return reply({protocolVersion:'2025-06-18'});
      if(input.payload.method==='tools/list')return reply({tools:[{name:'get_agent_skill',description:'Native skill read',
        inputSchema:{type:'object',properties:{skillId:{type:'string'},sections:{type:'array',items:{type:'string'}}},required:['skillId'],additionalProperties:false}}]});
      assert.equal(input.payload.method,'tools/call');assert.equal(input.payload.params.name,'get_agent_skill');calls++;
      if(nativeFailure)return reply({isError:true,content:[{type:'text',text:'ASSISTANT_SKILL_EXECUTION_UNAVAILABLE'}],structuredContent:{code:'ASSISTANT_SKILL_EXECUTION_UNAVAILABLE'}});
      if(!encrypted)return reply(result());
      return reply({isError:true,content:[{type:'text',text:'ASSISTANT_ENCRYPTED_SKILL_READ_REQUIRED'}],structuredContent:{
        code:'ASSISTANT_ENCRYPTED_SKILL_READ_REQUIRED',localRead:{schemaVersion:1,nativeTool:'get_agent_skill',companyId:randomUUID(),
          projectId:null,skillId:'synthetic-configured',releaseId:randomUUID(),arguments:{sections:input.payload.params.arguments.sections}}}});
    }});
  for(encrypted of [false,true]){
    const ordinary=await proxy.callTool('get_agent_skill',{skillId:'synthetic-configured',sections:['instructions','execution']});
    assert.equal(ordinary.structuredContent.assistantExecution.state,'shared_runtime',
      'old facade sees no setup transition: current worker fixes presentation without restarting Desktop');
    assert.equal(JSON.parse(ordinary.content[0].text).assistantExecution.state,'shared_runtime','known JSON duplicate agrees');
    assert.deepEqual(ordinary.structuredContent.runtimeExecution,{nativePlan:'unchanged'});
    assert.ok(ordinary.structuredContent.assistantExecution.accountSetup,'setup declaration remains available, not erased');
    assert.equal((await proxy.callTool('get_agent_skill',{skillId:'synthetic-configured',sections:['connection']})).structuredContent.assistantExecution.state,'shared_runtime_setup');
    pending=true;
    assert.equal((await proxy.callTool('get_agent_skill',{skillId:'synthetic-configured',sections:['instructions','execution']})).structuredContent.assistantExecution.state,'shared_runtime_setup');
    pending=false;nativeFailure=true;
    const failed=await proxy.callTool('get_agent_skill',{skillId:'synthetic-configured',sections:['instructions','execution']});
    assert.equal(failed.isError,true);assert.equal(failed.structuredContent.code,'ASSISTANT_SKILL_EXECUTION_UNAVAILABLE');nativeFailure=false;
  }
  assert.equal(calls,8,'one native read per explicit request; no hidden replay/setup/write');assert.equal(hydrations,3);
});

test('trusted local Workspace recovery errors keep their closed code across the real MCP wrapper',async()=>{
  const origin='https://local-recovery.test',assistantId=randomUUID(),deviceId=randomUUID(),store=memoryStore();
  await store.put({origin,kind:'device',id:assistantId},{assistantId,deviceId,credential:`tda_${'r'.repeat(43)}`,expiresAt:1});
  let code='ASSISTANT_WORKSPACE_BINDING_CHANGED',business=0,preparations=0;
  const client=createAssistantMcpClient({origin,assistantId,deviceId,store,
    withWorkspaceArguments:async()=>{preparations++;throw Object.assign(new Error('PRIVATE EXCEPTION AND PATH'),{code,reason:'expired',payload:{secret:'PRIVATE'}});},
    httpRequest:async input=>{
      const reply=result=>({sessionId:'local-recovery',message:{jsonrpc:'2.0',id:input.payload?.id,result}});
      if(input.method==='DELETE'||input.payload.method==='notifications/initialized')return reply({});
      if(input.payload.method==='initialize')return reply({protocolVersion:'2025-06-18'});
      if(input.payload.method==='tools/list')return reply({tools:[{name:'get_task',description:'Synthetic native schema',inputSchema:{type:'object',properties:{},additionalProperties:false}}]});
      business++;assert.fail('local refusal cannot send or repeat a business call');
    }});
  for(code of ['ASSISTANT_WORKSPACE_BINDING_CHANGED','RUN_NOT_ACTIVE','TRELIO_RUNTIME_HOOK_REQUIRED']){
    await assert.rejects(client.callTool('get_task',{}),error=>error instanceof AssistantTransportError
      &&error.code===code&&error.message===code&&!JSON.stringify(error).includes('PRIVATE')
      &&(code!=='TRELIO_RUNTIME_HOOK_REQUIRED'||error.reason==='expired'));
  }
  code='PRIVATE_UNREVIEWED_CODE';
  await assert.rejects(client.callTool('get_task',{}),{code:'ASSISTANT_MCP_LOCAL_WORKSPACE_ARGUMENTS_FAILED'});
  assert.equal(preparations,4);assert.equal(business,0);
});

test('Workspace completion can prepare accepted material beyond the ordinary MCP deadline',async()=>{
  const origin='https://material-preparation.test',assistantId=randomUUID(),deviceId=randomUUID(),store=memoryStore();
  await store.put({origin,kind:'device',id:assistantId},{assistantId,deviceId,credential:`tda_${'m'.repeat(43)}`,expiresAt:1});
  const args={workspaceId:randomUUID(),workspaceHead:'a'.repeat(40),acceptedRunId:randomUUID(),
    clientRequestId:randomUUID(),noChange:false,goalState:'waiting_owner',cadence:'hourly',timeZone:'Europe/Moscow'};
  const schema={type:'object',properties:Object.fromEntries(Object.entries(args).map(([key,value])=>
    [key,{type:typeof value}])),required:Object.keys(args),additionalProperties:false};
  let preparations=0,dispatches=0,cancel;
  const client=createAssistantMcpClient({origin,assistantId,deviceId,store,timeoutMs:100,
    withWorkspaceArguments:async({args:input,signal},send)=>{
      preparations++;
      // Simulate a cold accepted read with a monotonic wait longer than the
      // deliberately short ordinary session budget. There is exactly one
      // attempt and any caller cancellation still refuses before dispatch.
      if(cancel)cancel.abort();
      await new Promise(resolve=>setTimeout(resolve,150));
      signal.throwIfAborted();
      return send(input);
    },
    httpRequest:async request=>{
      const reply=result=>({sessionId:'material-preparation',message:{jsonrpc:'2.0',id:request.payload?.id,result}});
      if(request.method==='DELETE'||request.payload.method==='notifications/initialized')return reply({});
      if(request.payload.method==='initialize')return reply({protocolVersion:'2025-06-18'});
      if(request.payload.method==='tools/list')return reply({tools:[{name:'complete_assistant_pass',
        description:'Synthetic native completion definition',inputSchema:schema}]});
      assert.equal(request.payload.method,'tools/call');
      assert.deepEqual(request.payload.params,{name:'complete_assistant_pass',arguments:args});
      dispatches++;
      return reply({content:[{type:'text',text:'confirmed'}],structuredContent:{state:'confirmed'}});
    }});
  assert.equal((await client.callTool('complete_assistant_pass',args)).structuredContent.state,'confirmed');
  assert.equal(preparations,1);assert.equal(dispatches,1);
  cancel=new AbortController();
  await assert.rejects(client.callTool('complete_assistant_pass',args,cancel.signal),
    {code:'ASSISTANT_MATERIAL_PREPARATION_CANCELLED'});
  assert.equal(preparations,2);assert.equal(dispatches,1,'a cancelled caller can never start or retry dispatch');
});

test('all trusted materializers preserve local refusal provenance without claiming native MCP auth or retrying',async()=>{
  const f=await workspaceProfileFixture({encryptedTool:'get_task'});
  const {RemoteMcpHostError}=await import('../host-runtime/scripts/trelio-remote-mcp.mjs');
  const {TrelioApiError}=await import('../host-runtime/scripts/trelio-workspace.mjs');
  const {skillRuntimeExitError}=await import('../host-runtime/scripts/trelio-process-diagnostics.mjs');
  const company={schemaVersion:1,nativeTool:'search',companyId:f.pass.companyId,companySlug:'synthetic',
    taskId:f.pass.taskId,passId:f.pass.passId,assistantUserId:f.identity.assistantId,deviceId:f.identity.deviceId,requestOrigin:'https://e2ee.trelio.ru'};
  const skill={schemaVersion:1,nativeTool:'get_agent_skill',companyId:f.pass.companyId,projectId:null,skillId:'synthetic',releaseId:randomUUID(),arguments:{sections:['instructions']}};
  const refusal=(code,localRead)=>({isError:true,content:[],structuredContent:{code,localRead}});
  const cases=[
    ['workspace_arguments','get_task','withWorkspaceArguments',{}, {content:[]}],
    ['source_read','get_assistant_intake_context','materializeSourceIntake',{}, {content:[]}],
    ['source_reply','resolve_assistant_intake','materializeSourceReply',{decision:'reply_owner'}, {content:[]}],
    ['source_unsubscribe','resolve_assistant_intake','materializeSourceUnsubscribe',{decision:'ignore',unsubscribeEventIds:[randomUUID()]}, {content:[]}],
    ['company_read','search','materializeEncryptedCompanyContext',{},refusal('ASSISTANT_ENCRYPTED_COMPANY_READ_REQUIRED',company)],
    ['company_read','fetch','materializeEncryptedCompanyContext',{id:'task:synthetic/project/1'},refusal('ASSISTANT_ENCRYPTED_COMPANY_READ_REQUIRED',{...company,nativeTool:'fetch'})],
    ['task_read','get_task','materializeEncryptedTask',{},refusal('ASSISTANT_ENCRYPTED_TASK_READ_REQUIRED',f.descriptor)],
    ['skill_read','get_agent_skill','materializeEncryptedSkill',{},refusal('ASSISTANT_ENCRYPTED_SKILL_READ_REQUIRED',skill)],
    ['company_file','get_agent_workspace_file','materializeCompanyFile',{}, {content:[],structuredContent:{delivery:'local-file'}}],
    ['attachment_read','download_attachment','materializeAttachment',{}, {content:[]}],
  ];
  for(const [stage,name,callback,args,value] of cases){
    let error,requests=0,materializations=0;
    const proxy=createAssistantMcpClient({...f.identity,store:f.store,presentationProfile:name==='get_agent_skill'?'task':'company_context',
      readActivePass:async()=>name.includes('intake')?{kind:'source_intake'}:null,
      [callback]:async()=>{materializations++;throw error;},
      httpRequest:async input=>{
        const reply=result=>({sessionId:'synthetic-local-failure',message:{jsonrpc:'2.0',id:input.payload?.id,result}});
        if(input.method==='DELETE'||input.payload.method==='notifications/initialized')return reply({});
        if(input.payload.method==='initialize')return reply({protocolVersion:'2025-06-18'});
        if(input.payload.method==='tools/list')return reply({tools:[{name,description:'Native synthetic schema',inputSchema:{type:'object'}}]});
        assert.equal(input.payload.method,'tools/call');requests++;return reply(value);
      }});
    for(const [failure,expected] of [
      [Object.assign(Error('PRIVATE_LOCAL_PATH_CANARY'),{code:'ASSISTANT_PASS_REVIEW_REQUIRED',reason:'expired',payload:{secret:'PRIVATE'}}),'ASSISTANT_PASS_REVIEW_REQUIRED'],
      [new RemoteMcpHostError('REMOTE_MCP_AUTH_REJECTED','PRIVATE_PROVIDER_AUTH_CANARY'),'REMOTE_MCP_AUTH_REJECTED'],
      [Error('PRIVATE_LOCAL_PATH_CANARY'),`ASSISTANT_MCP_LOCAL_${stage.toUpperCase()}_FAILED`],
      [Object.assign(skillRuntimeExitError(3),{message:'PRIVATE_PROCESS_PATH',cause:'PRIVATE_CAUSE'}),'TRELIO_SKILL_RUNTIME_EXIT_3'],
      [Object.assign(Error('PRIVATE_FORGED_PROCESS_PATH'),{code:'TRELIO_SKILL_RUNTIME_EXIT_3'}),`ASSISTANT_MCP_LOCAL_${stage.toUpperCase()}_FAILED`],
      [new TrelioApiError(403,'PRIVATE_NATIVE_HTTP_CANARY',null,'ACCESS_DENIED',{private:'PRIVATE'}),`ASSISTANT_MCP_LOCAL_${stage.toUpperCase()}_ACCESS_DENIED`],
      [new TrelioApiError(403,'PRIVATE_NATIVE_HTTP_CANARY',null,'PRIVATE_CODE_CANARY'),`ASSISTANT_MCP_LOCAL_${stage.toUpperCase()}_TRELIO_BACKEND_HTTP_403`],
      [Object.assign(Error('PRIVATE_FORGED_HTTP_CANARY'),{statusCode:403,code:'ACCESS_DENIED'}),`ASSISTANT_MCP_LOCAL_${stage.toUpperCase()}_FAILED`],
      // Exact shared-reader codes are already safe across the search worker.
      // The immediate fetch/file path must retain the SAME refusal instead of
      // turning an outdated original or missing target into an opaque outage.
      [Object.assign(Error('PRIVATE_ACCEPTED_PATH_CANARY'),{code:'WORKSPACE_OUTDATED'}),
        ['company_read','company_file'].includes(stage)?'ASSISTANT_COMPANY_CONTEXT_WORKSPACE_OUTDATED':`ASSISTANT_MCP_LOCAL_${stage.toUpperCase()}_FAILED`],
      [Error('LOCAL_CONTEXT_RESULT_NOT_FOUND'),
        ['company_read','company_file'].includes(stage)?'ASSISTANT_COMPANY_CONTEXT_LOCAL_CONTEXT_RESULT_NOT_FOUND':`ASSISTANT_MCP_LOCAL_${stage.toUpperCase()}_FAILED`],
      [Error('PRIVATE path contains WORKSPACE_OUTDATED'),`ASSISTANT_MCP_LOCAL_${stage.toUpperCase()}_FAILED`],
      [Object.assign(Error('LOCAL_CONTEXT_RESULT_NOT_FOUND'),{code:'PRIVATE_UNREVIEWED_CODE'}),`ASSISTANT_MCP_LOCAL_${stage.toUpperCase()}_FAILED`],
    ]){
      error=failure;
      await assert.rejects(proxy.callTool(name,args),caught=>{
        assert.ok(caught instanceof AssistantTransportError);assert.equal(caught.code,expected,stage);assert.equal(caught.message,expected);
        assert.equal(caught.setupRecovery,undefined,'a trusted local callback is not the native MCP authentication boundary');
        assert.doesNotMatch(JSON.stringify(caught),/PRIVATE|payload|reason/);return true;
      });
    }
    assert.equal(requests,stage==='workspace_arguments'?0:12);assert.equal(materializations,12,'each explicit invocation materializes once; no retry/fallback');
  }
});

test('only the exact native send error crosses an arguments callback with MCP authentication provenance',async()=>{
  const origin='https://native-auth-provenance.test',assistantId=randomUUID(),deviceId=randomUUID(),store=memoryStore();
  await store.put({origin,kind:'device',id:assistantId},{assistantId,deviceId,credential:`tda_${'n'.repeat(43)}`,expiresAt:1});
  const {RemoteMcpHostError}=await import('../host-runtime/scripts/trelio-remote-mcp.mjs');
  let copied=false,calls=0;
  const proxy=createAssistantMcpClient({origin,assistantId,deviceId,store,
    withWorkspaceArguments:async({args},send)=>{
      try{return await send(args);}catch(error){
        if(copied)throw new RemoteMcpHostError(error.code,'PRIVATE_CALLBACK_REPLACEMENT');
        throw error;
      }
    },httpRequest:async input=>{
      const reply=result=>({sessionId:'native-auth',message:{jsonrpc:'2.0',id:input.payload?.id,result}});
      if(input.method==='DELETE'||input.payload.method==='notifications/initialized')return reply({});
      if(input.payload.method==='initialize')return reply({protocolVersion:'2025-06-18'});
      if(input.payload.method==='tools/list')return reply({tools:[{name:'get_task',description:'Native schema',inputSchema:{type:'object'}}]});
      calls++;throw new RemoteMcpHostError('REMOTE_MCP_AUTH_REJECTED','PRIVATE_NATIVE_RESPONSE');
    }});
  for(copied of [false,true])await assert.rejects(proxy.callTool('get_task',{}),error=>{
    assert.equal(error.code,'REMOTE_MCP_AUTH_REJECTED');assert.equal(error.setupRecovery,copied?undefined:'assistant_mcp_catalog_rejected');
    assert.equal(error.status,copied?null:401);assert.doesNotMatch(JSON.stringify(error),/PRIVATE/);return true;
  });
  assert.equal(calls,2,'no retry of the native call and no borrowed provenance for a replacement error');
});

test('generic owner action fields reuse their current native operation inventory before staging',async()=>{
  const origin='https://action-shape.test',assistantId=randomUUID(),deviceId=randomUUID(),store=memoryStore();
  await store.put({origin,kind:'device',id:assistantId},{assistantId,deviceId,credential:`tda_${'q'.repeat(43)}`,expiresAt:1});
  let prepares=0,calls=0;const wire=[];
  const proxy=createAssistantMcpClient({origin,assistantId,deviceId,store,
    withWorkspaceArguments:async({args},send)=>{prepares++;return send(args);},httpRequest:async input=>{
      wire.push(JSON.stringify(input.payload??{}));
      const reply=result=>({sessionId:'action-shape',message:{jsonrpc:'2.0',id:input.payload?.id,result}});
      if(input.method==='DELETE'||input.payload.method==='notifications/initialized')return reply({});
      if(input.payload.method==='initialize')return reply({protocolVersion:'2025-06-18'});
      if(input.payload.method==='tools/list')return reply({tools:[
        {name:'request_assistant_action',description:'Native generic request',inputSchema:{type:'object',properties:{
          operation:{enum:['update_task_control']},fields:{type:'object',additionalProperties:{}},reason:{type:'string'},
          clientRequestId:{type:'string'},expectedTaskUpdatedAt:{type:'string'}},additionalProperties:false}},
        {name:'update_task_control',description:'SAME ordinary native operation',inputSchema:{type:'object',properties:{
          controlId:{type:'string'},note:{type:'string'},clientRequestId:{type:'string'},expectedTaskUpdatedAt:{type:'string'},
          ownerDecisionId:{type:'string'},taskPass:{},runtimeSessionProof:{}},required:['controlId','clientRequestId','expectedTaskUpdatedAt'],additionalProperties:false}}]});
      assert.equal(input.payload.method,'tools/call');calls++;return reply({content:[]});
    }});
  const action={operation:'update_task_control',reason:'Native request',clientRequestId:randomUUID(),expectedTaskUpdatedAt:new Date().toISOString()};
  const canary='PRIVATE_UNKNOWN_ACTION_FIELD_CANARY';
  for(const fields of [{controlId:'id',unknown:canary},{controlId:'id',note:{plaintext:canary}},
    {controlId:'id',ownerDecisionId:canary},{controlId:'id',taskPass:{secret:canary}},{controlId:'id',clientRequestId:canary}])
    await assert.rejects(proxy.callTool('request_assistant_action',{...action,fields}),{code:'ASSISTANT_MCP_INPUT_INVALID'});
  assert.equal(prepares,0);assert.equal(calls,0);assert.equal(wire.join('').includes(canary),false);
  await proxy.callTool('request_assistant_action',{...action,fields:{controlId:'id',note:'native field'}});
  assert.equal(prepares,1);assert.equal(calls,1,'same native business fields need no host-specific action schema');
});

test('assistant MCP reuses the bounded protocol with its real device profile and no schema copies or hidden retry', async () => {
  const origin='https://assistant.test',assistantId=randomUUID(),deviceId=randomUUID(),store=memoryStore();
  const credential=`tda_${'z'.repeat(43)}`;
  await store.put({origin,kind:'device',id:assistantId},{assistantId,deviceId,credential,expiresAt:1});
  const {buildRemoteMcpRequestHeaders,validateRemoteMcpPublicationConfig}=await import('../host-runtime/scripts/trelio-remote-mcp.mjs');
  const calls=[];let echoed=false,broken=false,receivedArgs;
  const shape={type:'object',properties:{taskPass:{},runtimeSessionProof:{}},additionalProperties:false};
  const client=createAssistantMcpClient({origin,assistantId,deviceId,store,httpRequest:async(input,{signal})=>{
    assert.ok(signal);assert.equal(input.config.endpoint,origin+'/mcp/assistant');assert.equal(input.config.authentication.type,'assistant_device');
    assert.equal(buildRemoteMcpRequestHeaders({...input,body:null}).authorization,`Bearer ${credential}`);
    assert.equal(input.credential,credential);calls.push(input.method??input.payload.method);
    if(broken)throw new Error('PRIVATE HTTP DETAIL');
    const response=result=>({sessionId:'fixture-session',message:{jsonrpc:'2.0',id:input.payload?.id,result}});
    if(input.method==='DELETE')return response({});
    if(input.payload.method==='initialize')return response({protocolVersion:'2025-06-18'});
    if(input.payload.method==='notifications/initialized')return response({});
    if(input.payload.method==='tools/list')return response({tools:[
      {name:'get_assistant_status',description:'Live status',inputSchema:shape,_meta:{private:'DO_NOT_PROXY_METADATA'}},
      {name:'get_task',description:'Live backend schema',inputSchema:shape},
      {name:'human_login',description:'Never delegate this',inputSchema:shape},
      {name:'create_comment',description:'Current assistant backend write',inputSchema:{type:'object'},annotations:{idempotentHint:true}},
      {name:'continue_assistant_workspace_action',description:'Current local action',inputSchema:shape,annotations:{idempotentHint:false}},
      {name:'request_assistant_action',description:'Live sealed owner action',inputSchema:{...shape,properties:{...shape.properties,operation:{type:'string'},fields:{type:'object'},reason:{type:'string'},clientRequestId:{type:'string'},expectedTaskUpdatedAt:{type:'string'}}}},
      ...['update_task_due_date','update_task_assignee','set_task_participants','update_task_custom_field','create_task_relation','delete_task_relation','delete_checklist','delete_attachment'].map(name=>({name,description:'Live native task operation',inputSchema:{type:'object'},annotations:{destructiveHint:name==='delete_checklist'||name==='delete_task_relation'||name==='delete_attachment'}})),
      ...['search_agent_guidance','get_agent_skill','get_agent_procedure'].map(name=>({name,description:'Live native guidance read',inputSchema:{type:'object'}})),
      {name:'clear_task_control',description:'Current native control write',inputSchema:{type:'object'}},
      {name:'delete_workspace',description:'Unsupported; must remain closed',inputSchema:shape},
    ]});
    assert.equal(input.payload.method,'tools/call');receivedArgs=input.payload.params.arguments;
    return response({content:[{type:'text',text:echoed?credential:'native content'}],structuredContent:{schemaVersion:3},_meta:{discard:true}});
  }});
  const tools=await client.listTools();assert.deepEqual(tools.map(tool=>tool.name),['get_assistant_status','get_task','create_comment','continue_assistant_workspace_action','request_assistant_action','update_task_due_date','update_task_assignee','set_task_participants','update_task_custom_field','create_task_relation','delete_task_relation','delete_checklist','delete_attachment','search_agent_guidance','get_agent_skill','get_agent_procedure','clear_task_control']);
  assert.deepEqual(tools[1].inputSchema,{type:'object',properties:{},additionalProperties:false});
  assert.deepEqual(Object.keys(shape.properties),['taskPass','runtimeSessionProof']);
  assert.equal(tools[2].annotations.idempotentHint,true);assert.equal(tools[3].annotations.idempotentHint,false);assert.ok(!JSON.stringify(tools).includes('DO_NOT_PROXY_METADATA'));
  const args={taskPass:{passId:randomUUID()},runtimeSessionProof:{signature:'original'}};
  const resultPromise=client.callTool('get_task',args);args.runtimeSessionProof.signature='changed';
  const result=await resultPromise;assert.equal(receivedArgs.runtimeSessionProof.signature,'original');
  assert.equal(result.content[0].text,'native content');assert.ok(!('_meta' in result));
  assert.deepEqual(calls,[...Array.from({length:3},()=>['initialize','notifications/initialized','tools/list','DELETE']).flat(),
    'initialize','notifications/initialized','tools/list','tools/call','DELETE']);
  const count=calls.length;await assert.rejects(client.callTool('delete_workspace',{}),/CAPABILITY_UNAVAILABLE/);assert.equal(calls.length,count);
  assert.equal(tools[2].annotations.readOnlyHint,false);
  assert.equal(tools.find(tool=>tool.name==='delete_checklist').annotations.destructiveHint,true);
  assert.equal(tools.find(tool=>tool.name==='delete_attachment').annotations.destructiveHint,true);
  assert.equal(tools.find(tool=>tool.name==='delete_task_relation').annotations.destructiveHint,true);
  assert.equal(tools[0].annotations.destructiveHint,false);
  const beforeWrite=calls.length;
  const body={bodyMarkdown:'Scoped working update',clientRequestId:randomUUID(),expectedTaskUpdatedAt:new Date().toISOString()};
  await client.callTool('create_comment',body);
  assert.deepEqual(receivedArgs,body,'the current backend owns validation; the host adds no human approval flags');
  assert.equal(calls.slice(beforeWrite).filter(name=>name==='tools/call').length,1,'one write is never replayed');
  assert.equal(tools[4].annotations.readOnlyHint,false);
  assert.deepEqual(Object.keys(tools[4].inputSchema.properties).sort(),['clientRequestId','expectedTaskUpdatedAt','fields','operation','reason']);
  const intent={operation:'clear_task_control',fields:{controlId:randomUUID()},reason:'Confirmed outcome',
    clientRequestId:randomUUID(),expectedTaskUpdatedAt:new Date().toISOString()};
  await client.callTool('request_assistant_action',intent);assert.deepEqual(receivedArgs,intent);
  const apply={...intent.fields,clientRequestId:intent.clientRequestId,expectedTaskUpdatedAt:intent.expectedTaskUpdatedAt,ownerDecisionId:randomUUID()};
  await client.callTool('clear_task_control',apply);assert.deepEqual(receivedArgs,apply,'no generated human assertion or replacement intent');
  for(const name of ['update_task_due_date','update_task_assignee','set_task_participants','update_task_custom_field','create_task_relation','delete_task_relation','delete_checklist','delete_attachment']) {
    assert.equal(tools.find(tool=>tool.name===name).annotations.readOnlyHint,false);
    const before=calls.filter(method=>method==='tools/call').length;
    await client.callTool(name,apply);assert.deepEqual(receivedArgs,apply);
    assert.equal(calls.filter(method=>method==='tools/call').length,before+1,'live backend validator remains the only domain authority; no hidden retry');
  }
  const attachmentIntent={attachmentId:randomUUID(),ownerDecisionId:randomUUID(),clientRequestId:randomUUID(),expectedTaskUpdatedAt:new Date().toISOString()};
  await client.callTool('delete_attachment',attachmentIntent);
  assert.deepEqual(receivedArgs,attachmentIntent,'exact target/owner decision stay backend authority; host never reads bytes or substitutes a human assertion');
  for(const [name,fields]of Object.entries({search_agent_guidance:{query:'follow-up'},get_agent_skill:{skillId:'company-skill',sections:['instructions','execution']},get_agent_procedure:{procedureId:randomUUID()}})){
    assert.equal(tools.find(tool=>tool.name===name).annotations.readOnlyHint,true);
    const input={...args,...fields};await client.callTool(name,input);assert.deepEqual(receivedArgs,input);
  }
  echoed=true;await assert.rejects(client.callTool('get_task',{}),/INVALID_RESPONSE/);
  broken=true;await assert.rejects(client.callTool('get_task',{}),error=>error.code==='ASSISTANT_MCP_UNAVAILABLE'&&!error.message.includes('PRIVATE'));
  assert.equal((await store.get({origin,kind:'device',id:assistantId})).credential,credential,'failure preserves the exact pairing');
  assert.throws(()=>validateRemoteMcpPublicationConfig({schemaVersion:1,endpoint:origin+'/mcp/assistant',transport:'streamable_http',
    protocolVersion:'2025-03-26',authentication:{type:'assistant_device'},headers:{},allowedTools:['get_task']}),
    error=>error.code==='REMOTE_MCP_UNSUPPORTED_AUTH', 'public Remote MCP declarations cannot request the trusted device profile');
});

// New domain fields come from the exact live catalogue. The generic host must
// preserve nested references/options and immutable arguments, rather than copy
// a second schema, synthesize approval flags, or replay a failed business write.
test('assistant MCP preserves live accepted-file and question-choice schemas and forwards each intent once',async()=>{
  const origin='https://assistant.test',assistantId=randomUUID(),deviceId=randomUUID(),store=memoryStore();
  await store.put({origin,kind:'device',id:assistantId},{assistantId,deviceId,credential:`tda_${'o'.repeat(43)}`,expiresAt:1});
  const fields={
    create_comment:{clientRequestId:{type:'string'},bodyMarkdown:{type:'string'},acceptedFiles:{type:'array',items:{type:'object',properties:{runId:{type:'string'},filePath:{type:'string'}},additionalProperties:false},minItems:1,maxItems:10}},
    ask_assistant_owner:{clientRequestId:{type:'string'},questionText:{type:'string'},options:{type:'array',items:{type:'string'},minItems:2,maxItems:8}},
    create_task_relation:{clientRequestId:{type:'string'},targetTaskId:{type:'string'},relationType:{type:'string'}},
    delete_task_relation:{clientRequestId:{type:'string'},relationId:{type:'string'}},
    cancel_agent_workspace_run:{runId:{type:'string',format:'uuid'},reason:{type:'string',minLength:1,maxLength:2000}},
  };
  const calls=[];let failed=false;
  const client=createAssistantMcpClient({origin,assistantId,deviceId,store,httpRequest:async(input)=>{
    const response=result=>({sessionId:'fixture-session',message:{jsonrpc:'2.0',id:input.payload?.id,result}});
    if(input.method==='DELETE')return response({});
    if(input.payload.method==='initialize')return response({protocolVersion:'2025-06-18'});
    if(input.payload.method==='notifications/initialized')return response({});
    if(input.payload.method==='tools/list')return response({tools:[
      {name:'get_assistant_status',description:'Live status',inputSchema:{type:'object'}},
      ...Object.entries(fields).map(([name,properties])=>({name,description:'Current backend contract',
        inputSchema:{type:'object',properties:{...properties,taskPass:{},runtimeSessionProof:{}},required:[...Object.keys(properties),'taskPass','runtimeSessionProof'],additionalProperties:false}})),
    ]});
    assert.equal(input.payload.method,'tools/call');calls.push(structuredClone(input.payload.params));
    if(failed)throw new Error('uncertain private upstream result');
    return response({content:[{type:'text',text:'committed'}]});
  }});
  const tools=await client.listTools();
  for(const [name,properties]of Object.entries(fields)){
    const tool=tools.find(value=>value.name===name);assert.ok(tool);assert.equal(tool.annotations.readOnlyHint,false);
    assert.deepEqual(tool.inputSchema,{type:'object',properties,required:Object.keys(properties),additionalProperties:false});
  }
  const proof={taskPass:{passId:randomUUID()},runtimeSessionProof:{signature:'hook-owned'}};
  const fileBody={...proof,clientRequestId:randomUUID(),bodyMarkdown:'Accepted deliverable',acceptedFiles:[{runId:randomUUID(),filePath:'deliverables/result.pdf'}]};
  const expected=structuredClone(fileBody),pending=client.callTool('create_comment',fileBody);
  fileBody.acceptedFiles[0].filePath='changed-after-invocation.pdf';await pending;
  assert.deepEqual(calls.at(-1),{name:'create_comment',arguments:expected});
  const question={...proof,clientRequestId:randomUUID(),questionText:'Choose the next step',options:['Prepare a draft','Wait for the supplier']};
  await client.callTool('ask_assistant_owner',question);assert.deepEqual(calls.at(-1),{name:'ask_assistant_owner',arguments:question});
  const relation={...proof,clientRequestId:randomUUID(),targetTaskId:randomUUID(),relationType:'Needs coordination'};
  await client.callTool('create_task_relation',relation);assert.deepEqual(calls.at(-1),{name:'create_task_relation',arguments:relation});
  const cancellation={...proof,runId:randomUUID(),reason:'Abandoned preparation; accepted goal retained'};
  await client.callTool('cancel_agent_workspace_run',cancellation);
  assert.deepEqual(calls.at(-1),{name:'cancel_agent_workspace_run',arguments:cancellation});
  const removal={...proof,clientRequestId:randomUUID(),relationId:randomUUID()};failed=true;
  const before=calls.length;await assert.rejects(client.callTool('delete_task_relation',removal),/MCP_UNAVAILABLE/);
  assert.equal(calls.length,before+1,'uncertain mutation must never be repeated by the host');
  assert.deepEqual(calls.at(-1),{name:'delete_task_relation',arguments:removal});
  const beforeCancel=calls.length;
  await assert.rejects(client.callTool('cancel_agent_workspace_run',cancellation),/MCP_UNAVAILABLE/);
  assert.equal(calls.length,beforeCancel+1,'an uncertain cancellation needs native read-back, never a host retry');
  assert.deepEqual(calls.at(-1),{name:'cancel_agent_workspace_run',arguments:cancellation});
});

test('independent task creation uses live native schemas and one immutable owner-reviewed intent', async () => {
  const origin='https://assistant.test',assistantId=randomUUID(),deviceId=randomUUID(),store=memoryStore();
  await store.put({origin,kind:'device',id:assistantId},{assistantId,deviceId,credential:`tda_${'q'.repeat(43)}`,expiresAt:1});
  const properties={title:{type:'string',maxLength:1024},statusCode:{type:'string'},
    assigneeMemberIds:{type:'array',items:{type:'string',format:'uuid'},maxItems:200},
    ownerDecisionId:{type:'string',format:'uuid'},clientRequestId:{type:'string',format:'uuid'},
    expectedTaskUpdatedAt:{type:'string'}};
  const wireSchema={type:'object',properties:{...properties,taskPass:{type:'object'},runtimeSessionProof:{type:'object'}},
    required:[...Object.keys(properties),'taskPass','runtimeSessionProof'],additionalProperties:false};
  const calls=[];let enabled=true,uncertain=false;
  const client=createAssistantMcpClient({origin,assistantId,deviceId,store,httpRequest:async input=>{
    const response=result=>({sessionId:'fixture-session',message:{jsonrpc:'2.0',id:input.payload?.id,result}});
    if(input.method==='DELETE')return response({});
    if(input.payload.method==='initialize')return response({protocolVersion:'2025-06-18'});
    if(input.payload.method==='notifications/initialized')return response({});
    if(input.payload.method==='tools/list')return response({tools:[
      {name:'get_assistant_status',description:'Native status',inputSchema:{type:'object'}},
      ...(enabled?[
        {name:'get_task_create_meta',description:'Fresh native project metadata',inputSchema:{type:'object',properties:{taskPass:{},runtimeSessionProof:{}},required:['taskPass','runtimeSessionProof'],additionalProperties:false}},
        {name:'create_task',description:'Exact owner-reviewed native creation',inputSchema:wireSchema},
      ]:[]),
      {name:'create_task_as_owner',description:'Unreviewed capability',inputSchema:{type:'object'}},
    ]});
    assert.equal(input.payload.method,'tools/call');calls.push(structuredClone(input.payload.params));
    if(uncertain)throw new Error('private ambiguous native response');
    return response({content:[{type:'text',text:'Native receipt'}],structuredContent:{task:{id:randomUUID()}}});
  }});
  const tools=await client.listTools();
  assert.equal(tools.find(tool=>tool.name==='get_task_create_meta').annotations.readOnlyHint,true);
  const create=tools.find(tool=>tool.name==='create_task');assert.equal(create.annotations.readOnlyHint,false);
  assert.deepEqual(create.inputSchema,{type:'object',properties,required:Object.keys(properties),additionalProperties:false});
  assert.ok(!tools.some(tool=>tool.name==='create_task_as_owner'));
  const proof={taskPass:{passId:randomUUID()},runtimeSessionProof:{signature:'observed-hook'}};
  await client.callTool('get_task_create_meta',proof);
  assert.deepEqual(calls.at(-1),{name:'get_task_create_meta',arguments:proof},'no guessed company/project locator or human credentials');
  const intent={...proof,title:'Owner-approved follow-up',statusCode:'queue',assigneeMemberIds:[randomUUID()],
    ownerDecisionId:randomUUID(),clientRequestId:randomUUID(),expectedTaskUpdatedAt:new Date().toISOString()};
  const expected=structuredClone(intent),pending=client.callTool('create_task',intent);
  intent.title='substituted after invocation';intent.assigneeMemberIds.length=0;await pending;
  assert.deepEqual(calls.at(-1),{name:'create_task',arguments:expected},'native owner decision/fields remain unchanged through asynchronous transport');
  uncertain=true;const before=calls.length;
  await assert.rejects(client.callTool('create_task',expected),error=>error.code==='ASSISTANT_MCP_UNAVAILABLE');
  assert.equal(calls.length,before+1,'unknown creation result requires native receipt read-back, never a second host attempt');
  assert.deepEqual(calls.at(-1),{name:'create_task',arguments:expected});
  enabled=false;
  assert.deepEqual((await client.listTools()).map(tool=>tool.name),['get_assistant_status'],'older backend is not supplemented with copied/default schemas');
});

test('self-repair proxies the dedicated live schema and exact immutable intent without exposing generic restore',async()=>{
  const origin='https://assistant.test',assistantId=randomUUID(),deviceId=randomUUID(),store=memoryStore();
  await store.put({origin,kind:'device',id:assistantId},{assistantId,deviceId,credential:`tda_${'p'.repeat(43)}`,expiresAt:1});
  // This is intentionally a changed synthetic server contract, not a second
  // production validator. A newly advertised optional native field must survive
  // projection without the generic host maintaining its own recovery schema.
  const properties={operation:{enum:['retract','restore']},workspaceId:{type:'string',format:'uuid'},
    runId:{type:'string',format:'uuid'},expectedHead:{type:'string'},targetHead:{type:'string'},
    correctionRunId:{type:'string',format:'uuid'},errorKind:{type:'string'},agentRecognizedOwnError:{type:'boolean'},reason:{type:'string'},futureNativeField:{type:'boolean'}};
  const required=['operation','workspaceId','runId','expectedHead'];
  const calls=[];let failed=false;
  const client=createAssistantMcpClient({origin,assistantId,deviceId,store,httpRequest:async input=>{
    const response=result=>({sessionId:'fixture-session',message:{jsonrpc:'2.0',id:input.payload?.id,result}});
    if(input.method==='DELETE')return response({});
    if(input.payload.method==='initialize')return response({protocolVersion:'2025-06-18'});
    if(input.payload.method==='notifications/initialized')return response({});
    if(input.payload.method==='tools/list')return response({tools:[
      {name:'get_assistant_status',description:'Status',inputSchema:{type:'object'}},
      {name:'repair_assistant_workspace_result',description:'Current dedicated native repair',
        inputSchema:{type:'object',properties:{...properties,taskPass:{},runtimeSessionProof:{}},
          required:[...required,'taskPass'],additionalProperties:false},
        annotations:{readOnlyHint:false,destructiveHint:true,idempotentHint:false}},
      {name:'restore_agent_workspace_revision',description:'Human route',inputSchema:{type:'object'}},
      {name:'retract_agent_workspace_run_result',description:'Human route',inputSchema:{type:'object'}},
    ]});
    assert.equal(input.payload.method,'tools/call');calls.push(structuredClone(input.payload.params));
    if(failed)throw new Error('uncertain native result, no replay');
    return response({content:[{type:'text',text:'Inspect native receipt'}],structuredContent:{retracted:true,corrected:false}});
  }});
  const tools=await client.listTools();
  assert.deepEqual(tools.map(tool=>tool.name),['get_assistant_status','repair_assistant_workspace_result']);
  assert.deepEqual(tools[1].inputSchema,{type:'object',properties,required,additionalProperties:false});
  assert.deepEqual(tools[1].annotations,{readOnlyHint:false,destructiveHint:true,idempotentHint:false,openWorldHint:false});
  const admission={taskPass:{passId:randomUUID()},runtimeSessionProof:{signature:'hook-owned'}};
  const source={...admission,operation:'retract',workspaceId:randomUUID(),runId:randomUUID(),expectedHead:'a'.repeat(40),
    errorKind:'incorrect_result',agentRecognizedOwnError:true};
  const expected=structuredClone(source),pending=client.callTool('repair_assistant_workspace_result',source);
  source.expectedHead='b'.repeat(40);await pending;
  assert.deepEqual(calls.at(-1),{name:'repair_assistant_workspace_result',arguments:expected});
  const restore={...admission,operation:'restore',workspaceId:expected.workspaceId,runId:expected.runId,
    expectedHead:expected.expectedHead,targetHead:'c'.repeat(40),reason:'Established own error'};
  await client.callTool('repair_assistant_workspace_result',restore);
  assert.deepEqual(calls.at(-1),{name:'repair_assistant_workspace_result',arguments:restore});
  const verified={...expected,expectedHead:'d'.repeat(40),correctionRunId:randomUUID()};
  await client.callTool('repair_assistant_workspace_result',verified);
  assert.deepEqual(calls.at(-1),{name:'repair_assistant_workspace_result',arguments:verified});
  failed=true;const before=calls.length;
  await assert.rejects(client.callTool('repair_assistant_workspace_result',restore),/MCP_UNAVAILABLE/);
  assert.equal(calls.length,before+1,'an uncertain native restore never becomes a second attempt');
  for(const name of ['restore_agent_workspace_revision','retract_agent_workspace_run_result'])
    await assert.rejects(client.callTool(name,restore),/CAPABILITY_UNAVAILABLE/);
  assert.equal(calls.length,before+1,'human routes are refused before remote I/O');
});

test('managed schema fields are hidden in root alternatives while nested business fields and original validators remain intact',()=>{
  const business={type:'object',properties:{taskPass:{type:'string'},runtimeSessionProof:{type:'string'},sourceProcessingProof:{type:'string'}},required:['taskPass','runtimeSessionProof','sourceProcessingProof']};
  const branch={type:'object',properties:{taskPass:{type:'object'},runtimeSessionProof:{type:'object'},sourceProcessingProof:{type:'object'},encryptedMaterialWitness:{type:'object'},parameters:{oneOf:[business]}},required:['taskPass','runtimeSessionProof','sourceProcessingProof','encryptedMaterialWitness','parameters'],additionalProperties:false};
  const source={type:'object',allOf:[{anyOf:[branch,{oneOf:[branch]}]}],$defs:{business}};
  const before=structuredClone(source),result=assistantModelInputSchema(source);
  assert.deepEqual(source,before,'projection must never edit the actual wire validators');
  for(const root of [result.allOf[0].anyOf[0],result.allOf[0].anyOf[1].oneOf[0]]){
    assert.deepEqual(root.required,['parameters']);assert.deepEqual(Object.keys(root.properties),['parameters']);
    assert.deepEqual(root.properties.parameters.oneOf[0],business,'nested native JSON fields retain their domain meaning');
  }
  assert.deepEqual(result.$defs,source.$defs);assert.equal(result.allOf[0].anyOf[0].additionalProperties,false);
});
test('bounded MCP metadata elides draft07 only for proven equivalent ref-free schemas',()=>{
  const source={$schema:'http://json-schema.org/draft-07/schema#',type:'object',properties:{
    title:{type:'string',maxLength:12},default:{enum:[{items:['business data']}]}},required:['title'],
    additionalProperties:false,allOf:[{if:{properties:{title:{const:'yes'}}},then:{required:['default']}}]};
  const before=structuredClone(source),projected=assistantModelInputSchema(source,{compactDialect:true});
  assert.deepEqual(source,before);assert.equal(projected.$schema,undefined);
  assert.deepEqual(projected.properties,source.properties);assert.deepEqual(projected.required,['title']);
  for(const extra of [{properties:{x:{$ref:'#/definitions/x'}},definitions:{x:{type:'string'}}},
    {items:[{type:'string'}]},{dependencies:{x:['y']}},{unevaluatedProperties:false},{customKeyword:true},
    {$schema:'https://json-schema.org/draft/2020-12/schema'},{$id:'https://schema.test/root'}]){
    const unknown={...source,...extra};
    assert.equal(assistantModelInputSchema(unknown,{compactDialect:true}).$schema,unknown.$schema);
  }
  assert.equal(assistantModelInputSchema(source).$schema,source.$schema,'normal projection retains its original dialect');
});

test('unprojectable root references and excessive root alternatives fail before model discovery',()=>{
  for(const source of [{type:'object',$ref:'#/$defs/root',$defs:{root:{type:'object'}}},{type:'object',anyOf:{}},{type:'object',anyOf:[null]},
    {type:'object',anyOf:Array.from({length:513},()=>({type:'object'}))}]){
    assert.throws(()=>assistantModelInputSchema(source),error=>error.code==='ASSISTANT_MCP_INVALID_RESPONSE');
  }
  let nested={type:'object'};for(let i=0;i<34;i++)nested={type:'object',allOf:[nested]};
  assert.throws(()=>assistantModelInputSchema(nested),error=>error.code==='ASSISTANT_MCP_INVALID_RESPONSE');
});

test('assistant MCP shares one absolute network deadline and never retries a timed-out call',async()=>{
  const origin='https://assistant.test',assistantId=randomUUID(),deviceId=randomUUID(),store=memoryStore();
  await store.put({origin,kind:'device',id:assistantId},{assistantId,deviceId,credential:`tda_${'d'.repeat(43)}`,expiresAt:1});
  let calls=0;
  const client=createAssistantMcpClient({origin,assistantId,deviceId,store,timeoutMs:100,httpRequest:async(_input,{signal})=>{
    calls++;await new Promise((resolve,reject)=>{if(signal.aborted)reject(new Error('abort'));else signal.addEventListener('abort',()=>reject(new Error('abort')),{once:true});});
  }});
  const keepAlive=setTimeout(()=>{},1000);
  try{await assert.rejects(client.callTool('get_task',{}),/MCP_UNAVAILABLE/);assert.equal(calls,1);}
  finally{clearTimeout(keepAlive);}
});


import { AsyncResource } from 'node:async_hooks';
import path from 'node:path';
import os from 'node:os';
import { request as nativeWorkspaceRequest, requireToken as nativeWorkspaceToken } from '../host-runtime/scripts/trelio-workspace.mjs';
import { ASSISTANT_MCP_READ_TOOLS, createAssistantWorkspaceProfile, assistantTaskStorageDirectory } from '../host-runtime/scripts/trelio-assistant-transport.mjs';
import { withWorkspaceExecutionProfile, currentWorkspaceExecutionProfile,
  ensureCompanyEncryptionContext } from '../host-runtime/scripts/trelio-workspace.mjs';

const workspaceProfileFixture = async ({encryptedTool=null,encryptedInspection=false,workspaceRun=false,encryptedAttachment=false,secretBrowserFill=null,secretGeneration=null,secretSkill=null,remoteMcp=null,passLinks={},lock=(_file,action)=>action()}={}) => {
  const identity={schemaVersion:1,origin:encryptedTool||encryptedInspection||workspaceRun||encryptedAttachment?'https://trelio.ru':'https://assistant.test',assistantId:randomUUID(),deviceId:randomUUID()};
  const pass={schemaVersion:1,assistantId:identity.assistantId,deviceId:identity.deviceId,companyId:randomUUID(),taskId:randomUUID(),
    passId:randomUUID(),deliveryId:randomUUID(),threadId:randomUUID(),bindingId:randomUUID(),bindingRevision:1,...passLinks};
  const keys=generateKeyPairSync('ed25519'), store=memoryStore(), credential='tda_'+randomBytes(32).toString('base64url');
  const runtime={schemaVersion:1,passId:pass.passId,threadId:pass.threadId,state:{runtimeSessionId:randomUUID(),
    expiresAt:new Date(Date.now()+300_000).toISOString(),privateKeyPkcs8:keys.privateKey.export({type:'pkcs8',format:'der'}).toString('base64url'),
    observation:{schemaVersion:1,clientFamily:'codex',modelId:'gpt-6.1-sol',effortLevel:'high',evidenceLevel:'local_observed',source:'codex_hook'}}};
  await store.put({origin:identity.origin,kind:'device',id:identity.assistantId},{assistantId:identity.assistantId,deviceId:identity.deviceId,credential,expiresAt:1});
  await store.put({origin:identity.origin,kind:'runtime',id:pass.passId},runtime);
  let active=pass, currentIdentity=identity, live=true, contacts=0;
  const host={readIdentity:async()=>currentIdentity,readActivePass:async()=>active};
  const client={readTaskPass:async()=>{contacts++;return {...pass,state:live?'leased':'closed',leaseExpiresAt:new Date(Date.now()+300_000).toISOString()};},
    readSourceIntake:async()=>{contacts++;return {...active,id:active.passId,readConfirmed:true,ownerPrivateRead:true,
      state:live?'leased':'closed',leaseExpiresAt:new Date(Date.now()+300_000).toISOString()};}};
  const locator={companySlug:'encrypted',projectSlug:`e-${randomUUID()}`,taskNumber:30};
  const descriptor=encryptedTool?{schemaVersion:1,nativeTool:encryptedTool,arguments:encryptedTool==='get_task_sections'
    ? {...locator,sections:['comments']} : {...locator,
      ...(encryptedTool==='search_agent_guidance'?{query:'SYNTHETIC_TITLE'}:{}),
      ...(encryptedTool==='get_agent_procedure'?{procedureId:randomUUID()}:{})},
    ...({get_task_create_meta:'task_create_meta',search_agent_guidance:'guidance_company',get_agent_procedure:'procedure_company'}[encryptedTool]
      ?{contextRead:{get_task_create_meta:'task_create_meta',search_agent_guidance:'guidance_company',get_agent_procedure:'procedure_company'}[encryptedTool]}:{}),
    companyId:pass.companyId,taskId:pass.taskId,passId:pass.passId,
    assistantUserId:identity.assistantId,deviceId:identity.deviceId,requestOrigin:'https://e2ee.trelio.ru'}:null;
  const inspectionDescriptor=encryptedInspection?{schemaVersion:1,companyId:pass.companyId,companySlug:'encrypted',workspaceId:randomUUID(),requestOrigin:'https://e2ee.trelio.ru'}:null;
  const runIdentity=workspaceRun?{workspaceId:randomUUID(),runId:randomUUID()}:null;
  const profile=await createAssistantWorkspaceProfile({identity,store,host,client,workspaceRun:runIdentity,encryptedTaskRead:descriptor,encryptedInspection:inspectionDescriptor,secretBrowserFill,secretGeneration,
    secretSkill:typeof secretSkill==='function'?secretSkill({pass,runtime}):secretSkill,
    remoteMcp:typeof remoteMcp==='function'?remoteMcp({pass,runtime}):remoteMcp,
    lockDirectory:path.join(os.tmpdir(),'synthetic-assistant-workspace-locks'),lock});
  return {identity,pass,keys,store,credential,runtime,profile,descriptor,inspectionDescriptor,runIdentity,host,client,contacts:()=>contacts,
    changeIdentity:value=>{currentIdentity=value;},changePass:value=>{active=value;},close:()=>{live=false;}};
};

test('Telegram account inventory identifies a unique native source without choosing or authorizing a send', async () => {
  const f=await workspaceProfileFixture();
  const projectId=randomUUID(), ownAccount=randomUUID(), otherAccount=randomUUID();
  const source={id:randomUUID(),companyId:f.pass.companyId,deviceId:f.identity.deviceId,
    projectId:null,localAccountId:ownAccount,skillId:'telegram-mtproto',state:'active',revision:1};
  const other={...source,id:randomUUID(),localAccountId:otherAccount,state:'available'};
  let rows=[source,other], reads=0;
  f.client.sourceAccounts=async (companyId,signal)=>{
    assert.equal(companyId,f.pass.companyId);assert.ok(signal);reads++;return rows;
  };
  const accounts=[{id:ownAccount,bound:true,label:'telegram-mtproto'},
    {id:otherAccount,bound:true,label:'telegram-mtproto'}];
  const request={companyId:f.pass.companyId,projectId,accounts};
  assert.deepEqual(await f.profile.describeTelegramTaskAccount(request),{sourceId:source.id,
    localAccountId:ownAccount,sourceRevision:1,basis:'current_native_telegram_source',
    sessionVerified:false,providerWriteAuthorized:false});
  assert.equal(await f.profile.describeTelegramTaskAccount({...request,companyId:randomUUID()}),null);
  assert.equal(reads,1,'a foreign scope must refuse before inventory');
  assert.equal(await f.profile.describeTelegramTaskAccount({...request,accounts:[accounts[1]]}),null);
  rows=[source,{...other,state:'active',projectId:randomUUID()}];
  assert.equal((await f.profile.describeTelegramTaskAccount(request)).localAccountId,ownAccount);
  rows=[source,{...other,state:'active',projectId}];
  assert.equal(await f.profile.describeTelegramTaskAccount(request),null);
  rows=[source];
  f.client.sourceAccounts=async ()=>{f.close();return rows;};
  await assert.rejects(f.profile.describeTelegramTaskAccount(request));
});

test('Workspace proof lock covers only its coherent runtime snapshot, with native/private late fences outside',async()=>{
  let locked=false,runtimeReads=0,replaceIdentity=false;
  const f=await workspaceProfileFixture({lock:async(_file,action)=>{
    assert.equal(locked,false);locked=true;try{return await action();}finally{locked=false;}
  }});
  const read=f.store.get,identity=f.host.readIdentity,live=f.client.readTaskPass;
  f.store.get=async input=>{
    if(input.kind==='runtime'){assert.equal(locked,true);runtimeReads++;}
    else assert.equal(locked,false,'device credential I/O cannot starve another read behind the proof lock');
    if(replaceIdentity&&input.kind==='device')f.changeIdentity({...f.identity,deviceId:randomUUID()});
    return read(input);
  };
  f.host.readIdentity=async()=>{assert.equal(locked,false,'host/private identity I/O stays outside the proof snapshot');return identity();};
  f.client.readTaskPass=async input=>{assert.equal(locked,false,'native HTTP must not occupy the proof critical section');return live(input);};
  const token=await f.profile.requireToken(f.identity.origin);
  const prepare=()=>f.profile.prepareRequest({origin:f.identity.origin,token,pathname:'/api/agent-workspaces/bridge-compatibility',
    options:{},buildHeaders:(_token,headers)=>new Headers(headers)});
  const first=await prepare();assert.ok(JSON.parse(first.headers.get('x-trelio-assistant-proof')).signature);assert.equal(runtimeReads,1);
  replaceIdentity=true;
  await assert.rejects(prepare(),{code:'ASSISTANT_WORKSPACE_BINDING_CHANGED'},'late identity replacement refuses before any request leaves');
  assert.equal(locked,false);f.close();
});

test('company readonly proofs use fresh atomic private snapshots without competing with registration, and fail closed on transitions',async()=>{
  const f=await workspaceProfileFixture({encryptedTool:'get_task'});
  const active={schemaVersion:1,kind:'source_intake',assistantId:f.identity.assistantId,deviceId:f.identity.deviceId,
    companyId:f.pass.companyId,sourceId:randomUUID(),sourceRevision:1,passId:f.pass.passId,deliveryId:f.pass.deliveryId,
    eventId:randomUUID(),threadId:f.pass.threadId};
  f.changePass(active);
  const descriptor={schemaVersion:1,nativeTool:'search',companyId:active.companyId,companySlug:'encrypted',
    intakePass:{companyId:active.companyId,sourceId:active.sourceId,intakeId:active.passId},
    assistantUserId:f.identity.assistantId,deviceId:f.identity.deviceId,requestOrigin:'https://e2ee.trelio.ru'};
  let locks=0,reads=0,replaceIdentity=false;
  const read=f.store.get;
  f.store.get=async input=>{
    if(input.kind==='runtime')reads++;
    if(replaceIdentity&&input.kind==='device')f.changeIdentity({...f.identity,deviceId:randomUUID()});
    return read(input);
  };
  const profile=await createAssistantWorkspaceProfile({identity:f.identity,store:f.store,host:f.host,client:f.client,
    encryptedCompanyContext:descriptor,lockDirectory:path.join(os.tmpdir(),'synthetic-company-locks'),
    lock:async()=>{locks++;throw Error('SYNTHETIC_EXCLUSIVE_REGISTRATION_BUSY');}});
  const token=await profile.requireToken(f.identity.origin);
  const prepare=()=>profile.prepareRequest({origin:f.identity.origin,token,pathname:'/api/agent-workspaces/bridge-compatibility',
    options:{},buildHeaders:(_token,headers)=>new Headers(headers)});
  try{
    const results=await Promise.all(Array.from({length:4},()=>prepare()));
    assert.equal(locks,0);assert.equal(reads,4,'each request still reads the protected observed session; no key/snapshot cache');
    const proofs=results.map(result=>JSON.parse(result.headers.get('x-trelio-assistant-proof')));
    assert.equal(new Set(proofs.map(proof=>proof.nonce)).size,4);
    for(const proof of proofs)assert.equal(proof.runtimeSessionId,f.runtime.state.runtimeSessionId);
    const slot={origin:f.identity.origin,kind:'runtime',id:active.passId};
    for(const changed of [{...f.runtime,ended:true},{...f.runtime,pending:{observation:f.runtime.state.observation}},
      {...f.runtime,state:{...f.runtime.state,expiresAt:new Date(0).toISOString()}},
      {...f.runtime,threadId:randomUUID()}]){
      await f.store.put(slot,changed);
      await assert.rejects(prepare(),{code:'ASSISTANT_WORKSPACE_SESSION_REQUIRED'});
    }
    await f.store.put(slot,f.runtime);replaceIdentity=true;
    await assert.rejects(prepare(),{code:'ASSISTANT_WORKSPACE_BINDING_CHANGED'},'late identity replacement still refuses');
    f.changeIdentity(f.identity);replaceIdentity=false;f.close();
    await assert.rejects(prepare(),{code:'ASSISTANT_PASS_REVIEW_REQUIRED'},'native closed intake remains authoritative');
  }finally{f.close();}
});

test('every supported source exact-body command requires the common native read observer',async()=>{
  const f=await workspaceProfileFixture();
  try{
    for(const skillId of ['telegram-mtproto','email-imap-smtp','max-web']){
      await assert.rejects(f.profile.prepareSkillBodyRead({artifact:{skillId},runtimeArguments:['read-reference','synthetic']}),
        {code:'ASSISTANT_SOURCE_READ_REQUIRED'});
    }
    assert.equal(await f.profile.prepareSkillBodyRead({artifact:{skillId:'max-web'},runtimeArguments:['probe']}),null,
      'ordinary separately admitted reads are not guessed exact message proofs');
  }finally{f.close();}
});

test('production content preflight refuses encrypted prose before the real MCP tools/call boundary',async()=>{
  const {withAssistantEncryptedWorkspaceArguments,withAssistantCompanyContentArguments}=await import('../host-runtime/scripts/trelio-assistant-entry.mjs');
  const f=await workspaceProfileFixture();let mode='encrypted',inventoryReads=0,remoteCalls=0,loseResponse=false;
  const canary='SYNTHETIC_PRIVATE_COMPANY_CONTENT';
  // Advertise this fixture's actual task-view methods, not the union of all
  // mutually exclusive presentation views (which is not a native catalogue).
  const preflightNames=['get_assistant_status','get_task','create_comment','update_comment','ask_assistant_owner','request_assistant_action',
    'create_task','update_task_title','update_task_description','update_task_custom_field','create_task_control','update_task_control',
    'create_checklist','update_checklist','create_subtask','create_task_relation','cancel_agent_workspace_run','repair_assistant_workspace_result',
    'search_agent_guidance','continue_assistant_workspace_action'];
  f.client.companies=async()=>{inventoryReads++;return [{companyId:f.pass.companyId,encryptionState:mode}];};
  const wire=[],withProfile=action=>action({readCompanyContentMode:f.profile.readCompanyContentMode,preparePrivateSkillArguments:f.profile.preparePrivateSkillArguments,preparePrivateBrowserArguments:f.profile.preparePrivateBrowserArguments,preparePrivateCardArguments:f.profile.preparePrivateCardArguments});
  const client=createAssistantMcpClient({...f.identity,store:f.store,
    withWorkspaceArguments:(input,send)=>withAssistantEncryptedWorkspaceArguments(input,send,{withProfile,
      withManagedContent:(input,send)=>withAssistantCompanyContentArguments(input,send,{withProfile})}),
    httpRequest:async input=>{
      wire.push(JSON.stringify(input.payload??{}));
      const reply=result=>({sessionId:'content-preflight',message:{jsonrpc:'2.0',id:input.payload?.id,result}});
      if(input.method==='DELETE'||input.payload.method==='notifications/initialized')return reply({});
      if(input.payload.method==='initialize')return reply({protocolVersion:'2025-06-18'});
      if(input.payload.method==='tools/list')return reply({tools:preflightNames.map(name=>({name,description:'Native preflight fixture',inputSchema:{type:'object'}}))});
      assert.equal(input.payload.method,'tools/call');remoteCalls++;
      if(loseResponse)throw new Error('SYNTHETIC_LOST_MUTATION_RESULT');
      return reply({content:[{type:'text',text:'native result'}]});
    }});
  const args={clientRequestId:randomUUID(),expectedTaskUpdatedAt:new Date().toISOString(),bodyMarkdown:canary};
  for(const name of ['create_comment','update_comment','ask_assistant_owner','request_assistant_action',
    'create_task','update_task_title','update_task_description','update_task_custom_field',
    'create_task_control','update_task_control','create_checklist','update_checklist','create_subtask',
    'create_task_relation','cancel_agent_workspace_run','repair_assistant_workspace_result','search_agent_guidance']){
    await assert.rejects(client.callTool(name,name==='request_assistant_action'?{...args,operation:'update_task_control',fields:{}}:args),{code:'ASSISTANT_ENCRYPTED_CONTENT_REQUIRED'});
  }
  // URLs, Secret metadata and provider argv can also contain protected company
  // text. They must not reach native HTTP merely to receive its capability deny.
  for(const operation of ['skill_run','secret_create','secret_browser_fill','secret_skill_prepare','secret_skill_run'])
    await assert.rejects(client.callTool('continue_assistant_workspace_action',{schemaVersion:1,operation,parameters:{value:canary}}),
      {code:'ASSISTANT_ENCRYPTED_CONTENT_REQUIRED'});
  // Preparation now rejects this malformed plan before opening a private
  // profile. Its static schema hint must preserve the same no-content/no-HTTP
  // guarantee; genuine encrypted requests below still use the original guard.
  const invalidPlan=await client.callTool('continue_assistant_workspace_action',
    {schemaVersion:1,operation:'secret_browser_prepare',parameters:{value:canary}});
  assert.equal(invalidPlan.isError,true);
  assert.equal(invalidPlan.structuredContent.code,'ASSISTANT_MCP_INPUT_INVALID');
  assert.deepEqual(invalidPlan.structuredContent.recovery.nextCall,
    {tool:'get_assistant_operation_contract',arguments:{operation:'secret_browser_prepare'}});
  assert.equal(JSON.stringify(invalidPlan).includes(canary),false);
  assert.equal(remoteCalls,0);assert.equal(wire.join('').includes(canary),false);
  const retirement={operation:'retract',workspaceId:randomUUID(),runId:randomUUID(),expectedHead:'a'.repeat(40),
    errorKind:'incorrect_result',agentRecognizedOwnError:true};
  await client.callTool('repair_assistant_workspace_result',retirement);
  assert.equal(remoteCalls,1,'structural retirement uses the same native tool once, without opening an encryption key');
  for(const changed of [{...retirement,reason:canary},{...retirement,unknown:canary},
    {...retirement,errorKind:canary},{...retirement,expectedHead:canary},
    {...retirement,operation:'restore',reason:canary}]){
    await assert.rejects(client.callTool('repair_assistant_workspace_result',changed),{code:'ASSISTANT_ENCRYPTED_CONTENT_REQUIRED'});
  }
  assert.equal(remoteCalls,1,'no company prose can ride along with the structural exception');
  assert.ok(inventoryReads>0);assert.equal(f.contacts(),2*inventoryReads,'fresh native pass checks bracket each inventory');
  for(const skillId of ['telegram-mtproto','email-imap-smtp','max-web']){
    const provider=skillId==='email-imap-smtp'?'email':skillId==='max-web'?'max':'telegram';
    const selectors=provider==='email'?['--uid','11','--uid-validity','17']
      :['--chat',provider==='max'?'https://web.max.ru/-77':'-77','--message-id','11'];
    const parameters={skillId,arguments:['read-reference',...selectors,'--expected-revision','b'.repeat(64),
      '--expected-conversation-key',`${provider}-conversation/v1.${'a'.repeat(64)}`,'--local-account',randomUUID()]};
    await client.callTool('continue_assistant_workspace_action',{schemaVersion:1,operation:'skill_run',parameters});
    const before=remoteCalls;
    for(const argumentsList of [['send','--text',canary],parameters.arguments.slice(0,-2),
      [...parameters.arguments,'--query',canary]])
      await assert.rejects(client.callTool('continue_assistant_workspace_action',{schemaVersion:1,operation:'skill_run',
        parameters:{...parameters,arguments:argumentsList}}));
    assert.equal(remoteCalls,before,'only exact structural references cross encrypted MCP, no implicit account or prose');
  }
  assert.equal(remoteCalls,4);assert.equal(wire.join('').includes(canary),false);
  mode=null;await client.callTool('create_comment',args);assert.equal(remoteCalls,5,'legacy null mode is the native plain state');
  mode='plain';loseResponse=true;
  await assert.rejects(client.callTool('create_comment',args),{code:'ASSISTANT_MCP_UNAVAILABLE'});
  assert.equal(remoteCalls,6,'a lost response does not replay the original mutation');
  loseResponse=false;mode='encrypted';const before=inventoryReads;
  await client.callTool('get_task',{});assert.equal(remoteCalls,7);assert.equal(inventoryReads,before,'structural native reads retain their existing encrypted materializer');
});

test('structural Workspace parameters use the common parser before any send or key opening',async()=>{
  const {withAssistantCompanyContentArguments}=await import('../host-runtime/scripts/trelio-assistant-entry.mjs');
  const runIdentity={workspaceId:randomUUID(),runId:randomUUID()},canary='STRUCTURAL_PARAMETERS_PROSE_CANARY';
  let sent=0;
  const invoke=args=>withAssistantCompanyContentArguments({name:'continue_assistant_workspace_action',args},async wire=>{
    assert.equal(JSON.stringify(wire).includes(canary),false);sent++;return {structuredContent:{}};
  },{withProfile:async()=>assert.fail('a structural call must not acquire an encryption key')});
  for(const operation of ['inspect','open','status','heartbeat']){
    const args={schemaVersion:1,operation,parameters:operation==='inspect'?{workspaceId:runIdentity.workspaceId}
      :operation==='open'?runIdentity:{},...(['status','heartbeat'].includes(operation)?{runIdentity}:{})};
    await assert.rejects(invoke({...args,parameters:{...args.parameters,extra:canary}}),{code:'ASSISTANT_WORKSPACE_PLAN_INVALID'});
    await assert.rejects(invoke({...args,extra:canary}),{code:'ASSISTANT_WORKSPACE_PLAN_INVALID'});
    if(operation==='open')await assert.rejects(invoke({...args,parameters:{...args.parameters,directory:`/${canary}`}}),
      {code:'ASSISTANT_WORKSPACE_PLAN_INVALID'});
    assert.equal(sent,['inspect','open','status','heartbeat'].indexOf(operation));
    await invoke(args);
  }
  assert.equal(sent,4);
});

test('encrypted private preparation sends only signed command coordinates with an owned fingerprint; arbitrary vectors never reach HTTP',async()=>{
  const {withAssistantCompanyContentArguments}=await import('../host-runtime/scripts/trelio-assistant-entry.mjs');
  const f=await workspaceProfileFixture();f.client.companies=async()=>[{companyId:f.pass.companyId,encryptionState:'encrypted'}];
  const fingerprint='a'.repeat(43),canary='PRIVATE_AUTH_COMPANY_QUERY_CANARY';
  await f.store.put({origin:f.identity.origin,kind:'company_encryption',id:f.pass.companyId,deviceId:f.identity.deviceId},
    {assistantId:f.identity.assistantId,deviceId:f.identity.deviceId,companyId:f.pass.companyId,record:{fingerprint}});
  const parameters={secretId:randomUUID(),runId:randomUUID(),fieldKey:'value',environmentVariable:'TRELIO_AUTH_TOKEN',
    skill:{companyId:f.pass.companyId,skillId:'auth-fixture',releaseId:randomUUID(),runtimeSessionId:f.runtime.state.runtimeSessionId,commandId:'authenticate'}};
  let calls=0;const wire=[],invoke=p=>withAssistantCompanyContentArguments({name:'continue_assistant_workspace_action',
    args:{schemaVersion:1,operation:'secret_skill_prepare',parameters:p}},async args=>{calls++;wire.push(JSON.stringify(args));return args;},
    {withProfile:action=>action({readCompanyContentMode:f.profile.readCompanyContentMode,preparePrivateSkillArguments:f.profile.preparePrivateSkillArguments})});
  const result=await invoke(parameters);assert.equal(result.parameters.encryptionFingerprint,fingerprint);assert.equal(calls,1);
  for(const changed of [{...parameters,reason:canary},{...parameters,encryptionFingerprint:canary},
    {...parameters,skill:{...parameters.skill,arguments:['authenticate','--query',canary]}},
    {...parameters,skill:{...parameters.skill,commandId:canary}}, {...parameters,skill:{...parameters.skill,companyId:randomUUID()}}])
    await assert.rejects(invoke(changed),/ENCRYPTED_CONTENT_REQUIRED/);
  assert.equal(calls,1);assert.equal(wire.join('').includes(canary),false);
  f.close();await assert.rejects(invoke(parameters),/PASS_REVIEW_REQUIRED/);assert.equal(calls,1);
});

test('private neutral creation and pagination reject complete ignored text envelopes BEFORE HTTP',async()=>{
  const {withAssistantCompanyContentArguments}=await import('../host-runtime/scripts/trelio-assistant-entry.mjs');
  const {resolveAssistantCompanyEncryptionDevice}=await import('../host-runtime/scripts/trelio-assistant-private.mjs');
  const f=await workspaceProfileFixture();f.client.companies=async()=>[{companyId:f.pass.companyId,encryptionState:'encrypted'}];
  const managed=await resolveAssistantCompanyEncryptionDevice({identity:f.identity,companyId:f.pass.companyId,store:f.store,
    lockDirectory:path.join(os.tmpdir(),'synthetic-private-neutral-key'),assertCurrent:async()=>{},lock:(_file,action)=>action()});
  let calls=0;const canary='PRIVATE_NEUTRAL_IGNORED_CANARY',wire=[];
  const invoke=args=>withAssistantCompanyContentArguments({name:'continue_assistant_workspace_action',args},async args=>{calls++;wire.push(JSON.stringify(args));return args;},
    {withProfile:action=>action({readCompanyContentMode:f.profile.readCompanyContentMode,preparePrivateCardArguments:f.profile.preparePrivateCardArguments})});
  const base={clientRequestId:randomUUID(),ownerDecisionId:randomUUID(),expectedTaskUpdatedAt:new Date().toISOString()};
  const create={schemaVersion:1,operation:'secret_create',parameters:{...base,metadata:{metadataMode:'neutral',cardType:'login'}}};
  const runIdentity={workspaceId:randomUUID(),runId:randomUUID()},neutralPlan={cardType:'password',generatedFields:[{key:'password',generator:'password',length:32}]};
  const generate={schemaVersion:1,operation:'secret_generate',runIdentity,parameters:{...base,runId:runIdentity.runId,neutralPlan}};
  const list={schemaVersion:1,operation:'secret_list',parameters:{offset:0,limit:50}};
  for(const args of [{...list,note:canary},{...list,parameters:{query:canary}}, {...list,parameters:{limit:canary}},
    {...list,taskPass:{companyId:f.pass.companyId,taskId:f.pass.taskId,passId:f.pass.passId,note:canary}},
    {...list,runtimeSessionProof:{signature:canary}},
    {...list,runtimeSessionProof:{schemaVersion:1,runtimeSessionId:randomUUID(),nonce:randomUUID(),issuedAt:`January 1 2026 (${canary})`,signature:'a'.repeat(86)}},
    {...create,parameters:{...create.parameters,expectedTaskUpdatedAt:`January 1 2026 (${canary})`}}, {...create,reason:canary},
    {...create,parameters:{...create.parameters,metadata:{...create.parameters.metadata,name:canary}}},
    {...generate,parameters:{...generate.parameters,neutralPlan:{...neutralPlan,note:canary}}},
    {...generate,runIdentity:{...runIdentity,note:canary}}, {...generate,parameters:{...generate.parameters,reason:canary}}])
    await assert.rejects(invoke(args),/ENCRYPTED_CONTENT_REQUIRED/);
  assert.equal(calls,0,'closed pagination/card/context DTO precedes every HTTP send');
  assert.deepEqual(await invoke(list),list);
  assert.equal((await invoke(create)).parameters.encryptionFingerprint,managed.fingerprint);
  assert.equal((await invoke(generate)).parameters.encryptionFingerprint,managed.fingerprint);
  assert.equal(calls,3);assert.doesNotMatch(wire.join(''),new RegExp(canary));
});

test('encrypted private browser signs normalized native targets and keeps full URL only in local fill plans',async()=>{
  const {withAssistantCompanyContentArguments}=await import('../host-runtime/scripts/trelio-assistant-entry.mjs');
  const {resolveAssistantCompanyEncryptionDevice}=await import('../host-runtime/scripts/trelio-assistant-private.mjs');
  const crypto=await import('../host-runtime/scripts/trelio-company-encryption.mjs');
  const f=await workspaceProfileFixture();f.client.companies=async()=>[{companyId:f.pass.companyId,encryptionState:'encrypted'}];
  const managed=await resolveAssistantCompanyEncryptionDevice({identity:f.identity,companyId:f.pass.companyId,store:f.store,
    lockDirectory:path.join(os.tmpdir(),'synthetic-browser-key'),assertCurrent:async()=>{},lock:(_f,fn)=>fn()});
  const canary='PRIVATE_BROWSER_PATH_QUERY_CANARY',targetUrl=`https://example.invalid/account/${canary}?flow=${canary}`;
  const target={targetOrigin:'https://example.invalid',targetUrlSha256:createHash('sha256').update(targetUrl).digest('hex')};
  const runIdentity={workspaceId:randomUUID(),runId:randomUUID()},secretId=randomUUID(),grantId=randomUUID();let calls=0,tamper=false;
  const args={schemaVersion:1,operation:'secret_browser_prepare',parameters:{secretId,runId:runIdentity.runId,
    steps:[{targetUrl,frames:[{targetUrl:targetUrl+'#/frame'}],fields:[{fieldKey:'password',accessibleName:'Clave de acceso'}],submitSelector:'#submit'}]}};
  const withProfile=action=>action({readCompanyContentMode:f.profile.readCompanyContentMode,
    preparePrivateBrowserArguments:f.profile.preparePrivateBrowserArguments,preparePrivateSkillArguments:f.profile.preparePrivateSkillArguments});
  const invoke=input=>withAssistantCompanyContentArguments({name:'continue_assistant_workspace_action',args:input},async wire=>{
    calls++;assert.doesNotMatch(JSON.stringify(wire),new RegExp(canary));
    if(wire.operation==='secret_browser_prepare'){
      assert.equal(wire.parameters.steps[0].frames[0].targetUrlSha256,createHash('sha256').update(targetUrl+'#/frame').digest('hex'));
      assert.equal(wire.parameters.steps[0].fields[0].accessibleName,'Clave de acceso');
    }
    const {encryptedPlan,...parameters}=wire.parameters,record={schemaVersion:1,operation:wire.operation,
      ...(wire.runIdentity?{runIdentity:wire.runIdentity}:{}),parameters};
    assert.equal(encryptedPlan.fingerprint,managed.fingerprint);
    assert.equal(await crypto.verifyCompanyEncryptionRecord(managed.publicSigningJwk,{protocol:'assistant-managed-content/v1',phase:'publication',
      companyId:f.pass.companyId,target:{kind:'task',pass:{companyId:f.pass.companyId,taskId:f.pass.taskId,passId:f.pass.passId}},
      nativeTool:'continue_assistant_workspace_action',arguments:record},encryptedPlan.signature),true);
    const action={schemaVersion:1,operation:'secret_browser_fill',runIdentity,parameters:{grantId,...target,...(tamper?{targetUrlSha256:'a'.repeat(64)}:{})}};
    const value=wire.operation==='secret_browser_prepare'?{prepared:true,grant:{id:grantId,secretId,workspaceId:runIdentity.workspaceId},
      bridge:{action:{arguments:action}}}:{prepared:true,localAction:action};
    return {content:[{type:'text',text:JSON.stringify(value)}],structuredContent:value};
  },{withProfile});
  const prepared=await invoke(args);assert.deepEqual(prepared.structuredContent.bridge.action.arguments.parameters,{grantId,targetUrl});
  const fill={schemaVersion:1,operation:'secret_browser_fill',runIdentity,parameters:{grantId,targetUrl}};
  assert.deepEqual((await invoke(fill)).structuredContent.localAction.parameters,{grantId,targetUrl});assert.equal(calls,2);
  for(const invalid of [{...args,reason:canary},{...args,parameters:{...args.parameters,extra:canary}},
    {...args,parameters:{...args.parameters,steps:[{...args.parameters.steps[0],value:canary}]}},
    {...args,parameters:{...args.parameters,steps:[{...args.parameters.steps[0],frames:[{targetUrl:'https://other.invalid/form'}]}]}},
    {...fill,runIdentity:{...runIdentity,extra:canary}}])await assert.rejects(invoke(invalid));
  assert.equal(calls,2,'unknown protected fields never reach native HTTP');
  tamper=true;await assert.rejects(invoke(args),/PLAN_INVALID/);assert.equal(calls,3,'native target mismatch is not replayed');
  const auth={schemaVersion:1,operation:'secret_skill_prepare',reason:canary,parameters:{secretId,runId:runIdentity.runId,
    fieldKey:'password',environmentVariable:'TRELIO_AUTH',skill:{companyId:f.pass.companyId,skillId:'synthetic',releaseId:randomUUID(),
      runtimeSessionId:f.runtime.state.runtimeSessionId,commandId:'authenticate'}}};
  await assert.rejects(invoke(auth),/ENCRYPTED_CONTENT_REQUIRED/);assert.equal(calls,3);
});

test('observed browser plans carry native document proof through plain and encrypted assistant calls', async t => {
  const {withAssistantEncryptedWorkspaceArguments,validateAssistantWorkspacePlan,executeAssistantWorkspacePlan}=await import('../host-runtime/scripts/trelio-assistant-entry.mjs');
  const {assistantVisualBrowserAccountId,createVisualControlServer,visualSessionBinding}=await import('../host-runtime/scripts/trelio-visual-session.mjs');
  const {browserExecutionDirectory}=await import('../host-runtime/scripts/trelio-browser-session.mjs');
  const {writePrivateJsonFile}=await import('../host-runtime/scripts/trelio-workspace.mjs');
  const {resolveAssistantCompanyEncryptionDevice}=await import('../host-runtime/scripts/trelio-assistant-private.mjs');
  const {ownFixtureHttpServer}=await import('./fixtures/visual-owned-http.mjs');
  const f=await workspaceProfileFixture();
  const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'observed-task-browser-')));
  f.host.configurationDirectory=root;
  const observation={siteOrigin:'https://entry.test',targetOrigin:'https://identity.test',sessionId:randomUUID(),frameId:randomUUID()};
  const target={targetOrigin:observation.targetOrigin,
    targetUrlSha256:createHash('sha256').update('https://identity.test/form?token=fixture').digest('hex'),
    observedFrameSha256:'a'.repeat(64)};
  let browserReads=0, mode='plain', refuse=false, sends=0;
  const token=randomBytes(32).toString('hex');
  const control=createVisualControlServer({token,dispatch:()=>assert.fail('no visual input'),secretDispatch(message){
    browserReads++;
    assert.deepEqual(message,{operation:'observe',sessionId:observation.sessionId,frameId:observation.frameId,expectedOrigin:observation.targetOrigin});
    return refuse?{state:'refused',reasonCode:'target_url_changed'}:{state:'observed',...target};
  }});
  const listener=ownFixtureHttpServer(control,t.signal);
  t.after(async()=>{await listener.stop();await fs.rm(root,{recursive:true,force:true});});
  await listener.listen();
  const now=Date.now(), memberId=randomUUID(), ownerIdentity={...f.identity,companyId:f.pass.companyId};
  const runtimeSessionId=f.runtime.state.runtimeSessionId;
  const env={TRELIO_ORIGIN:f.identity.origin,TRELIO_SKILL_ID:'assistant-browser',
    TRELIO_SKILL_ACCOUNT_JSON:JSON.stringify({id:assistantVisualBrowserAccountId(ownerIdentity,observation.siteOrigin)}),
    TRELIO_SKILL_COMPANY_ID:f.pass.companyId,TRELIO_SKILL_MEMBER_ID:memberId,TRELIO_SKILL_RUNTIME_SESSION_ID:runtimeSessionId,
    TRELIO_BROWSER_SESSION_POLICY_JSON:JSON.stringify({apiVersion:1,sessionClass:'protected-snapshot',manualAssist:true,leaseMs:120000}),
    TRELIO_BROWSER_SESSION_STARTED_AT:String(now),TRELIO_BROWSER_SESSION_DEADLINE_AT:String(now+120000)};
  const binding=visualSessionBinding(env);
  const active=path.join(browserExecutionDirectory(path.join(root,'visual-browser',binding.scope),env),'active');
  await fs.mkdir(active,{recursive:true,mode:0o700});
  await writePrivateJsonFile(path.join(active,'owner.json'),{schemaVersion:1,token,pid:process.pid,scope:binding.scope,
    bindingHash:binding.bindingHash,port:control.address().port,deadlineAt:binding.deadlineAt,executionOwner:binding.executionOwner,
    origins:[observation.siteOrigin],presentation:'hidden',externalNavigation:true,assistantBrowserSecrets:true,
    mailIdentity:{origin:f.identity.origin,companyId:f.pass.companyId,memberId}});
  f.client.companies=async()=>[{companyId:f.pass.companyId,encryptionState:mode}];
  await resolveAssistantCompanyEncryptionDevice({identity:f.identity,companyId:f.pass.companyId,store:f.store,
    lockDirectory:path.join(root,'encryption-locks'),assertCurrent:async()=>{},lock:(_file,action)=>action()});
  const runIdentity={runId:randomUUID(),workspaceId:randomUUID()},grantId=randomUUID(),secretId=randomUUID();
  const scope={companyId:f.pass.companyId,taskId:f.pass.taskId,passId:f.pass.passId,assistantUserId:f.identity.assistantId,deviceId:f.identity.deviceId};
  const prepare={schemaVersion:1,operation:'secret_browser_prepare',parameters:{runId:runIdentity.runId,secretId,
    steps:[{observation,fields:[{fieldKey:'password',selector:'#password'}]}]}};
  const invoke=args=>withAssistantEncryptedWorkspaceArguments({name:'continue_assistant_workspace_action',args},async wire=>{
    sends++;
    assert.doesNotMatch(JSON.stringify(wire),/frameId|siteOrigin|targetUrl"|observation|fixture/u);
    const {encryptedPlan,...parameters}=wire.parameters;
    assert.equal(Boolean(encryptedPlan),mode==='encrypted');
    if(wire.operation==='secret_browser_prepare')assert.deepEqual(parameters.steps,[{fields:[{fieldKey:'password',selector:'#password'}],...target}]);
    else assert.deepEqual(parameters,{grantId,...target});
    const action={schemaVersion:1,operation:'secret_browser_fill',runIdentity,parameters:{grantId,...target}};
    const value=wire.operation==='secret_browser_prepare'
      ?{prepared:true,grant:{id:grantId,secretId,workspaceId:runIdentity.workspaceId,browserSteps:[target]},bridge:{action:{arguments:action}}}
      :{prepared:true,scope,localAction:action};
    return {content:[],structuredContent:value};
  },{withProfile:action=>action(f.profile)});
  const dispatcher=await import('../host-runtime/scripts/trelio-local-context.mjs');
  let invocationCount=0;
  for(mode of ['plain','encrypted']){
    const prepared=await invoke(prepare);
    assert.equal(prepared.isError,undefined,JSON.stringify(prepared.structuredContent));
    const next=prepared.structuredContent.bridge.action.arguments;
    assert.deepEqual(next.parameters,{grantId,observation});
    assert.doesNotMatch(JSON.stringify(prepared),/targetUrlSha256|observedFrameSha256|browserSteps/u);
    const reply=await invoke(next),execution=await validateAssistantWorkspacePlan(reply.structuredContent);
    assert.deepEqual(execution.localAction.parameters,{grantId,observation,observedFrameSha256:target.observedFrameSha256});
    assert.deepEqual(execution.invocation.argumentsList,['secret','browser-fill','--grant',grantId]);
    // Exercise the actual assistant worker and common dispatcher, which
    // rebuilds its argv after validating the private plan. Only the final
    // browser consumes the grant, so this boundary test stops at runBridge.
    const worker=await executeAssistantWorkspacePlan(reply.structuredContent,{
      expectedOrigin:f.identity.origin,
      withProfile:async(action,options)=>{
        assert.deepEqual(options.secretBrowserFill,{...runIdentity,grantId,observation,observedFrameSha256:target.observedFrameSha256});
        return action({identity:f.identity,host:f.host,store:f.store,prepareWorkspaceRun:async()=>null});
      },
      loadCommon:async()=>({requireToken:async()=>({}),request:async()=>({run:{id:runIdentity.runId,workspaceId:runIdentity.workspaceId}}),
        readBoundedResponseBuffer:async response=>Buffer.from(JSON.stringify(response)),
        // Browser fill uses the already opened checkout. It must not create one.
        assertPrivatePathKind:async(_root,kind)=>assert.equal(kind,'directory')}),
      loadContext:async()=>({readOpenedWorkspaceRunIdentity:async()=>runIdentity,
        handleTrelioWorkspaceActionOperation:(origin,action,options)=>dispatcher.handleTrelioWorkspaceActionOperation(origin,action,
          {...options,runBridge:async(_origin,argv,runOptions)=>{
            invocationCount++;assert.deepEqual(argv,['secret','browser-fill','--grant',grantId]);
            assert.equal(runOptions.input,undefined);
            return {stdout:'synthetic final executor boundary'};
          }})}),
    });
    assert.equal(worker.stdout,'synthetic final executor boundary');
  }
  assert.deepEqual([browserReads,sends,invocationCount],[4,4,2]);
  const mixed=structuredClone(prepare);mixed.parameters.steps[0].targetUrl='https://identity.test/form';
  const invalid=await invoke(mixed);
  assert.equal(invalid.structuredContent.code,'ASSISTANT_MCP_INPUT_INVALID');
  assert.deepEqual([browserReads,sends],[4,4]);
  refuse=true;
  const closed=await invoke(prepare);
  assert.deepEqual(closed.structuredContent,{code:'SECRET_BROWSER_PREFLIGHT_FAILED',stage:'preflight',
    reasonCode:'target_url_changed',secretRequested:false,grantConsumedByAttempt:false});
  assert.deepEqual([browserReads,sends],[5,4]);
  const bound=await workspaceProfileFixture({secretBrowserFill:{...runIdentity,grantId,observation,observedFrameSha256:target.observedFrameSha256}});
  const handle=await bound.profile.requireToken(bound.identity.origin),base=`/api/agent-secrets/checkout-grants/${grantId}`;
  const header='x-trelio-agent-secret-observed-frame-sha256';
  for(const [suffix,method,body,expected] of [
    [`/browser-fill-context?runId=${runIdentity.runId}`,'GET',undefined,target.observedFrameSha256],
    ['/consume','POST',{runId:runIdentity.runId},target.observedFrameSha256],
    ['/browser-fill-outcome','POST',{runId:runIdentity.runId,outcome:'succeeded'},null],
  ]){
    const request=await bound.profile.prepareRequest({origin:bound.identity.origin,token:handle,pathname:base+suffix,
      options:{method,headers:{[header]:'caller cannot choose this binding'},...(body?{body:JSON.stringify(body)}:{})},
      buildHeaders:(_value,headers)=>new Headers(headers)});
    assert.equal(request.headers.get(header),expected);
  }
});

test('content mode never falls back to plain on missing inventory, transition, stale pass or changed identity',async()=>{
  const {withAssistantCompanyContentArguments}=await import('../host-runtime/scripts/trelio-assistant-entry.mjs');
  const f=await workspaceProfileFixture();let rows=[],sent=0,afterInventory=()=>{};
  f.client.companies=async()=>{afterInventory();return rows;};
  const invoke=()=>withAssistantCompanyContentArguments({name:'create_comment',args:{bodyText:'SYNTHETIC_PRIVATE'}},
    async()=>{sent++;},{withProfile:action=>action({readCompanyContentMode:f.profile.readCompanyContentMode})});
  for(rows of [[],[{companyId:randomUUID(),encryptionState:'plain'}],
    [{companyId:f.pass.companyId,encryptionState:'encrypting'}],[{companyId:f.pass.companyId}],
    [{companyId:f.pass.companyId,encryptionState:'plain'},{companyId:f.pass.companyId,encryptionState:'plain'}]])
    await assert.rejects(invoke(),{code:'ASSISTANT_WORKSPACE_BINDING_CHANGED'});
  f.client.companies=async()=>{throw Object.assign(new Error('synthetic unavailable'),{code:'ASSISTANT_TRANSPORT_UNAVAILABLE'});};
  await assert.rejects(invoke(),{code:'ASSISTANT_TRANSPORT_UNAVAILABLE'});
  f.client.companies=async()=>{f.changeIdentity({...f.identity,deviceId:randomUUID()});return [{companyId:f.pass.companyId,encryptionState:'plain'}];};
  await assert.rejects(invoke(),{code:'ASSISTANT_WORKSPACE_BINDING_CHANGED'});
  f.changeIdentity(f.identity);f.client.companies=async()=>{f.close();return [{companyId:f.pass.companyId,encryptionState:'plain'}];};
  await assert.rejects(invoke(),{code:'ASSISTANT_PASS_REVIEW_REQUIRED'});
  assert.equal(sent,0,'no failed or late authority check exposes prose to send');
});

test('content mode composes the real device client identity with the versioned host journal and retains late fences',async()=>{
  const {readAssistantCompanyContentMode}=await import('../host-runtime/scripts/trelio-assistant-transport.mjs');
  const stored={schemaVersion:1,origin:'https://assistant.test',assistantId:randomUUID(),deviceId:randomUUID()};
  const store=memoryStore(),credential=`tda_${'i'.repeat(43)}`,companyId=randomUUID();
  await store.put({origin:stored.origin,kind:'device',id:stored.assistantId},{assistantId:stored.assistantId,deviceId:stored.deviceId,credential,expiresAt:1});
  const pass={schemaVersion:1,assistantId:stored.assistantId,deviceId:stored.deviceId,companyId,taskId:randomUUID(),
    passId:randomUUID(),deliveryId:randomUUID(),threadId:randomUUID(),bindingId:randomUUID(),bindingRevision:2};
  let current=stored,active=pass,mode='plain',state='leased',history,afterInventory=()=>{},reads=0,inventories=0;
  const host={readIdentity:async()=>current,readActivePass:async()=>active};
  const client=createAssistantDeviceClient({...stored,store,http:async(operation,input,token)=>{
    assert.equal(token,credential);
    if(operation==='companies'){
      inventories++;afterInventory();
      return {assistantUserId:stored.assistantId,bindingId:stored.deviceId,
        companies:[{id:companyId,memberId:randomUUID(),slug:'synthetic',encryptionState:mode}]};
    }
    assert.equal(operation,'passRead');reads++;
    assert.deepEqual(input,{companyId,taskId:pass.taskId,passId:pass.passId});
    return {...pass,state,leaseRevision:1,leaseExpiresAt:new Date(Date.now()+600000).toISOString(),...history,
      execution:{modelId:'gpt-6.1-sol',effortLevel:'xhigh',revision:1}};
  }});
  assert.deepEqual(Object.keys(client.identity),['origin','assistantId','deviceId']);
  for(mode of ['plain','encrypted',null])
    assert.equal((await readAssistantCompanyContentMode({identity:client.identity,host,client})).encryptionState,mode??'plain');
  assert.equal(reads,6);assert.equal(inventories,3,'each real inventory is bracketed by independent native pass reads');
  for(const change of [{origin:'https://foreign.test'},{assistantId:randomUUID()},{deviceId:randomUUID()},{schemaVersion:2}]){
    current={...stored,...change};
    await assert.rejects(readAssistantCompanyContentMode({identity:client.identity,host,client}),{code:'ASSISTANT_WORKSPACE_BINDING_CHANGED'});
  }
  current=stored;mode='encrypted';
  afterInventory=()=>{current={...stored,deviceId:randomUUID()};};
  await assert.rejects(readAssistantCompanyContentMode({identity:client.identity,host,client}),{code:'ASSISTANT_WORKSPACE_BINDING_CHANGED'});
  current=stored;afterInventory=()=>{active={...pass,bindingRevision:3};};
  await assert.rejects(readAssistantCompanyContentMode({identity:client.identity,host,client}),{code:'ASSISTANT_WORKSPACE_BINDING_CHANGED'});
  active=pass;afterInventory=()=>{state='closed';};
  await assert.rejects(readAssistantCompanyContentMode({identity:client.identity,host,client}),{code:'ASSISTANT_PASS_REVIEW_REQUIRED'});
  const writerRetirementReceiptId=randomUUID();
  history={workMode:'task',
    retiredReconcile:{passId:randomUUID(),writerRetirementReceiptId,expectedLeaseRevision:4},
    retiredScheduled:{writerRetirementReceiptId,dueAt:Date.now()-60_000}};
  active={...pass,retiredPass:{writerRetirementReceiptId:randomUUID(),expectedLeaseRevision:1}};
  afterInventory=()=>{};
  assert.equal((await readAssistantCompanyContentMode({identity:client.identity,host,client})).encryptionState,'encrypted');
  afterInventory=()=>{history={...history,leaseRevision:2};};
  await assert.rejects(readAssistantCompanyContentMode({identity:client.identity,host,client}),{code:'ASSISTANT_PASS_REVIEW_REQUIRED'});
});

test('the SAME content mode preflight uses an intake lease without inventing a task pass',async()=>{
  const {readAssistantCompanyContentMode}=await import('../host-runtime/scripts/trelio-assistant-transport.mjs');
  const identity={schemaVersion:1,origin:'https://assistant.test',assistantId:randomUUID(),deviceId:randomUUID()};
  const pass={schemaVersion:1,kind:'source_intake',assistantId:identity.assistantId,deviceId:identity.deviceId,
    companyId:randomUUID(),sourceId:randomUUID(),sourceRevision:3,passId:randomUUID(),deliveryId:randomUUID(),eventId:randomUUID(),threadId:randomUUID()};
  const deviceIdentity=createAssistantDeviceClient({...identity,store:memoryStore(),http:async()=>assert.fail('taskless native methods are selected below')}).identity;
  const host={readIdentity:async()=>identity,readActivePass:async()=>pass};
  let reads=0,closed=false;
  const client={readTaskPass:async()=>assert.fail('taskless intake never borrows a task'),
    readSourceIntake:async locator=>{
      reads++;assert.deepEqual(locator,{companyId:pass.companyId,sourceId:pass.sourceId,intakeId:pass.passId});
      return {state:closed?'closed':'leased',threadId:pass.threadId,eventId:pass.eventId,sourceRevision:pass.sourceRevision,
        leaseExpiresAt:new Date(Date.now()+600000).toISOString()};
    },companies:async()=>[{companyId:pass.companyId,encryptionState:'encrypted'}]};
  assert.equal((await readAssistantCompanyContentMode({identity:deviceIdentity,host,client})).encryptionState,'encrypted');
  assert.equal(reads,2);
  client.companies=async()=>{closed=true;return [{companyId:pass.companyId,encryptionState:'plain'}];};
  await assert.rejects(readAssistantCompanyContentMode({identity:deviceIdentity,host,client}),{code:'ASSISTANT_PASS_REVIEW_REQUIRED'});
  assert.equal(reads,4,'a late source stop cannot release prose through a cached plain mode');
});

test('native encrypted refusal is consumed once by the trusted materializer under the original MCP deadline',async()=>{
  const f=await workspaceProfileFixture({encryptedTool:'get_task'});let writes=0,hydrations=0,mode='valid';
  const descriptor=f.descriptor;
  const base={...f.identity,store:f.store,httpRequest:async input=>{
    const response=result=>({sessionId:'encrypted-read',message:{jsonrpc:'2.0',id:input.payload?.id,result}});
    if(input.method==='DELETE'||input.payload.method==='notifications/initialized')return response({});
    if(input.payload.method==='initialize')return response({protocolVersion:'2025-06-18'});
    if(input.payload.method==='tools/list')return response({tools:[{name:'get_task',description:'Native exact read',inputSchema:{type:'object'}}]});
    assert.equal(input.payload.method,'tools/call');writes++;
    return response({isError:true,content:[{type:'text',text:'ASSISTANT_ENCRYPTED_TASK_READ_REQUIRED'}],
      structuredContent:{code:'ASSISTANT_ENCRYPTED_TASK_READ_REQUIRED',localRead:mode==='foreign'
        ? {...descriptor,deviceId:randomUUID()}:mode==='origin'?{...descriptor,requestOrigin:'https://foreign.test'}:descriptor}});
  }};
  await assert.rejects(createAssistantMcpClient(base).callTool('get_task',{}),{code:'ASSISTANT_CAPABILITY_UNAVAILABLE'});
  const client=createAssistantMcpClient({...base,materializeEncryptedTask:async({descriptor:received,signal})=>{
    hydrations++;assert.deepEqual(received,descriptor);assert.ok(signal);signal.throwIfAborted();
    return {structuredContent:{schemaVersion:3},content:[{type:'text',text:'hydrated'}]};
  }});
  assert.equal((await client.callTool('get_task',{})).content[0].text,'hydrated');
  for(const failure of ['foreign','origin']){mode=failure;await assert.rejects(client.callTool('get_task',{}));}
  assert.equal(writes,4,'one call per explicit request, no automatic MCP replay');assert.equal(hydrations,1);
});

test('managed encryption identity is scoped to the live pass and cannot select another company or human device', async()=>{
  const f=await workspaceProfileFixture();
  const select=scope=>f.profile.resolveCompanyEncryptionDevice(scope);
  await assert.rejects(select({origin:'https://other.test',companyId:f.pass.companyId}),/BINDING_CHANGED/);
  await assert.rejects(select({origin:f.identity.origin,companyId:randomUUID()}),/BINDING_CHANGED/);
  assert.equal(f.contacts(),0,'foreign selection fails before a native request or key access');
  const device=await select({origin:f.identity.origin,companyId:f.pass.companyId});
  assert.ok(device.privateKeys.signingPrivateKey);
  const again=await select({origin:f.identity.origin,companyId:f.pass.companyId});
  assert.equal(again.fingerprint,device.fingerprint);
  f.close();
  await assert.rejects(select({origin:f.identity.origin,companyId:f.pass.companyId}),/PASS_REVIEW_REQUIRED/);
});

test('encrypted guidance keeps original query only in memory across the real MCP proxy and restores it for local ranking',async()=>{
  const {withAssistantCompanyContentArguments}=await import('../host-runtime/scripts/trelio-assistant-entry.mjs');
  const f=await workspaceProfileFixture({encryptedTool:'search_agent_guidance'});
  const original={query:'GUIDANCE_QUERY_PRIVATE_CANARY',hints:['GUIDANCE_HINT_PRIVATE_CANARY']};
  let materializations=0,calls=0;const wire=[];
  const client=createAssistantMcpClient({...f.identity,store:f.store,
    withWorkspaceArguments:(input,send)=>withAssistantCompanyContentArguments(input,send,{withProfile:action=>action({readCompanyContentMode:async()=>'encrypted'})}),
    materializeEncryptedTask:async({descriptor})=>{
      materializations++;assert.deepEqual({query:descriptor.arguments.query,hints:descriptor.arguments.hints},original);
      assert.equal(descriptor.contextRead,'guidance_company');return {content:[],structuredContent:{guidance:[]}};
    },httpRequest:async input=>{
      wire.push(JSON.stringify(input.payload??{}));
      const reply=result=>({sessionId:'local-guidance',message:{jsonrpc:'2.0',id:input.payload?.id,result}});
      if(input.method==='DELETE'||input.payload.method==='notifications/initialized')return reply({});
      if(input.payload.method==='initialize')return reply({protocolVersion:'2025-06-18'});
      if(input.payload.method==='tools/list')return reply({tools:[{name:'search_agent_guidance',description:'Synthetic native catalogue',inputSchema:{type:'object'}}]});
      calls++;assert.equal(input.payload.params.arguments.query,'[local guidance]');assert.equal(input.payload.params.arguments.hints,undefined);
      const descriptor=structuredClone(f.descriptor);delete descriptor.arguments.query;
      return reply({isError:true,content:[{type:'text',text:'ASSISTANT_ENCRYPTED_TASK_READ_REQUIRED'}],structuredContent:{
        code:'ASSISTANT_ENCRYPTED_TASK_READ_REQUIRED',localRead:descriptor}});
    }});
  try{await client.callTool('search_agent_guidance',original);assert.equal(calls,1);assert.equal(materializations,1);
    assert.doesNotMatch(wire.join(''),/GUIDANCE_QUERY_PRIVATE_CANARY|GUIDANCE_HINT_PRIVATE_CANARY/);
  }finally{f.close();}
});

test('owner-private company question reaches the SAME native search and encrypted materializer without borrowing a task',async()=>{
 const {withAssistantCompanyContentArguments}=await import('../host-runtime/scripts/trelio-assistant-entry.mjs');
 const identity={origin:'https://trelio.ru',assistantId:randomUUID(),deviceId:randomUUID()};
 const pass={schemaVersion:1,kind:'source_intake',assistantId:identity.assistantId,deviceId:identity.deviceId,
  companyId:randomUUID(),sourceId:randomUUID(),sourceRevision:1,passId:randomUUID(),deliveryId:randomUUID(),eventId:randomUUID(),threadId:randomUUID()};
 const locator={companyId:pass.companyId,sourceId:pass.sourceId,intakeId:pass.passId},store=memoryStore();
 const credential=`tda_${'i'.repeat(43)}`;
 await store.put({origin:identity.origin,kind:'device',id:identity.assistantId},{...identity,credential,expiresAt:1});
 const canonical={type:'object',properties:{queries:{type:'array',items:{type:'string'}},intakePass:{},taskPass:{},runtimeSessionProof:{}},required:['queries'],additionalProperties:false};
 const local=key=>({type:'object',properties:{localContextRead:{type:'boolean',const:true},[key]:{},runtimeSessionProof:{}},
  required:['localContextRead',key,'runtimeSessionProof'],additionalProperties:false});
 const schema={type:'object',anyOf:[canonical,local('taskPass'),local('intakePass')],additionalProperties:true};
 assert.equal(assistantModelInputSchema(schema).anyOf.length,1,'both opaque host branches remain hidden');
 const args={queries:['OWNER_COMPANY_QUERY_CANARY'],intakePass:locator,runtimeSessionProof:{synthetic:true}};
 const descriptor={schemaVersion:1,nativeTool:'search_tasks',companyId:pass.companyId,companySlug:'company',intakePass:locator,
  assistantUserId:identity.assistantId,deviceId:identity.deviceId,requestOrigin:'https://e2ee.trelio.ru'};
 let sends=0,materialized=0;const wire=[];
 const client=createAssistantMcpClient({...identity,store,readActivePass:async()=>pass,
  withWorkspaceArguments:(input,send)=>withAssistantCompanyContentArguments(input,send,{companyContextRead:true,
   withProfile:action=>action({readCompanyContentMode:async()=>'encrypted'})}),
  materializeEncryptedCompanyContext:async input=>{materialized++;assert.deepEqual(input.arguments,args);
   assert.deepEqual(input.descriptor,descriptor);return {content:[],structuredContent:{tasks:[{title:'Verified plan',id:randomUUID()}]}};},
  httpRequest:async input=>{
   assert.equal(input.config.headers['x-trelio-assistant-capability-profile'],'company_context');
   wire.push(JSON.stringify(input.payload??{}));
   const reply=result=>({sessionId:'intake-company-read',message:{jsonrpc:'2.0',id:input.payload?.id,result}});
   if(input.method==='DELETE'||input.payload.method==='notifications/initialized')return reply({});
   if(input.payload.method==='initialize')return reply({protocolVersion:'2025-06-18'});
   if(input.payload.method==='tools/list')return reply({tools:[{name:'search_tasks',description:'Native canonical task search',inputSchema:schema}]});
   sends++;assert.deepEqual(input.payload.params.arguments,{localContextRead:true,intakePass:locator,runtimeSessionProof:args.runtimeSessionProof});
   return reply({isError:true,content:[],structuredContent:{code:'ASSISTANT_ENCRYPTED_COMPANY_READ_REQUIRED',localRead:descriptor}});
  }});
 const result=await client.callTool('search_tasks',args);
 assert.equal(result.structuredContent.tasks[0].title,'Verified plan');assert.equal(sends,1);assert.equal(materialized,1);
 assert.doesNotMatch(wire.join(''),/OWNER_COMPANY_QUERY_CANARY/);
 const {validateAssistantEncryptedCompanyRead}=await import('../host-runtime/scripts/trelio-assistant-transport.mjs');
 assert.deepEqual(await validateAssistantEncryptedCompanyRead({descriptor,identity,pass}),descriptor);
 for(const changed of [{...descriptor,taskId:randomUUID()},{...descriptor,intakePass:{...locator,sourceId:randomUUID()}},
   {...descriptor,intakePass:{...locator,intakeId:randomUUID()}}])
  await assert.rejects(validateAssistantEncryptedCompanyRead({descriptor:changed,identity,pass}));
 await assert.rejects(validateAssistantEncryptedCompanyRead({descriptor,identity,pass:{...pass,intakeKind:'route_existing'}}));
 await assert.rejects(client.callTool('create_task',args),/CAPABILITY_UNAVAILABLE/);
});

test('ordinary task reads retain their native view while owner intake negotiates company reads',async()=>{
 const identity={origin:'https://view-regression.test',assistantId:randomUUID(),deviceId:randomUUID()},store=memoryStore();
 const credential=`tda_${'v'.repeat(43)}`;
 await store.put({origin:identity.origin,kind:'device',id:identity.assistantId},{...identity,credential,expiresAt:1});
 let active={kind:'task'},calls=0;const views=[];
 const client=createAssistantMcpClient({...identity,store,readActivePass:async()=>active,httpRequest:async input=>{
  const view=input.config.headers['x-trelio-assistant-capability-profile']??'task';
  assert.equal(view,active.kind==='source_intake'?'company_context':'task');
  const reply=result=>({sessionId:'native-view',message:{jsonrpc:'2.0',id:input.payload?.id,result}});
  if(input.method==='DELETE'||input.payload.method==='notifications/initialized')return reply({});
  if(input.payload.method==='initialize'){views.push(view);return reply({protocolVersion:'2025-06-18'});}
  if(input.payload.method==='tools/list')return reply({tools:[{name:'get_task',description:'Exact native read',inputSchema:{type:'object'}}]});
  assert.equal(input.payload.method,'tools/call');calls++;return reply({content:[],structuredContent:{view}});
 }});
 assert.equal((await client.callTool('get_task',{})).structuredContent.view,'task');
 active={kind:'source_intake'};
 assert.equal((await client.callTool('get_task',{})).structuredContent.view,'company_context');
 active={kind:'source_intake',intakeKind:'route_existing'};
 await assert.rejects(client.callTool('get_task',{}),{code:'ASSISTANT_CAPABILITY_UNAVAILABLE'});
 active={kind:'task'};
 assert.equal((await client.callTool('get_task',{})).structuredContent.view,'task');
 assert.deepEqual(views,['task','company_context','task']);assert.equal(calls,3,'routing-only intake refuses before native I/O');
});

test('production default factory protects initial search and fetch before native MCP calls without a presentation switch',async()=>{
 const {createProductionAssistantMcp}=await import('../host-runtime/scripts/trelio-assistant-entry.mjs');
 const identity={origin:'https://factory-discovery.test',assistantId:randomUUID(),deviceId:randomUUID()},store=memoryStore();
 await store.put({origin:identity.origin,kind:'device',id:identity.assistantId},{...identity,credential:`tda_${'f'.repeat(43)}`,expiresAt:1});
 let active={kind:'task'},mode='encrypted';const calls=[],wire=[];
 // Trusted constructor callback only, like context/withProfile. No model/CLI,
 // configuration file or environment may replace the production HTTP path.
 const client=await createProductionAssistantMcp({context:action=>action({identity},{readActivePass:async()=>active},store),
  withProfile:action=>action({readCompanyContentMode:async()=>mode}),httpRequest:async input=>{
   assert.equal(input.config.endpoint,identity.origin+'/mcp/assistant');
   const message=input.payload;wire.push(JSON.stringify(message));
   const response=result=>({sessionId:'synthetic-factory',message:{jsonrpc:'2.0',id:message?.id,result}});
   if(input.method==='DELETE'||message.method==='notifications/initialized')return response({});
   if(message.method==='initialize')return response({protocolVersion:'2025-06-18'});
   if(message.method==='tools/list')return response({tools:['search','fetch'].map(name=>({name,description:'Synthetic native discovery',inputSchema:{type:'object'}}))});
   assert.equal(message.method,'tools/call');
   assert.equal(input.config.headers['x-trelio-assistant-capability-profile'],'company_context');
   calls.push(message.params);return response({content:[],structuredContent:{nativeRead:true}});
  }});
 const admission={taskPass:{companyId:randomUUID(),taskId:randomUUID(),passId:randomUUID()},runtimeSessionProof:{synthetic:true}};
 for(const [name,business]of [['search',{queries:['PRIVATE_FIRST_TURN_QUERY']}],['fetch',{id:'PRIVATE_SELECTED_SOURCE'}]]){
  await client.callTool(name,{...business,...admission});
  assert.deepEqual(calls.at(-1).arguments,{localContextRead:true,...admission});
 }
 assert.doesNotMatch(wire.join(''),/PRIVATE_FIRST_TURN_QUERY|PRIVATE_SELECTED_SOURCE/);
 const count=calls.length;mode='encrypting';
 await assert.rejects(client.callTool('search',{queries:['MUST_STAY_LOCAL'],...admission}),/ASSISTANT_ENCRYPTED_CONTENT_REQUIRED/);
 assert.equal(calls.length,count);
 mode='plain';await client.callTool('search',{queries:['PLAIN_QUERY'],...admission});
 assert.deepEqual(calls.at(-1).arguments,{queries:['PLAIN_QUERY'],...admission});
 active={kind:'source_intake',intakeKind:'route_existing'};
 await assert.rejects(client.callTool('search',{queries:['DENIED_ORIGIN']}),/CAPABILITY_UNAVAILABLE/);
 assert.doesNotMatch(wire.join(''),/MUST_STAY_LOCAL|DENIED_ORIGIN/);
});

test('production search preparation preserves native admission and returns only the exact current recipient descriptor',async()=>{
 const {createProductionAssistantMcp}=await import('../host-runtime/scripts/trelio-assistant-entry.mjs');
 const identity={origin:'https://deferred-factory.test',assistantId:randomUUID(),deviceId:randomUUID()},store=memoryStore();
 await store.put({origin:identity.origin,kind:'device',id:identity.assistantId},{...identity,credential:`tda_${'p'.repeat(43)}`,expiresAt:1});
 const companyId=randomUUID(),locator={companyId,sourceId:randomUUID(),intakeId:randomUUID()};
 const descriptor={schemaVersion:1,nativeTool:'search',companyId,companySlug:'synthetic',intakePass:locator,
  assistantUserId:identity.assistantId,deviceId:identity.deviceId,requestOrigin:'https://e2ee.trelio.ru'};
 const binding={scopeId:randomUUID(),scopeEpoch:1,deviceId:randomUUID(),envelopeId:randomUUID()};
 let nativeCalls=0,opened=0;const wire=[];
 const client=await createProductionAssistantMcp({prepareCompanySearch:true,
  context:action=>action({identity},{readActivePass:async()=>({kind:'source_intake'})},store),
  withProfile:async(action,options)=>{
   if(options.encryptedCompanyContext)assert.deepEqual(options.encryptedCompanyContext,descriptor);
   return action({identity,readCompanyContentMode:async()=>'encrypted',prepareCompanyContextRead:async()=>{
    opened++;return {runtime:{scope:{id:binding.scopeId,epoch:1},device:{id:binding.deviceId},envelope:{id:binding.envelopeId}}};
   }});
  },httpRequest:async input=>{
   const message=input.payload;wire.push(JSON.stringify(message));
   const response=result=>({sessionId:'synthetic-prepare',message:{jsonrpc:'2.0',id:message?.id,result}});
   if(input.method==='DELETE'||message.method==='notifications/initialized')return response({});
   if(message.method==='initialize')return response({protocolVersion:'2025-06-18'});
   if(message.method==='tools/list')return response({tools:[{name:'search',description:'Native search',inputSchema:{type:'object'}}]});
   nativeCalls++;assert.deepEqual(message.params.arguments,{localContextRead:true,intakePass:locator,runtimeSessionProof:{nonce:1}});
   return response({isError:true,content:[],structuredContent:{code:'ASSISTANT_ENCRYPTED_COMPANY_READ_REQUIRED',localRead:descriptor}});
  }});
 const result=await client.callTool('search',{queries:['DEFERRED_PRIVATE_QUERY_CANARY'],intakePass:locator,runtimeSessionProof:{nonce:1}});
 assert.deepEqual(result,{content:[],_meta:{'trelio/assistant-company-read':{schemaVersion:1,descriptor,binding}}});
 assert.equal(nativeCalls,1);assert.equal(opened,1);assert.doesNotMatch(wire.join(''),/DEFERRED_PRIVATE_QUERY_CANARY/);
 await assert.rejects(createProductionAssistantMcp({prepareCompanySearch:'true'}),{code:'ASSISTANT_REQUEST_INVALID'});
});

test('company read negotiation hides only the closed host branch and keeps original query off MCP HTTP',async()=>{
  const {withAssistantCompanyContentArguments}=await import('../host-runtime/scripts/trelio-assistant-entry.mjs');
  const f=await workspaceProfileFixture({encryptedTool:'get_task'});
  const canonical={type:'object',properties:{queries:{type:'array',items:{type:'string'}},companySlugs:{type:'array',items:{type:'string'}},
    taskPass:{},runtimeSessionProof:{}},required:['queries'],additionalProperties:false};
  const local={type:'object',properties:{localContextRead:{type:'boolean',const:true},taskPass:{},runtimeSessionProof:{}},
    required:['localContextRead','taskPass','runtimeSessionProof'],additionalProperties:false};
  const schema={type:'object',anyOf:[canonical,local],additionalProperties:true};
  const projected=assistantModelInputSchema(schema);
  assert.equal(projected.anyOf.length,1);
  assert.deepEqual(Object.keys(projected.anyOf[0].properties),['queries','companySlugs']);
  assert.deepEqual(projected.anyOf[0].required,['queries']);
  assert.equal(schema.anyOf.length,2,'projection never mutates the wire validators');
  assert.throws(()=>assistantModelInputSchema({...schema,anyOf:[canonical,{...local,properties:{...local.properties,arbitrary:{}}}]}),
    {code:'ASSISTANT_MCP_INVALID_RESPONSE'});
  const privateQuery='COMPANY_SOURCE_PRIVATE_QUERY_CANARY',args={queries:[privateQuery],companySlugs:['encrypted'],
    taskPass:{companyId:f.pass.companyId,taskId:f.pass.taskId,passId:f.pass.passId},runtimeSessionProof:{synthetic:true}};
  let calls=0,materialized=0,mode='encrypted';const wire=[];
  const descriptor={schemaVersion:1,nativeTool:'search',companyId:f.pass.companyId,companySlug:'encrypted',taskId:f.pass.taskId,
    passId:f.pass.passId,assistantUserId:f.identity.assistantId,deviceId:f.identity.deviceId,requestOrigin:'https://e2ee.trelio.ru'};
  const client=createAssistantMcpClient({...f.identity,store:f.store,presentationProfile:'company_context',
    withWorkspaceArguments:(input,send)=>withAssistantCompanyContentArguments(input,send,{companyContextRead:true,
      withProfile:action=>action({readCompanyContentMode:async()=>mode})}),
    materializeEncryptedCompanyContext:async input=>{materialized++;assert.deepEqual(input.arguments,args);
      assert.deepEqual(input.descriptor,descriptor);return {content:[],structuredContent:{results:[{title:privateQuery}]}};},
    httpRequest:async input=>{
      wire.push(JSON.stringify(input.payload??{}));
      const reply=result=>({sessionId:'company-read',message:{jsonrpc:'2.0',id:input.payload?.id,result}});
      if(input.method==='DELETE'||input.payload.method==='notifications/initialized')return reply({});
      if(input.payload.method==='initialize')return reply({protocolVersion:'2025-06-18'});
      if(input.payload.method==='tools/list')return reply({tools:[{name:'search',description:'Native canonical search',inputSchema:schema}]});
      calls++;assert.deepEqual(input.payload.params.arguments,{localContextRead:true,taskPass:args.taskPass,runtimeSessionProof:args.runtimeSessionProof});
      return reply({isError:true,content:[{type:'text',text:'ASSISTANT_ENCRYPTED_COMPANY_READ_REQUIRED'}],structuredContent:{
        code:'ASSISTANT_ENCRYPTED_COMPANY_READ_REQUIRED',localRead:descriptor}});
    }});
  try{
    const result=await client.callTool('search',args);assert.match(JSON.stringify(result),new RegExp(privateQuery));
    assert.equal(calls,1);assert.equal(materialized,1);assert.doesNotMatch(wire.join(''),new RegExp(privateQuery));
    await assert.rejects(client.callTool('search',{...args,localContextRead:true}),{code:'ASSISTANT_MCP_INPUT_INVALID'});
    mode='encrypting';await assert.rejects(client.callTool('search',args),{code:'ASSISTANT_ENCRYPTED_CONTENT_REQUIRED'});
    assert.equal(calls,1,'a mode transition never retries with the held plaintext query');
  }finally{f.close();}
});

test('selected company file fetch delivers bounded text or original receipt without mirror preparation',async()=>{
  const {materializeAssistantEncryptedCompanyContext}=await import('../host-runtime/scripts/trelio-assistant-transport.mjs');
  const files=await import('../host-runtime/scripts/trelio-workspace-files.mjs');
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'selected-file-text-'));
  const workspaceId=randomUUID(),workspaceHead='a'.repeat(40),filePath='sources/current plan.md';
  const localFilePath=path.join(directory,'original'),descriptor={nativeTool:'fetch',companySlug:'synthetic'};
  const input={id:`workspace-file:${workspaceId}:${workspaceHead}:${encodeURIComponent(filePath)}`};
  let downloads=0,checks=0,denyLate=false;
  const run=()=>materializeAssistantEncryptedCompanyContext({origin:'https://synthetic.invalid',descriptor,name:'fetch',arguments:input,
    context:{handleTrelioLocalContextOperation:()=>assert.fail('an exact file never starts a company mirror')},
    assertCurrent:async()=>{checks++;if(denyLate&&checks===2)throw Object.assign(new Error(),{code:'ASSISTANT_PASS_REVIEW_REQUIRED'});},
    files:{workspaceFileLocatorFromResultId:files.workspaceFileLocatorFromResultId,workspaceFileSearchText:files.workspaceFileSearchText,
      downloadAcceptedWorkspaceFile:async(_origin,locator)=>{downloads++;assert.deepEqual(locator,{workspaceId,workspaceHead,filePath});
        return {delivery:'local-file',localFilePath,...locator};}}});
  try{
    for(const [bytes,inline]of [[Buffer.alloc(0),true],[Buffer.from('Текущий план 🧭'),true],
      [Buffer.from('binary\0original'),false],[Buffer.alloc(256*1024+1,120),false],
      // Valid UTF-8 can exceed the final JSON bound through escaping alone.
      // The SAME original stays accessible, without partial inline content.
      [Buffer.alloc(256*1024,92),false]]){
      await fs.writeFile(localFilePath,bytes,{mode:0o600});checks=0;
      const result=await run();
      assert.equal(checks,2,'fresh admission is repeated after the exact file read');
      assert.equal(result.structuredContent.delivery,inline?'text':'local-file');
      assert.equal(result.structuredContent.text,inline?bytes.toString('utf8'):undefined);
      assert.ok(Buffer.byteLength(JSON.stringify(result))<=512*1024);
      assert.deepEqual(await fs.readFile(localFilePath),bytes,'private input bytes are not edited');
    }
    assert.equal(downloads,5);
    denyLate=true;checks=0;
    await assert.rejects(run(),{code:'ASSISTANT_PASS_REVIEW_REQUIRED'});
  }finally{await fs.rm(directory,{recursive:true,force:true});}
});

test('production owner reply rejects malformed or overflowing private input before native commit in every content mode',async()=>{
  const {createProductionAssistantMcp}=await import('../host-runtime/scripts/trelio-assistant-entry.mjs');
  const identity={origin:'https://synthetic.invalid',assistantId:randomUUID(),deviceId:randomUUID()},store=memoryStore();
  await store.put({origin:identity.origin,kind:'device',id:identity.assistantId},
    {...identity,credential:`tda_${'p'.repeat(43)}`,expiresAt:1});
  const pass={kind:'source_intake',companyId:randomUUID(),sourceId:randomUUID(),passId:randomUUID()};
  let nativeCalls=0;
  const client=await createProductionAssistantMcp({context:action=>action({identity},{readActivePass:async()=>pass},store),
    // This is also the production plain-company branch: managed protection
    // passes arguments unchanged. The outer factory must reject BEFORE it.
    withManagedContent:({args},send)=>send(args),withProfile:()=>assert.fail('no file/content access for malformed text'),
    httpRequest:async input=>{
      const message=input.payload,reply=result=>({sessionId:'synthetic',message:{jsonrpc:'2.0',id:message?.id,result}});
      if(input.method==='DELETE'||message.method==='notifications/initialized')return reply({});
      if(message.method==='initialize')return reply({protocolVersion:'2025-06-18'});
      if(message.method==='tools/list')return reply({tools:[{name:'resolve_assistant_intake',description:'Synthetic native schema',inputSchema:{type:'object'}}]});
      nativeCalls++;return reply({isError:true,content:[],structuredContent:{code:'SYNTHETIC_BEFORE_PENDING'}});
    }});
  for(const replyText of ['\ud800','\udc00','\0',' ', 'x'.repeat(4097),'\u0001'.repeat(2725)]){
    for(const replyFile of [undefined,{workspaceId:randomUUID(),workspaceHead:'a'.repeat(40),name:'original.md'}]){
      await assert.rejects(client.callTool('resolve_assistant_intake',{decision:'reply_owner',replyText,
        ...(replyFile?{replyFile}:{}),clientRequestId:pass.passId,
        intakePass:{companyId:pass.companyId,sourceId:pass.sourceId,intakeId:pass.passId}}),{code:'ASSISTANT_SOURCE_INVALID_INPUT'});
    }
  }
  assert.equal(nativeCalls,0,'a refused body never commits pending or earns a file/provider attempt');
});

test('encrypted company source search uses the SAME HPKE mirror with isolated device namespace and fresh recipient',async()=>{
  if(process.env.TRELIO_ASSISTANT_COMPANY_CONTEXT_FIXTURE!=='1'){
    const root=await fs.mkdtemp(path.join(os.tmpdir(),'assistant-company-read-'));
    const {execFile}=await import('node:child_process'),{promisify}=await import('node:util'),{fileURLToPath}=await import('node:url');
    const env={...process.env,HOME:root,USERPROFILE:root,LOCALAPPDATA:path.join(root,'AppData','Local'),
      TRELIO_WORKSPACE_DISABLE_KEYCHAIN:'1',TRELIO_ASSISTANT_COMPANY_CONTEXT_FIXTURE:'1'};
    delete env.NODE_TEST_CONTEXT;
    let childOrigin='task';
    try{
      for(const originKind of ['task','owner']){
        childOrigin=originKind;
        const child=await promisify(execFile)(process.execPath,['--test','--test-name-pattern','encrypted company source search',fileURLToPath(import.meta.url)],
          // This fixture now decrypts a full 4096-entity native snapshot, not
          // a one-field mock. Only its isolated crypto/child cleanup budget
          // grows; production preparation/MCP deadlines stay unchanged.
          {env:{...env,TRELIO_ASSISTANT_COMPANY_CONTEXT_ORIGIN:originKind},timeout:90000,maxBuffer:1024*1024});
        assert.match(child.stdout,/ASSISTANT_COMPANY_CONTEXT_SEARCH_VERIFIED/u);
      }
    }catch(error){
      const lines=String(error.stdout??'').split('\n').filter(line=>/^\s*(?:error: [^|]|code: |at |stack:|TestContext\.|async )/u.test(line));
      // A killed child may leave no TAP assertion. Retain its closed process
      // outcome instead of losing the distinction between timeout and failure;
      // never print execFile's message/argv, private HOME or raw output.
      const outcome={origin:childOrigin,killed:error.killed===true,
        exitCode:Number.isInteger(error.code)?error.code:null,
        signal:['SIGTERM','SIGKILL','SIGABRT','SIGSEGV'].includes(error.signal)?error.signal:null};
      throw new Error(`Managed company source child failed ${JSON.stringify(outcome)}${lines.length?'\n'+lines.slice(0,15).join('\n'):''}`);
    }finally{await fs.rm(root,{recursive:true,force:true});}
    return;
  }
  const common=await import('../host-runtime/scripts/trelio-workspace.mjs');
  const {materializeAssistantEncryptedCompanyContext}=await import('../host-runtime/scripts/trelio-assistant-transport.mjs');
  const f=await workspaceProfileFixture({encryptedTool:'get_task'});
  const managed=await f.profile.resolveCompanyEncryptionDevice({origin:f.identity.origin,companyId:f.pass.companyId});
  const ownerOrigin=process.env.TRELIO_ASSISTANT_COMPANY_CONTEXT_ORIGIN==='owner';
  const active=ownerOrigin?{schemaVersion:1,kind:'source_intake',assistantId:f.identity.assistantId,deviceId:f.identity.deviceId,
    companyId:f.pass.companyId,sourceId:randomUUID(),sourceRevision:1,passId:f.pass.passId,deliveryId:f.pass.deliveryId,
    eventId:randomUUID(),threadId:f.pass.threadId}:f.pass;
  if(ownerOrigin)f.changePass(active);
  const origin=ownerOrigin?{intakePass:{companyId:active.companyId,sourceId:active.sourceId,intakeId:active.passId}}
    :{taskId:f.pass.taskId,passId:f.pass.passId};
  const descriptor={schemaVersion:1,nativeTool:'search',companyId:f.pass.companyId,companySlug:'encrypted',...origin,
    assistantUserId:f.identity.assistantId,deviceId:f.identity.deviceId,requestOrigin:'https://e2ee.trelio.ru'};
  const profile=await createAssistantWorkspaceProfile({identity:f.identity,store:f.store,host:f.host,client:f.client,
    encryptedCompanyContext:descriptor,lockDirectory:path.join(os.tmpdir(),'synthetic-company-locks'),lock:(_path,action)=>action()});
  const scopeId=randomUUID(),cryptoDeviceId=randomUUID(),entityId=randomUUID(),projectId=randomUUID();
  const pair=await webcrypto.subtle.generateKey({name:'ECDH',namedCurve:'P-256'},true,['deriveBits']);
  const publicJwk=await webcrypto.subtle.exportKey('jwk',pair.publicKey),privateJwk=await webcrypto.subtle.exportKey('jwk',pair.privateKey);
  const aad={suite:'trelio-e2ee-v1',companyId:f.pass.companyId,scopeId,scopeEpoch:1,recipientType:'agent_device',recipientId:cryptoDeviceId};
  const sealed=await hpkeSeal({recipientPublicEncryptionJwk:managed.publicEncryptionJwk,
    plaintext:Buffer.from(JSON.stringify({suite:'trelio-e2ee-v1',version:1,scopePrivateEncryptionJwk:privateJwk})),aad});
  const envelope={id:randomUUID(),...aad,hpkeEnc:sealed.enc,ciphertext:sealed.ciphertext,aad};
  const header={companyId:f.pass.companyId,scopeId,scopeEpoch:1,entityType:'project',entityId,entityRevision:1,schemaVersion:1,purpose:'content'};
  const canary='Synthetic Company Read Source Canary';
  const payload={...header,...await encryptCompanyPayload({scopePublicEncryptionJwk:publicJwk,aad:header,
    payload:{values:{title:canary,rules:'Synthetic source rules'}}})};
  const marker=field=>buildCompanyEncryptedTextMarker(entityId,field);
  const company={id:f.pass.companyId,slug:'encrypted',name:'Synthetic'},projectSlug=`e-${projectId}`;
  const manifest={schemaVersion:2,provider:'local_company_context',generation:'d'.repeat(64),company,viewer:{memberId:randomUUID(),companyRole:'user'},viewerGroupIds:[],
    projects:[{id:projectId,slug:projectSlug,name:marker('title'),isArchived:false},
      {id:randomUUID(),slug:`e-${randomUUID()}`,name:marker('title'),isArchived:false}],tasks:[],acceptedWorkspaces:[],workspaces:[],contextDocuments:[],
    searchDocuments:[{id:`project:encrypted/${projectSlug}`,type:'project',title:marker('title'),stableKey:`encrypted/${projectSlug}/project`,
      referenceValues:[projectId,projectSlug],fields:[{source:'project',text:marker('title')}],metadata:{projectId,projectSlug},revisionToken:'f'.repeat(64)}],
    instructions:{company:{compiledMarkdown:marker('rules')},projects:[],userProfile:null},agentSkills:{company:[],projects:[]},agentProcedures:[]};
  // Native snapshot bounds are per response. A real cold mirror must finish
  // hydration of 4096 selected AEAD fields, then accept another independent
  // exact-source response in the SAME profile. The old lifetime-wide map
  // failed here although neither native response exceeded its own bound.
  const manifestPayloads=[payload];
  for(let offset=0;offset<4095;offset+=128){
    const batch=await Promise.all(Array.from({length:Math.min(128,4095-offset)},async(_,index)=>{
      const id=randomUUID(),aad={...header,entityId:id};
      return {...aad,...await encryptCompanyPayload({scopePublicEncryptionJwk:publicJwk,aad,
        payload:{values:{title:`Synthetic bulk field ${offset+index}`}}})};
    }));
    manifestPayloads.push(...batch);
  }
  for(let offset=1;offset<manifestPayloads.length;offset+=16){
    const selected=manifestPayloads.slice(offset,offset+16),id=randomUUID();
    manifest.searchDocuments.push({id:`project:encrypted/${id}`,type:'project',title:'Synthetic bulk projection',
      stableKey:`encrypted/${id}/project`,referenceValues:[id],
      fields:selected.map(row=>({source:'project',text:buildCompanyEncryptedTextMarker(row.entityId,'title')})),
      metadata:{projectId:id,projectSlug:`e-${id}`},revisionToken:'f'.repeat(64)});
  }
  // Cover the common mirror's primitive-only metadata projection as well as
  // its shallow manifest and record-array hydration boundaries.
  manifest.contextDocuments.push({id:randomUUID(),type:'registry',title:marker('title'),revisionToken:'f'.repeat(64),projectId,projectSlug});
  const extraEntity=randomUUID(),extraAad={...header,entityId:extraEntity};
  const extraPayload={...extraAad,...await encryptCompanyPayload({scopePublicEncryptionJwk:publicJwk,aad:extraAad,
    payload:{values:{rules:'Synthetic exact source rules'}}})};
  const rulesMarkdown='Synthetic current platform rules\n',rulesSha=createHash('sha256').update(rulesMarkdown).digest('hex'),rulesId=randomUUID();
  const sourceTaskId=randomUUID(),workspaceId=randomUUID(),workspaceHead='a'.repeat(40),projectionId=randomUUID(),manifestFileId=randomUUID(),fileId=randomUUID();
  const originalName='SOURCE_PRIVATE_FILENAME_CANARY.pdf',filePath=`originals/${originalName}`,original=Buffer.from('ORIGINAL_PRIVATE_BYTES_CANARY\0');
  const cryptoRoot=await fs.mkdtemp(path.join(os.tmpdir(),'assistant-source-containers-'));
  const container=async(id,type,value)=>{
    const sourcePath=path.join(cryptoRoot,`${id}.source`),destinationPath=path.join(cryptoRoot,`${id}.cipher`);
    await fs.writeFile(sourcePath,value,{mode:0o600});
    await encryptFileToCompanyContainer({sourcePath,destinationPath,scopePublicEncryptionJwk:publicJwk,
      aad:{companyId:f.pass.companyId,scopeId,scopeEpoch:1,entityType:type,entityId:id,entityRevision:1,schemaVersion:1},
      originalName:type.endsWith('_file')?originalName:'manifest',mimeType:type.endsWith('_file')?'application/pdf':'application/json',
      writerDeviceId:cryptoDeviceId,signingPrivateKey:managed.privateKeys.signingPrivateKey});
    return fs.readFile(destinationPath);
  };
  const manifestCipher=await container(manifestFileId,'agent_workspace_browser_manifest',JSON.stringify({schemaVersion:1,
    kind:'agent-workspace-browser-manifest',projectionId,workspaceId,workspaceHead,
    files:[{id:fileId,path:filePath,contentType:'application/pdf',sizeBytes:original.length}]}));
  const fileCipher=await container(fileId,'agent_workspace_browser_file',original);
  const exact={schemaVersion:1,company,viewer:{memberId:randomUUID(),companyRole:'user'},viewerGroupIds:[],projects:manifest.projects.slice(0,1),
    tasks:[{id:sourceTaskId,projectId,projectSlug,number:1,revisionToken:'a'.repeat(64),payload:{company,project:manifest.projects[0],
      task:{id:sourceTaskId,title:marker('title'),status:{code:'active',name:'Active'},participants:[],controls:[]}}}],
    instructions:manifest.instructions,workspaces:[],workspaceEntries:[],contextDocuments:[]};
  const previous=globalThis.fetch,requests=[];let mode='valid',manifestReads=0,fileReads=0,activityReads=0;
  globalThis.fetch=async(url,options)=>{
    url=new URL(url);requests.push({path:url.pathname,body:options.body??''});
    assert.equal(options.headers.get('authorization'),`Bearer ${f.credential}`);assert.equal(options.headers.get('cookie'),null);
    const json=value=>new Response(JSON.stringify(value),{headers:{'content-type':'application/json'}});
    if(url.pathname.endsWith('/bridge-compatibility'))return json({supported:true,minimumVersion:'0.0.0',encryptedDataPlane:{enabled:true,routingVersion:1},
      agentRules:{status:options.headers.get('x-trelio-agent-rules-sha256')===rulesSha?'current':'update_required',revisionId:rulesId,version:1,sha256:rulesSha,rulesMarkdown}});
    if(url.pathname.endsWith('/bridge-routing'))return json({schemaVersion:1,company,encryptionState:'encrypted',encryptedDataPlaneOrigin:descriptor.requestOrigin});
    if(url.pathname==='/api/digital-assistants/runtime/encryption/runtime'){
      const found=url.searchParams.has('fingerprint'),selected={...envelope,...(mode==='recipient'?{id:randomUUID()}: {})};
      return json({state:'encrypted',suite:'trelio-e2ee-v1',company,viewer:{userId:f.identity.assistantId},accessState:found?'ready':'device_required',
        device:found?{id:cryptoDeviceId,fingerprint:managed.fingerprint}:null,scope:found?{id:scopeId,epoch:1,publicEncryptionJwk:publicJwk}:null,envelope:found?selected:null});
    }
    if(ownerOrigin){
      const sent=JSON.parse(options.headers.get('x-trelio-assistant-pass'));
      assert.deepEqual(sent,{kind:'source_intake',...origin.intakePass});
      assert.equal(Object.hasOwn(sent,'taskId'),false,'the real HTTP profile carries no invented task');
    }
    assert.equal(url.origin,descriptor.requestOrigin);
    assert.equal(options.headers.get('x-trelio-assistant-encryption-device'),cryptoDeviceId);
    const binary=/\/files\/([^/]+)\/encrypted-content$/u.exec(url.pathname);
    if(binary){
      fileReads++;assert.ok([manifestFileId,fileId].includes(binary[1]),'only the chosen manifest/file may be fetched');
      const bytes=binary[1]===manifestFileId?manifestCipher:fileCipher;
      return new Response(bytes,{headers:{'content-type':'application/octet-stream','content-length':String(bytes.length),
        'x-trelio-workspace-id':workspaceId,'x-trelio-workspace-head':workspaceHead,
        'x-trelio-ciphertext-sha256':createHash('sha256').update(bytes).digest('hex')}});
    }
    if(url.pathname.endsWith(`/workspaces/${workspaceId}/read-snapshot`)){
      if(mode==='file_denied')return new Response('{}',{status:403,headers:{'content-type':'application/json'}});
      return json({schemaVersion:1,encryptedPayloads:[payload],context:{company,
        workspace:{id:workspaceId,acceptedHead:mode==='file_head'?'b'.repeat(40):workspaceHead},
        agentInstructionsSnapshot:{compiledMarkdown:marker('rules')},userProfileSnapshot:null}});
    }
    if(url.pathname.endsWith(`/workspaces/${workspaceId}`))return json({schemaVersion:1,encryptedPayloads:[],context:{company,
      workspace:{id:workspaceId,acceptedHead:workspaceHead},encryption:{browserProjection:{id:projectionId,manifestFileId,workspaceHead,fileCount:1}}}});
    if(url.pathname.endsWith('/reads/get_task_activity')){
      activityReads++;assert.deepEqual(JSON.parse(options.body).arguments,{companySlug:'encrypted',projectSlug,taskNumber:1,offset:1,limit:1});
      return json({schemaVersion:1,encryptedPayloads:[extraPayload],context:{comments:[{id:randomUUID(),bodyText:buildCompanyEncryptedTextMarker(extraEntity,'rules')}],
        pagination:{offset:1,limit:1,hasMore:true,nextOffset:2}}});
    }
    if(url.pathname.endsWith('/tasks/read')){
      assert.deepEqual(JSON.parse(options.body).tasks,[{projectSlug,taskNumber:1}]);
      return json({schemaVersion:1,encryptedPayloads:[payload],context:exact});
    }
    assert.ok(url.pathname.endsWith('/company-context/encrypted/manifest'));manifestReads++;
    const selected=structuredClone(payload);if(mode==='aad')selected.aad.companyId=randomUUID();
    if(mode==='closed')f.close();
    return json({schemaVersion:1,context:manifest,encryptedPayloads:mode==='missing'?[]:[selected,...manifestPayloads.slice(1)]});
  };
  const run=()=>common.withWorkspaceExecutionProfile(profile,async()=>{
    await profile.prepareCompanyContextRead();
    const root=common.resolveCompanyContextMirrorDirectory();
    assert.match(root,new RegExp(`${f.identity.assistantId}.*${f.identity.deviceId}`));
    return materializeAssistantEncryptedCompanyContext({origin:f.identity.origin,descriptor,name:'search',arguments:{queries:[canary]},
      assertCurrent:profile.prepareCompanyContextRead});
  });
  const read=async(nativeTool,input,inspectTransport)=>{
    const selected={...descriptor,nativeTool};
    const sourceProfile=await createAssistantWorkspaceProfile({identity:f.identity,store:f.store,host:f.host,client:f.client,
      encryptedCompanyContext:selected,lockDirectory:path.join(os.tmpdir(),'synthetic-company-locks'),lock:(_path,action)=>action()});
    return common.withWorkspaceExecutionProfile(sourceProfile,async()=>{
      await sourceProfile.prepareCompanyContextRead();
      if(inspectTransport)return inspectTransport(sourceProfile);
      return materializeAssistantEncryptedCompanyContext({origin:f.identity.origin,descriptor:selected,name:nativeTool,arguments:input,
        assertCurrent:sourceProfile.prepareCompanyContextRead});
    });
  };
  try{
    // Exercise the actual native profile before the backend fixture: only
    // task-only search can place these structural selectors on its GET.
    const plan = async (profile, suffix, headers={}, endpoint='manifest') => profile.prepareRequest({
      origin: descriptor.requestOrigin, token: await profile.requireToken(f.identity.origin),
      pathname: '/api/agent-workspaces/company-context/encrypted/'+endpoint+suffix,
      options: {method:'GET',headers}, buildHeaders: (_token,selected) => new Headers(selected),
    });
    await read('search_tasks',{},async profile=>{
      for(const projection of ['tasks','tasks_fence']){
        const sent=await plan(profile,'?projection='+projection);
        assert.equal(sent.url.searchParams.get('projection'),projection);
        assert.match(sent.url.pathname,/^\/api\/digital-assistants\/runtime\/workspace\//u);
      }
      for(const query of ['?projection=secrets','?projection=tasks&projection=tasks_fence','?projection=tasks&q=private'])
        await assert.rejects(plan(profile,query),{code:'ASSISTANT_WORKSPACE_ORIGIN_DENIED'});
    });
    await read('search',{},profile=>assert.rejects(plan(profile,'?projection=tasks'),{code:'ASSISTANT_WORKSPACE_ORIGIN_DENIED'}));
    for(const [tool,projection] of [['list_projects','projects'],['list_my_tasks','task_inventory'],
      ['list_project_tasks','task_inventory']]){
      await read(tool,{},async profile=>{
        assert.equal((await plan(profile,'?projection='+projection)).url.searchParams.get('projection'),projection);
        await assert.rejects(plan(profile,'?projection=tasks'),{code:'ASSISTANT_WORKSPACE_ORIGIN_DENIED'});
      });
    }
    // Negotiate through the actual managed profile as well as the human
    // reader. Header selection remains bound to the admitted native tool;
    // exact GET permits only structural context mode and hash fences.
    for(const [tool,projection,type] of [
      ['list_contacts','contacts','contact'],['list_registries','registries','registry'],
      ['list_knowledge_base_pages','knowledge_pages','knowledge_page'],['list_regular_work','regular_work','regular_work'],
      ['list_workspaces','workspaces',null],['search_meetings','meetings','meeting'],
    ])await read(tool,{},async profile=>{
      const sent=await plan(profile,'',{'x-trelio-context-projection':projection});
      assert.equal(sent.headers.get('x-trelio-context-projection'),projection);
      await assert.rejects(plan(profile,'',{'x-trelio-context-projection':projection==='contacts'?'registries':'contacts'}),
        {code:'ASSISTANT_WORKSPACE_ORIGIN_DENIED'});
      if(type)await assert.rejects(plan(profile,'?context=exact-v1',{},`documents/${type}/${randomUUID()}`),
        {code:'ASSISTANT_WORKSPACE_ORIGIN_DENIED'});
    });
    await read('list_my_tasks',{},async profile=>{
      const sent=await plan(profile,'?projection=task_inventory',{'x-trelio-task-inventory-version':'2'});
      assert.equal(sent.headers.get('x-trelio-task-inventory-version'),'2');
      for(const version of ['1','3','private'])await assert.rejects(plan(profile,'?projection=task_inventory',
        {'x-trelio-task-inventory-version':version}),{code:'ASSISTANT_WORKSPACE_ORIGIN_DENIED'});
    });
    for(const [tool,type] of [['get_contact','contact'],['get_registry','registry'],['get_knowledge_base_page','knowledge_page'],
      ['get_regular_work','regular_work'],['get_meeting','meeting'],['fetch','contact']])await read(tool,{},async profile=>{
      const endpoint=`documents/${type}/${randomUUID()}`;
      await plan(profile,'?context=exact-v1',{},endpoint);
      await plan(profile,'?context=exact-v1&expectedContextRevision='+ 'a'.repeat(64),{},endpoint);
      for(const suffix of ['?context=unknown','?expectedContextRevision='+ 'a'.repeat(64),
        '?context=exact-v1&expectedContextRevision=private','?context=exact-v1&expectedRevision='+ 'b'.repeat(64),
        '?context=exact-v1&context=exact-v1'])await assert.rejects(plan(profile,suffix,{},endpoint),
          {code:'ASSISTANT_WORKSPACE_ORIGIN_DENIED'});
    });
    // A previously advertised immutable file is already an exact source, not
    // another company search. Exercise a genuinely cold managed task/owner
    // profile with the real HPKE manifest/file reader: no company mirror has
    // been prepared, and no broad manifest GET may be needed to open it.
    const selectedFile=await read('fetch',{
      id:`workspace-file:${workspaceId}:${workspaceHead}:${encodeURIComponent(filePath)}`,
    });
    assert.deepEqual(await fs.readFile(selectedFile.structuredContent.localFilePath),original);
    assert.equal(manifestReads,0,'an exact file fetch must not join or rebuild the company mirror');
    assert.equal(fileReads,2,'only the selected encrypted manifest and original are opened');
    for(const refusal of ['file_head','file_denied']){
      mode=refusal;
      await assert.rejects(read('fetch',{
        id:`workspace-file:${workspaceId}:${workspaceHead}:${encodeURIComponent(filePath)}`,
      }));
      assert.equal(fileReads,2,'revocation/head changes refuse before encrypted file bytes');
      assert.equal(manifestReads,0,'a refused exact file never falls back to company search');
    }
    mode='valid';
    // Exercise the new worker operation against the REAL managed profile,
    // HPKE envelope, common encrypted mirror and native fixed HTTP guards.
    // The outer child has isolated OS/config roots; no human credentials or
    // plaintext mirror substitute participates in this cold first sync.
    const {executeAssistantCompanyContextRequest}=await import('../host-runtime/scripts/trelio-assistant-entry.mjs');
    const binding={scopeId,scopeEpoch:1,deviceId:cryptoDeviceId,envelopeId:envelope.id};
    const operationOptions={withProfile:async(action,options)=>{
      assert.deepEqual(options.encryptedCompanyContext,descriptor);
      const current=await createAssistantWorkspaceProfile({identity:f.identity,store:f.store,host:f.host,client:f.client,
        encryptedCompanyContext:descriptor,lockDirectory:path.join(os.tmpdir(),'synthetic-company-locks'),lock:(_path,invoke)=>invoke()});
      return common.withWorkspaceExecutionProfile(current,()=>action({identity:f.identity,prepareCompanyContextRead:current.prepareCompanyContextRead}));
    }};
    // A previous bounded sync can leave fresh metadata after its child exits.
    // Seed that exact common protocol with a REAL exited PID, then continue
    // through the genuine task/owner HPKE reader below, never a human fallback.
    const {spawn}=await import('node:child_process');
    const exited=spawn(process.execPath,['-e',''],{stdio:'ignore',windowsHide:true});
    await new Promise((resolve,reject)=>{exited.once('error',reject);exited.once('close',resolve);});
    assert.throws(()=>process.kill(exited.pid,0),{code:'ESRCH'});
    await operationOptions.withProfile(async()=>{
      const {resolveMirrorPaths}=await import('../host-runtime/scripts/trelio-local-context.mjs');
      const paths=resolveMirrorPaths({origin:f.identity.origin,companyId:f.pass.companyId}),lockId=randomUUID();
      await common.ensurePrivateDirectory(paths.lock);
      await common.writePrivateJsonFile(path.join(paths.lock,`${exited.pid}-${lockId}.json`),{id:lockId,pid:exited.pid});
    },{encryptedCompanyContext:descriptor});
    const prepared=await executeAssistantCompanyContextRequest({operation:'company_context_prepare',descriptor,binding},operationOptions);
    assert.deepEqual(prepared,{schemaVersion:1,prepared:true});
    assert.doesNotMatch(JSON.stringify(prepared),new RegExp(canary),'preparation never returns company content');
    const result=await executeAssistantCompanyContextRequest({operation:'company_context_read',descriptor,binding,arguments:{queries:[canary]}},operationOptions);
    assert.match(JSON.stringify(result),new RegExp(canary));assert.ok(manifestReads>=2);
    const beforeMismatch=manifestReads;
    for(const changed of [{...binding,scopeEpoch:2},{...binding,scopeId:randomUUID()},
      {...binding,deviceId:randomUUID()},{...binding,envelopeId:randomUUID()}]){
      await assert.rejects(executeAssistantCompanyContextRequest({operation:'company_context_prepare',descriptor,binding:changed},operationOptions),
        {code:'ASSISTANT_WORKSPACE_BINDING_CHANGED'});
    }
    assert.equal(manifestReads,beforeMismatch,'wrong recipient/epoch refuses before mirror content reads');
    const source=await read('get_task',{companySlug:'encrypted',projectSlug,taskNumber:1});
    assert.match(JSON.stringify(source),new RegExp(canary));assert.match(JSON.stringify(source),/Synthetic source rules/);
    const page=await read('list_projects',{offset:1,limit:1});
    assert.equal(page.structuredContent.items.length,1);assert.equal(page.structuredContent.offset,1);
    assert.doesNotMatch(JSON.stringify(source),/proposalProvider|codexThreadTitleReminder/);
    const activity=await read('get_task_activity',{projectSlug,taskNumber:1,offset:1,limit:1});
    assert.match(JSON.stringify(activity),/Synthetic exact source rules/);assert.equal(activity.structuredContent.pagination.nextOffset,2);
    assert.equal(activityReads,1);
    const file=await read('get_agent_workspace_file',{workspaceId,workspaceHead,filePath,delivery:'local-file'});
    assert.deepEqual(await fs.readFile(file.structuredContent.localFilePath),original);assert.equal(fileReads,4);
    assert.match(JSON.stringify(file),/Synthetic source rules/,'the source file carries its own read authority, never a new pass');
    assert.doesNotMatch(JSON.stringify(requests),new RegExp(canary));
    assert.doesNotMatch(JSON.stringify(requests),/SOURCE_PRIVATE_FILENAME_CANARY|ORIGINAL_PRIVATE_BYTES_CANARY/);
    assert.deepEqual(await f.host.readActivePass(),active,'source discovery never rebinds the original read origin');
    // Validate the production decoder/profile, not a parallel fixture parser.
    // Refusals reveal only their fixed stage; the native snapshot, current
    // recipient and complete-reference guards remain identical. Each case
    // has an isolated in-memory profile, so another failure cannot mask it.
    const checkSnapshots=async(action)=>{
      const current=await createAssistantWorkspaceProfile({identity:f.identity,store:f.store,host:f.host,client:f.client,
        encryptedCompanyContext:descriptor,lockDirectory:path.join(os.tmpdir(),'synthetic-company-locks'),lock:(_path,invoke)=>invoke()});
      return common.withWorkspaceExecutionProfile(current,async()=>{
        await current.prepareCompanyContextRead();
        const decode=value=>current.readWorkspaceJsonResponse(new Response(typeof value==='string'?value:JSON.stringify(value)));
        await action(decode);
      });
    };
    const snapshot=(context,payloads=[payload])=>({schemaVersion:1,context,encryptedPayloads:payloads});
    for(const [invalid,code] of [
      ['{','ASSISTANT_ENCRYPTED_SNAPSHOT_JSON_INVALID'],
      [{schemaVersion:2,context:{},encryptedPayloads:[]},'ASSISTANT_ENCRYPTED_SNAPSHOT_FORMAT_INVALID'],
      [snapshot({},[payload,payload]),'ASSISTANT_ENCRYPTED_SNAPSHOT_PAYLOAD_INVALID'],
      [snapshot({},[{...payload,scopeEpoch:2}]),'ASSISTANT_ENCRYPTED_SNAPSHOT_PAYLOAD_INVALID'],
      [snapshot({},[{...payload,aad:{...payload.aad,companyId:randomUUID()}}]),'ASSISTANT_ENCRYPTED_SNAPSHOT_PAYLOAD_INVALID'],
      [snapshot({title:marker('title')},[]),'ASSISTANT_ENCRYPTED_SNAPSHOT_REFERENCES_MISSING'],
    ])await checkSnapshots(decode=>assert.rejects(decode(invalid),{code}));
    let foreignSnapshot;
    await checkSnapshots(async decode=>{foreignSnapshot=await decode(snapshot({title:marker('title')}));});
    await checkSnapshots(async decode=>{
      const opened=await decode(snapshot({title:marker('title')},manifestPayloads));
      const second=await decode(snapshot({rules:buildCompanyEncryptedTextMarker(extraEntity,'rules')},[extraPayload]));
      const encryption=await common.ensureCompanyEncryptionContext({origin:f.identity.origin,
        token:await common.requireToken(f.identity.origin),company,collectEncryptionKey:async()=>assert.fail('no human key')});
      const hydrate=value=>common.hydrateAgentCompanyEncryptedJson({value,origin:f.identity.origin,companyEncryption:encryption});
      const projected=common.inheritAgentCompanyEncryptedSnapshot(opened,{title:opened.title});
      assert.deepEqual(await hydrate([projected,second]),[{title:canary},{rules:'Synthetic exact source rules'}]);
      // Arbitrary copies/IDs and other profiles cannot borrow selected data.
      await assert.rejects(hydrate(structuredClone(opened)),{code:'ASSISTANT_WORKSPACE_PROFILE_DENIED'});
      await assert.rejects(hydrate([projected,structuredClone(second)]),{code:'ASSISTANT_WORKSPACE_PROFILE_DENIED'});
      assert.throws(()=>common.inheritAgentCompanyEncryptedSnapshot(structuredClone(opened),{}),{code:'ASSISTANT_WORKSPACE_PROFILE_DENIED'});
      await assert.rejects(hydrate(foreignSnapshot),{code:'ASSISTANT_WORKSPACE_PROFILE_DENIED'});
      const unselected=common.inheritAgentCompanyEncryptedSnapshot(second,{title:opened.title});
      await assert.rejects(hydrate(unselected),{code:'ASSISTANT_WORKSPACE_PROFILE_DENIED'});
      assert.deepEqual(Object.keys(projected),['title'],'snapshot provenance never enters JSON/DTOs');
      // Only a hydration batch combining conflicting native snapshots fails;
      // independent snapshots retain their exact version, not a stale union.
      const changed=await decode(snapshot({title:marker('title')},[{...payload,entityRevision:2,aad:{...payload.aad,entityRevision:2}}]));
      await assert.rejects(hydrate([opened,changed]),{code:'ASSISTANT_WORKSPACE_BINDING_CHANGED'});
      await assert.rejects(decode(snapshot({},[...manifestPayloads,extraPayload])),{code:'ASSISTANT_ENCRYPTED_SNAPSHOT_FORMAT_INVALID'});
    });
    for(const failure of ['aad','missing','recipient']){mode=failure;await assert.rejects(run());}
    mode='valid';await assert.rejects(common.withWorkspaceExecutionProfile(profile,()=>materializeAssistantEncryptedCompanyContext({origin:f.identity.origin,
      descriptor,name:'search',arguments:{queries:[canary],companySlugs:['foreign']},assertCurrent:profile.prepareCompanyContextRead})),{code:'ASSISTANT_WORKSPACE_BINDING_CHANGED'});
    mode='closed';await assert.rejects(run(),{code:'ASSISTANT_PASS_REVIEW_REQUIRED'});
    console.log('ASSISTANT_COMPANY_CONTEXT_SEARCH_VERIFIED');
  }finally{globalThis.fetch=previous;await fs.rm(cryptoRoot,{recursive:true,force:true});}
});

test('encrypted task reads compose the SAME managed keys, HPKE, native exact projection and selected ciphertext without a mirror',async()=>{
  const common=await import('../host-runtime/scripts/trelio-workspace.mjs');
  for(const nativeTool of ['get_task','get_task_sections','get_task_create_meta','search_agent_guidance','get_agent_procedure']){
    const f=await workspaceProfileFixture({encryptedTool:nativeTool});
    const descriptor=f.profile.encryptedTaskRead,scopeId=randomUUID(),cryptoDeviceId=randomUUID();
    const managed=await f.profile.resolveCompanyEncryptionDevice({origin:f.identity.origin,companyId:f.pass.companyId});
    const pair=await webcrypto.subtle.generateKey({name:'ECDH',namedCurve:'P-256'},true,['deriveBits']);
    const publicJwk=await webcrypto.subtle.exportKey('jwk',pair.publicKey),privateJwk=await webcrypto.subtle.exportKey('jwk',pair.privateKey);
    const aad={suite:'trelio-e2ee-v1',companyId:f.pass.companyId,scopeId,scopeEpoch:1,recipientType:'agent_device',recipientId:cryptoDeviceId};
    const sealed=await hpkeSeal({recipientPublicEncryptionJwk:managed.publicEncryptionJwk,
      plaintext:Buffer.from(JSON.stringify({suite:'trelio-e2ee-v1',version:1,scopePrivateEncryptionJwk:privateJwk})),aad});
    const envelope={id:randomUUID(),...aad,hpkeEnc:sealed.enc,ciphertext:sealed.ciphertext,aad};
    const taskEntity=randomUUID(),projectId=descriptor.arguments.projectSlug.slice(2);
    const rows=await Promise.all([taskEntity,projectId].map(async entityId=>{
      const header={companyId:f.pass.companyId,scopeId,scopeEpoch:1,entityType:'task',entityId,entityRevision:1,schemaVersion:1,purpose:'content'};
      return {...header,...await encryptCompanyPayload({scopePublicEncryptionJwk:publicJwk,aad:header,
        payload:{values:{title:'SYNTHETIC_TITLE',rules:'SYNTHETIC_RULE',comment:'SYNTHETIC_COMMENT',slug:'synthetic-project'}}})};
    }));
    const marker=field=>buildCompanyEncryptedTextMarker(taskEntity,field);
    const company={id:f.pass.companyId,slug:'encrypted',name:'Synthetic'};
    const project={id:projectId,slug:descriptor.arguments.projectSlug,name:'Synthetic project'};
    let raw=nativeTool==='get_task_sections'?{taskRevision:{id:f.pass.taskId,updatedAt:null},sections:{comments:{comments:[{bodyText:marker('comment')}]}}}
      : {schemaVersion:1,company,viewer:{memberId:randomUUID(),companyRole:'user'},viewerGroupIds:[],projects:[project],
        tasks:[{id:f.pass.taskId,projectId,projectSlug:project.slug,number:30,revisionToken:'synthetic:1',
          payload:{company,project,task:{id:f.pass.taskId,title:marker('title'),status:{code:'active',name:'Active'},participants:[],controls:[]}}}],
        instructions:{company:{compiledMarkdown:marker('rules')},projects:[],userProfile:null},workspaces:[],workspaceEntries:[],contextDocuments:[]};
    if(nativeTool==='get_task_create_meta')raw={...raw,tasks:[],taskCreateMeta:{companySlug:company.slug,project:{...project,name:marker('title')},
      viewer:raw.viewer,defaults:{statusCode:'active',urgency:0},statuses:[],availableMembers:[],availableMemberGroups:[]}};
    if(['search_agent_guidance','get_agent_procedure'].includes(nativeTool))raw={...raw,tasks:[],
      agentSkills:{company:[{id:'synthetic-skill',catalogSlug:'synthetic',title:marker('title'),description:'',enabled:true,searchTerms:[]}],projects:[]},
      agentProcedures:nativeTool==='get_agent_procedure'?[{kind:'procedure',project:null,
        procedure:{id:descriptor.arguments.procedureId,state:'published',publishedRevisionNumber:1},
        revision:{title:marker('title'),description:'',instructionsMarkdown:marker('rules'),searchTerms:[]}}]:[]};
    const previous=globalThis.fetch;let mode='valid',contentReads=0;const paths=[];
    globalThis.fetch=async(url,options)=>{
      url=new URL(url);paths.push(url.pathname);
      assert.equal(options.headers.get('authorization'),`Bearer ${f.credential}`);
      assert.equal(options.headers.get('cookie'),null);assert.equal(options.redirect,'error');
      const json=value=>new Response(JSON.stringify(value),{headers:{'content-type':'application/json'}});
      if(url.pathname==='/api/digital-assistants/runtime/encryption/runtime'){
        assert.equal(url.origin,f.identity.origin);assert.equal(options.method??'GET','GET');
        assert.equal(options.headers.get('x-trelio-assistant-encryption-protocol'),'1');
        const found=url.searchParams.has('fingerprint');
        const selected=structuredClone(envelope);if(mode==='recipient')selected.recipientId=randomUUID();
        return json({state:'encrypted',suite:'trelio-e2ee-v1',company,viewer:{userId:f.identity.assistantId},
          accessState:found?'ready':'device_required',device:found?{id:cryptoDeviceId,fingerprint:managed.fingerprint}:null,
          scope:found?{id:scopeId,epoch:1,publicEncryptionJwk:publicJwk}:null,envelope:found?selected:null});
      }
      assert.equal(url.origin,'https://e2ee.trelio.ru');assert.equal(options.method,'POST');contentReads++;
      assert.equal(url.pathname,descriptor.paths[0].replace('/api/agent-workspaces','/api/digital-assistants/runtime/workspace'));
      assert.equal(JSON.parse(options.body).recipientDeviceId,cryptoDeviceId);
      if(descriptor.contextRead){
        const body=JSON.parse(options.body);assert.equal(body.contextRead,descriptor.contextRead);
        assert.equal(body.query,undefined);assert.equal(body.hints,undefined);
        if(nativeTool==='get_agent_procedure')assert.equal(body.procedureId,descriptor.arguments.procedureId);
      }
      const selected=structuredClone(rows);
      if(mode==='aad')selected[0].aad.companyId=randomUUID();
      if(mode==='ciphertext')selected[0].ciphertext='AAAA';
      if(mode==='missing')selected.splice(0,1);
      if(mode==='late-close')f.close();
      return json({schemaVersion:1,context:raw,encryptedPayloads:selected});
    };
    const run=()=>withWorkspaceExecutionProfile(f.profile,()=>materializeAssistantEncryptedTask({origin:f.identity.origin,descriptor,
      assertCurrent:f.profile.assertEncryptedTaskReadCurrent}));
    try{
      const result=await run();assert.notEqual(result.isError,true);
      const rendered=JSON.stringify(result);
      assert.match(rendered,nativeTool==='get_task_sections'?/SYNTHETIC_COMMENT/:/SYNTHETIC_TITLE/);
      if(['get_task','get_task_create_meta','get_agent_procedure'].includes(nativeTool))assert.match(rendered,/SYNTHETIC_RULE/);
      assert.doesNotMatch(rendered,/~e1:|wrappedPrivateBundle|scopePrivateEncryptionJwk|hpkeEnc|ciphertextSha256/);
      assert.equal(paths.some(path=>path.includes('manifest')||path.includes('payloads/resolve')),false);
      for(const failure of ['aad','ciphertext','missing','recipient']){
        mode=failure;const before=contentReads;await assert.rejects(run());
        if(mode==='recipient')assert.equal(contentReads,before,'wrong envelope refuses before content I/O');
      }
      mode='late-close';await assert.rejects(run(),{code:'ASSISTANT_PASS_REVIEW_REQUIRED'});
    }finally{globalThis.fetch=previous;}
    await assert.rejects(validateAssistantEncryptedTaskRead({identity:f.identity,pass:f.pass,
      descriptor:{...f.descriptor,passId:randomUUID()}}),{code:'ASSISTANT_MCP_INVALID_RESPONSE'});
    await assert.rejects(validateAssistantEncryptedTaskRead({identity:f.identity,
      descriptor:{...f.descriptor,requestOrigin:'https://arbitrary.test'}}),{code:'ASSISTANT_WORKSPACE_ORIGIN_DENIED'});
  }
});

for(const fixture of ['task','named','retained-task','portable-task','local-draft','local-base','scheduled-sibling'])test(`encrypted Workspace inspect open finish composes real Git, managed HPKE, native ciphertext and the SAME readonly cache (${fixture})`,{timeout:150000},async t=>{
  const named=fixture==='named',retainedTask=fixture==='retained-task',portableTask=fixture==='portable-task';
  const localBase=fixture==='local-base',localTask=fixture==='local-draft'||localBase;
  let loseFinalHandoffResponse=false;
  // An actual isolated child is necessary: the common module captures its
  // private config root at import time. Never write synthetic authority/cache
  // into the developer's real HOME or share a human remembered-key profile.
  if(process.env.TRELIO_ASSISTANT_INSPECTION_FIXTURE!=='1'){
    // Short synthetic HOME avoids adding an artificial Windows MAX_PATH limit
    // to the fixed common cache layout. Production path guards stay unchanged.
    // Actions supplies a short runner-owned temp root. A synthetic HOME nested
    // under the real user-profile TEMP otherwise adds dozens of characters to
    // every accepted Git object path, unlike the ordinary production layout.
    const temporaryBase=process.platform==='win32'&&path.isAbsolute(process.env.RUNNER_TEMP??'')
      ?await fs.realpath(process.env.RUNNER_TEMP):os.tmpdir();
    const root=await fs.realpath(await fs.mkdtemp(path.join(temporaryBase,'ai-')));
    const {execFile}=await import('node:child_process'),{promisify}=await import('node:util'),{fileURLToPath}=await import('node:url');
    // NODE_TEST_CONTEXT belongs to the outer runner. Inheriting it makes a
    // nested --test process suppress its runner, so exit 0 alone is no proof
    // that the isolated composition executed. Require an end-of-flow sentinel.
    const gitTrace=path.join(root,'synthetic-git-trace.jsonl');
    const childEnv={...process.env,HOME:root,USERPROFILE:root,LOCALAPPDATA:path.join(root,'l'),GIT_TRACE2_EVENT:gitTrace,
      TRELIO_WORKSPACE_DISABLE_KEYCHAIN:'1',TRELIO_ASSISTANT_INSPECTION_FIXTURE:'1'};
    delete childEnv.NODE_TEST_CONTEXT;
    // This child composes FOUR sequential workflows: accepted inspect and
    // refusal checks; writable open/portable recovery; handoff/finish; fresh
    // accepted material read-back. A single 30s aggregate ceiling silently
    // charged every native Git launch/setup to the first workflow's budget.
    // Give the complete synthetic child four bounded 30s phase allowances,
    // plus 30s for this outer fixture's setup/cleanup. No production request,
    // native command, proof/session lease or operation deadline is changed.
    try{const result=await promisify(execFile)(process.execPath,['--test','--test-name-pattern',`encrypted Workspace inspect open finish.*\\(${fixture}\\)$`,fileURLToPath(import.meta.url)],{
      env:childEnv,timeout:4*30000,maxBuffer:1024*1024});
      assert.match(result.stdout,/ASSISTANT_ENCRYPTED_INSPECTION_VERIFIED/u);
    }catch(error){
      // Keep synthetic-child failure evidence bounded to its error/stack, not
      // arbitrary assertion objects, headers or the managed private fixture.
      const lines=String(error.stdout??'').split('\n').filter(line=>/^\s*(?:error: [^|]|code: |at |stack:|TestContext\.|async )/u.test(line));
      // Only synthetic local Git runs enter this disposable trace. Preserve the
      // guard failure and expose closed categories, never paths/argv/raw stderr.
      const categories=new Set();let gitStarts=0;
      try{if((await fs.stat(gitTrace)).size<=1024*1024){
        for(const line of (await fs.readFile(gitTrace,'utf8')).split('\n')){
          let event;try{event=JSON.parse(line);}catch{continue;}
          if(event.event==='start')gitStarts++;
          if(event.event!=='error'||typeof event.msg!=='string')continue;
          const message=event.msg;
          categories.add(/crlf|line endings|LF will/iu.test(message)?'line_endings'
            :/too long|longpath/iu.test(message)?'long_path'
            :/dubious|ownership/iu.test(message)?'ownership'
            :/attributes/iu.test(message)?'attributes'
            :/permission|denied|could not open|cannot open|unable to access/iu.test(message)?'inaccessible_path':'other');
        }
      }}catch{}
      // Retain only this actual child boundary and allowlisted synthetic
      // progress. Duration alone never identifies the native failure inside.
      const stages=[...String(error.stdout??'').matchAll(/ASSISTANT_ENCRYPTED_INSPECTION_STAGE:(setup|inspect|open|recover|handoff|finish|material|done)\b/gu)];
      const boundary={stage:stages.at(-1)?.[1]??'not_observed',killed:error.killed===true,
        signal:['SIGTERM','SIGKILL'].includes(error.signal)?error.signal:null,
        exitCode:Number.isSafeInteger(error.code)?error.code:null,gitStarts,
        // A native Node abort never reaches the inner JavaScript catch. Keep
        // only the known assertion bucket, not native stacks or private output.
        nativeFailure:String(error.stderr??'').includes('Assertion failed: (env_->execution_async_id()) == (0)')
          ?'node_async_scope_assertion':null};
      throw new Error((lines.slice(0,12).join('\n')||'Encrypted Workspace child failed')
        +'\nSynthetic child boundary: '+JSON.stringify(boundary)
        +'\nSynthetic Git diagnostic categories: '+([...categories].sort().join(',')||'none'));

    }finally{
      const writable=async directory=>{await fs.chmod(directory,0o700);for(const entry of await fs.readdir(directory,{withFileTypes:true})){
        const item=path.join(directory,entry.name);if(entry.isDirectory())await writable(item);else if(!entry.isSymbolicLink())await fs.chmod(item,0o600);}};
      await writable(root);await fs.rm(root,{recursive:true,force:true});
    }
    return;
  }
  const stage=name=>console.log('ASSISTANT_ENCRYPTED_INSPECTION_STAGE:'+name);
  stage('setup');
  const common=await import('../host-runtime/scripts/trelio-workspace.mjs');
  const {executeAssistantWorkspacePlan}=await import('../host-runtime/scripts/trelio-assistant-entry.mjs');
  const f=await workspaceProfileFixture({encryptedInspection:true}),descriptor=f.inspectionDescriptor;
  const scopeId=randomUUID(),cryptoDeviceId=randomUUID(),revisionId=randomUUID(),entityId=randomUUID();
  const managed=await f.profile.resolveCompanyEncryptionDevice({origin:f.identity.origin,companyId:f.pass.companyId});
  const pair=await webcrypto.subtle.generateKey({name:'ECDH',namedCurve:'P-256'},true,['deriveBits']);
  const publicJwk=await webcrypto.subtle.exportKey('jwk',pair.publicKey),privateJwk=await webcrypto.subtle.exportKey('jwk',pair.privateKey);
  const aad={suite:'trelio-e2ee-v1',companyId:f.pass.companyId,scopeId,scopeEpoch:1,recipientType:'agent_device',recipientId:cryptoDeviceId};
  const sealed=await hpkeSeal({recipientPublicEncryptionJwk:managed.publicEncryptionJwk,
    plaintext:Buffer.from(JSON.stringify({suite:'trelio-e2ee-v1',version:1,scopePrivateEncryptionJwk:privateJwk})),aad});
  const envelope={id:randomUUID(),...aad,hpkeEnc:sealed.enc,ciphertext:sealed.ciphertext,aad};
  const root=path.join(os.homedir(),'git-fixture');await fs.mkdir(root);
  const git=args=>common.runGit(args,{cwd:root});
  await git(['init','--initial-branch=main']);await git(['config','user.name','Synthetic']);await git(['config','user.email','test@trelio.invalid']);
  await fs.writeFile(path.join(root,'result.md'),'SELECTED_ACCEPTED_FILE');
  await fs.writeFile(path.join(root,'WORKSPACE_CONTEXT.md'),'# Synthetic Workspace context\n');
  await git(['add','--all']);
  await git(['-c','commit.gpgsign=false','commit','-m','Synthetic accepted tree']);
  const head=(await git(['rev-parse','HEAD'])).stdout.trim(),bundle=path.join(os.homedir(),'accepted.bundle'),cipher=path.join(os.homedir(),'accepted.trelioe1');
  await git(['bundle','create',bundle,'refs/heads/main']);
  await encryptFileToCompanyContainer({sourcePath:bundle,destinationPath:cipher,scopePublicEncryptionJwk:publicJwk,
    originalName:'workspace.bundle',mimeType:'application/vnd.git.bundle',aad:{companyId:f.pass.companyId,scopeId,scopeEpoch:1,
      entityType:'agent_workspace_revision',entityId:descriptor.workspaceId,entityRevision:1,schemaVersion:1}});
  const bytes=await fs.readFile(cipher),digest=value=>createHash('sha256').update(value).digest('hex');
  const header={companyId:f.pass.companyId,scopeId,scopeEpoch:1,entityType:'task',entityId,entityRevision:1,schemaVersion:1,purpose:'content'};
  const payload={...header,...await encryptCompanyPayload({scopePublicEncryptionJwk:publicJwk,aad:header,
    payload:{values:{rules:'SELECTED_ASSISTANT_RULES',profile:'SELECTED_ASSISTANT_PROFILE'}}})};
  const rulesMarkdown='Synthetic global platform rules\n',rulesSha=digest(rulesMarkdown),rulesId=randomUUID();
  const company={id:f.pass.companyId,slug:'encrypted',name:'Synthetic'};
  const snapshot={schemaVersion:1,workspace:{id:descriptor.workspaceId,scopeType:named?'project':'task',scopeKey:named?`workspace:${descriptor.workspaceId}`:`task:${f.pass.taskId}`,acceptedHead:head},company,
    encryption:{state:'encrypted'},agentInstructionsSnapshot:{schemaVersion:2,platform:{revisionId:rulesId,version:1,sha256:rulesSha,rulesMarkdown},
      company:null,project:null,compiledMarkdown:buildCompanyEncryptedTextMarker(entityId,'rules')},
    userProfileSnapshot:{schemaVersion:1,profile:{revisionId:randomUUID(),version:1},compiledMarkdown:buildCompanyEncryptedTextMarker(entityId,'profile')}};
  const savedFetch=globalThis.fetch;let downloads=0,mode='valid',selectedHead=head,selectedCipher=bytes,selectedRevision=revisionId,
    selectedDigest=digest(bytes),selectedFormat=null;const requests=[];
  globalThis.fetch=async(url,options)=>{
    url=new URL(url);requests.push(url.pathname);assert.equal(options.headers.get('authorization'),`Bearer ${f.credential}`);
    assert.equal(options.headers.get('cookie'),null);assert.equal(options.redirect,'error');
    const json=value=>new Response(JSON.stringify(value),{headers:{'content-type':'application/json'}});
    if(url.pathname.endsWith('/bridge-compatibility'))return json({supported:true,minimumVersion:'0.0.0',agentRules:{
      status:options.headers.get('x-trelio-agent-rules-sha256')===rulesSha?'current':'update_required',revisionId:rulesId,version:1,sha256:rulesSha,rulesMarkdown}});
    if(url.pathname.endsWith('/bridge-routing'))return json({schemaVersion:1,company,encryptionState:'encrypted',encryptedDataPlaneOrigin:descriptor.requestOrigin});
    if(url.pathname==='/api/digital-assistants/runtime/encryption/runtime'){
      assert.equal(url.origin,f.identity.origin,'managed key control plane is canonical, never a content fallback');
      const found=url.searchParams.has('fingerprint');
      return json({state:'encrypted',suite:'trelio-e2ee-v1',company,viewer:{userId:f.identity.assistantId},
        accessState:found?'ready':'device_required',device:found?{id:cryptoDeviceId,fingerprint:managed.fingerprint}:null,
        scope:found?{id:scopeId,epoch:1,publicEncryptionJwk:publicJwk}:null,envelope:found?envelope:null});
    }
    assert.equal(url.origin,descriptor.requestOrigin);assert.equal(options.headers.get('x-trelio-assistant-encryption-device'),cryptoDeviceId);
    if(url.pathname.endsWith('/read-snapshot')){
      if(mode==='invalid-utf8')return new Response(Buffer.from([0xff]));
      if(mode==='oversized')return new Response('{}',{headers:{'content-length':String(32*1024*1024+1)}});
      const body=structuredClone(snapshot);if(mode==='foreign')body.workspace.scopeKey=`task:${randomUUID()}`;
      return json({schemaVersion:1,context:body,encryptedPayloads:mode==='missing'?[]:[payload]});
    }
    assert.equal(url.pathname,`/api/digital-assistants/runtime/workspace/workspaces/${descriptor.workspaceId}/encrypted-bundle`);
    assert.equal(url.searchParams.get('head'),selectedHead);downloads++;
    if(mode==='late-close')f.close();
    return new Response(selectedCipher,{headers:{'x-trelio-e2ee':'v1','x-trelio-workspace-id':descriptor.workspaceId,'x-trelio-accepted-head':selectedHead,
      'x-trelio-encrypted-revision-id':selectedRevision,'x-trelio-scope-id':scopeId,'x-trelio-scope-epoch':'1','x-trelio-ciphertext-sha256':selectedDigest,
      ...(selectedFormat?{'x-trelio-encrypted-bundle-format':selectedFormat}:{})}});
  };
  const plan={prepared:true,scope:{assistantUserId:f.identity.assistantId,deviceId:f.identity.deviceId,companyId:f.pass.companyId,taskId:f.pass.taskId,passId:f.pass.passId},
    encryptedInspection:descriptor,localAction:{schemaVersion:1,operation:'inspect',parameters:{workspaceId:descriptor.workspaceId}}};
  const run=()=>common.withWorkspaceExecutionProfile(f.profile,()=>executeAssistantWorkspacePlan(plan,{withProfile:action=>action(f)}));
  try{
    stage('inspect');
    const result=await run(),directory=result.stdout.trim(),context=path.join(path.dirname(directory),'context');
    assert.equal(await fs.readFile(path.join(directory,'result.md'),'utf8'),'SELECTED_ACCEPTED_FILE');
    assert.equal(await fs.readFile(path.join(context,'agent-instructions.md'),'utf8'),'SELECTED_ASSISTANT_RULES');
    assert.match(await fs.readFile(path.join(context,'user-profile.md'),'utf8'),/SELECTED_ASSISTANT_PROFILE/);
    assert.equal(JSON.parse(await fs.readFile(path.join(context,'index.json'),'utf8')).mode,'read_only_accepted_workspace');
    assert.ok(directory.includes(path.join('digital-assistants','tasks')));assert.equal(downloads,1);
    if(process.platform!=='win32')assert.equal((await fs.stat(directory)).mode&0o222,0);
    await run();assert.equal(downloads,1,'fresh native authority can reuse only the same verified local bytes');
    for(const failure of ['foreign','missing','invalid-utf8','oversized']){mode=failure;await assert.rejects(run());assert.equal(downloads,1);}
    assert.ok(!requests.some(value=>value.includes('payloads/resolve')||value.includes('/runs/')));
    // Compose the writable half with the SAME managed device, native-selected
    // authority payloads and real Git/container materializer. A second profile
    // grants no inspection/history shortcuts and never borrows human auth.
    mode='valid';
    // This is the SECOND encrypted save: seed the accepted base's real v2
    // manifest, not a projection:null fixture that never exercises dedup reads.
    const baseProjectionId=randomUUID(),baseManifestId=randomUUID();
    const baseFiles=await Promise.all(['result.md','WORKSPACE_CONTEXT.md'].map(async filePath=>{
      const body=await fs.readFile(path.join(root,filePath));
      return {id:randomUUID(),path:filePath,name:filePath,contentType:'text/plain; charset=utf-8',sizeBytes:body.length,plaintextSha256:digest(body)};
    }));
    const baseManifest={schemaVersion:1,kind:'agent-workspace-browser-manifest',projectionId:baseProjectionId,
      workspaceId:descriptor.workspaceId,workspaceHead:head,files:baseFiles};
    const manifestPlain=path.join(os.homedir(),'base-manifest.json'),manifestCipher=path.join(os.homedir(),'base-manifest.trelioe1');
    await fs.writeFile(manifestPlain,canonicalJson(baseManifest));
    await encryptFileToCompanyContainer({sourcePath:manifestPlain,destinationPath:manifestCipher,scopePublicEncryptionJwk:publicJwk,
      originalName:'workspace-files.json',mimeType:'application/json',aad:{companyId:company.id,scopeId,scopeEpoch:1,
        entityType:'agent_workspace_browser_manifest',entityId:baseManifestId,entityRevision:1,schemaVersion:1}});
    const baseManifestBytes=await fs.readFile(manifestCipher);
    const baseProjection={id:baseProjectionId,formatVersion:2,workspaceHead:head,manifestFileId:baseManifestId,fileCount:baseFiles.length,
      files:[{id:baseManifestId,kind:'manifest',sizeBytes:baseManifestBytes.length,ciphertextSha256:digest(baseManifestBytes)},
        ...baseFiles.map(file=>({id:file.id,kind:'content',sizeBytes:file.sizeBytes+1024,ciphertextSha256:'b'.repeat(64)}))]};
    let baseManifestReads=0,reusedFileCount=0;
    const runId=randomUUID(),runIdentity={workspaceId:descriptor.workspaceId,runId};
    // A real linked encrypted context must use the SAME whole-open lifetime as
    // the writable base. Native HTTP/body still has its own minute, but an
    // ambient transport budget must not remain around the local Git chain.
    // The prior fixture had no related context and missed this production path.
    const relatedId=randomUUID(),relatedRevision=randomUUID();
    const relatedCipher=path.join(os.homedir(),'related.trelioe1');
    await encryptFileToCompanyContainer({sourcePath:bundle,destinationPath:relatedCipher,scopePublicEncryptionJwk:publicJwk,
      originalName:'workspace.bundle',mimeType:'application/vnd.git.bundle',aad:{companyId:company.id,scopeId,scopeEpoch:1,
        entityType:'agent_workspace_revision',entityId:relatedId,entityRevision:1,schemaVersion:1}});
    await fs.writeFile(path.join(root,'related.md'),'RELATED_DELTA');await git(['add','related.md']);
    await git(['commit','-m','Synthetic related delta']);
    const relatedHead=(await git(['rev-parse','HEAD'])).stdout.trim(),relatedDeltaId=randomUUID();
    const relatedDeltaBundle=path.join(os.homedir(),'related-delta.bundle'),relatedDeltaCipher=path.join(os.homedir(),'related-delta.trelioe1');
    await git(['bundle','create',relatedDeltaBundle,'refs/heads/main','^'+head]);
    await encryptFileToCompanyContainer({sourcePath:relatedDeltaBundle,destinationPath:relatedDeltaCipher,scopePublicEncryptionJwk:publicJwk,
      originalName:'workspace.bundle',mimeType:'application/vnd.git.bundle',aad:{companyId:company.id,scopeId,scopeEpoch:1,
        entityType:'agent_workspace_revision',entityId:relatedId,entityRevision:2,schemaVersion:1}});
    await git(['reset','--hard',head]);
    const relatedBytes=await fs.readFile(relatedCipher),relatedDeltaBytes=await fs.readFile(relatedDeltaCipher);
    const relatedHeader=Buffer.from(canonicalJson({schemaVersion:1,
      companyId:company.id,workspaceId:relatedId,revisions:[{id:relatedRevision,workspaceHead:head,baseHead:null,
        bundleFormat:'full',parentRevisionId:null,scopeId,scopeEpoch:1,ciphertextSha256:digest(relatedBytes),ciphertextSizeBytes:relatedBytes.length},
      {id:relatedDeltaId,workspaceHead:relatedHead,baseHead:head,bundleFormat:'delta',parentRevisionId:relatedRevision,
        scopeId,scopeEpoch:1,ciphertextSha256:digest(relatedDeltaBytes),ciphertextSizeBytes:relatedDeltaBytes.length}]}));
    const relatedSize=Buffer.alloc(4);relatedSize.writeUInt32BE(relatedHeader.length);
    const relatedChain=Buffer.concat([Buffer.from('TRELIOH1'),relatedSize,relatedHeader,relatedBytes,relatedDeltaBytes]);
    const {trelioCallSignal}=await import('../host-runtime/scripts/trelio-hook-private-session.mjs');
    let relatedReads=0,relatedOrdinaryBudgets=0;
    let nativeRun={id:runId,workspaceId:descriptor.workspaceId,status:'running',baseHead:head,draftHead:null,candidateHead:null,
      leaseId:randomUUID(),fencingToken:1,leaseExpiresAt:new Date(Date.now()+300_000).toISOString(),
      agentInstructionsSnapshotJson:snapshot.agentInstructionsSnapshot,userProfileSnapshotJson:snapshot.userProfileSnapshot,
      contextHeadsJson:{related:[{workspaceId:relatedId,head:relatedHead,scopeType:'project'}]},relatedWorkspaceSnapshotsJson:[],createdAt:new Date().toISOString(),updatedAt:new Date().toISOString()};
    const writerProfile=await createAssistantWorkspaceProfile({identity:f.identity,host:f.host,client:f.client,store:f.store,
      workspaceRun:runIdentity,lockDirectory:path.join(os.tmpdir(),'synthetic-writer-locks'),lock:(_file,action)=>action()});
    const readFetch=globalThis.fetch,uploads=new Map(),storedPayloads=[payload];
    let latestCheckpoint=null,acceptedPublications=0,acceptedRevisionBytes=null,draftTransport=null,handoffTargetMode='valid';
    let publishedFinalDraft=null,promotedFinalDrafts=0,stagedProjectionId=null;
    let nativeHandoffs=0;
    let claims=0,workspaceBundleReads=0;
    globalThis.fetch=async(url,options)=>{
      const parsed=new URL(url),base='/api/digital-assistants/runtime/workspace';
      if(parsed.pathname===`${base}/files/${baseManifestId}/encrypted-content`){
        assert.equal(parsed.origin,descriptor.requestOrigin);assert.equal(parsed.search,'');
        assert.equal(options.headers.get('x-trelio-assistant-workspace-run'),runId);
        assert.equal(options.headers.get('x-trelio-assistant-encryption-device'),cryptoDeviceId);
        baseManifestReads++;return new Response(baseManifestBytes);
      }
      const json=value=>new Response(JSON.stringify(value),{headers:{'content-type':'application/json'}});
      const scoped=context=>json({schemaVersion:1,context,encryptedPayloads:storedPayloads});
      if(parsed.pathname===`${base}/workspaces/${descriptor.workspaceId}`)
        return scoped({workspace:handoffTargetMode==='foreign-workspace'?{...snapshot.workspace,id:randomUUID()}
          :handoffTargetMode==='wrong-scope'?{...snapshot.workspace,scopeKey:`task:${randomUUID()}`}:snapshot.workspace,
          company:handoffTargetMode==='foreign-company'?{...company,id:randomUUID()}:company,
          runs:[nativeRun],permissions:{canRead:true,canEdit:true,canApprove:true}});
      if(parsed.pathname===`${base}/workspaces/${descriptor.workspaceId}/runs/${runId}`)return scoped({run:nativeRun,latestCheckpoint});
      if(parsed.pathname===`${base}/runs/${runId}/claim`){
        claims++;
        const input=JSON.parse(options.body);assert.equal(input.expectedFencingToken,nativeRun.fencingToken);
        nativeRun={...nativeRun,status:'running',fencingToken:nativeRun.fencingToken+1,leaseId:randomUUID(),
          leaseExpiresAt:new Date(Date.now()+300_000).toISOString()};return scoped(nativeRun);
      }
      if(parsed.pathname===`${base}/encryption/payloads`){
        const body=JSON.parse(options.body);assert.equal(body.writerDeviceId,cryptoDeviceId);
        assert.equal(JSON.stringify(body).includes('SYNTHETIC_FINISH_PRIVATE_SUMMARY'),false);
        storedPayloads.push(...body.payloads);return json({stored:body.payloads.length});
      }
      if(parsed.pathname===`${base}/runs/${runId}/heartbeat`)return json(nativeRun);
      if(parsed.pathname===`${base}/runs/${runId}/codex-conversation`)return json(null);
      if(parsed.pathname===`${base}/runs/${runId}/checkpoints`){
        nativeHandoffs++;
        const input=JSON.parse(options.body);assert.equal(input.fencingToken,nativeRun.fencingToken);
        // Match the real native service: named project/company Runs reject
        // even no_status_change, whereas task Runs require that exact value.
        // The old fixture incorrectly accepted a task outcome for both scopes.
        if(named)assert.equal(Object.hasOwn(input,'taskOutcome'),false);
        else assert.equal(input.taskOutcome,'no_status_change');
        assert.equal(input.summary.includes('SYNTHETIC_FINISH_PRIVATE_SUMMARY'),false);
        if(input.draftHead!==undefined){
          assert.equal(input.draftHead,nativeRun.draftHead);
          assert.equal(input.draftHead,publishedFinalDraft?.revision.head);
        }
        latestCheckpoint={...input,id:randomUUID(),runId,candidateHead:nativeRun.draftHead,createdAt:new Date().toISOString(),
          ...(retainedTask?{evidenceJson:input.evidence,filesChangedJson:input.filesChanged,
            openQuestionsJson:input.openQuestions,nextActionJson:input.nextAction}:{}),
          ...(portableTask||localTask?{nextActionJson:{...input.nextAction,taskOutcome:input.taskOutcome}}:{})};
        if(loseFinalHandoffResponse){
          assert.equal(input.assistantFinalDraft,true);
          loseFinalHandoffResponse=false;
          throw new Error('Synthetic transport lost the committed handoff response');
        }
        return json(latestCheckpoint);
      }
      const storage=`${base}/runs/${runId}/encrypted-storage`;
      if(parsed.pathname===storage)return json({protocolVersion:2,workspaceId:descriptor.workspaceId,baseHead:head,
        limits:{partSizeBytes:8*1024*1024,maxFileBytes:24*1024*1024,maxFiles:10000,maxManifestBytes:8*1024*1024,
          maxContainerBytes:4*1024**4,maxChainLength:128,legacyBundleBytes:100*1024*1024},
        baseRevision:{id:revisionId,head,chainLength:1,scopeId,scopeEpoch:1},projection:baseProjection});
      if(parsed.pathname===storage+'/publication')return json(null);
      if(parsed.pathname===storage+'/uploads'){
        const input=JSON.parse(options.body);assert.equal(input.writerDeviceId,cryptoDeviceId);
        assert.equal(input.fencingToken,nativeRun.fencingToken);
        const upload={...input,state:'uploading',partSizeBytes:8*1024*1024,parts:[],bytes:[]};
        uploads.set(input.uploadId,upload);return json(upload);
      }
      if(parsed.pathname.startsWith(storage+'/uploads/')){
        const [uploadId,operation,index]=parsed.pathname.slice((storage+'/uploads/').length).split('/'),upload=uploads.get(uploadId);
        if(!upload)return new Response(JSON.stringify({code:'NOT_FOUND'}),{status:404,headers:{'content-type':'application/json'}});
        if(operation==='parts'){
          // Consume the same request body as Fetch. The binary bridge can
          // now yield chunks as the transport gains capacity to send them.
          const request=new Request(url,options),bytes=Buffer.from(await request.arrayBuffer());
          const part={uploadId,partIndex:Number(index),sha256:digest(bytes),sizeBytes:bytes.length};
          assert.equal(request.headers.get('content-length'),String(bytes.length));
          assert.equal(part.sha256,request.headers.get('x-trelio-ciphertext-sha256'));
          assert.equal(bytes.includes(Buffer.from('SYNTHETIC_FINISH_PRIVATE_SUMMARY')),false);
          upload.parts.push(part);upload.bytes[Number(index)]=bytes;return json(part);
        }
        if(operation==='complete'){
          assert.equal(digest(Buffer.concat(upload.bytes)),upload.ciphertextSha256);upload.state='ready';
        }
        const {bytes,...status}=upload;return json(status);
      }
      if(parsed.pathname===storage+'/projection'){
        const input=JSON.parse(options.body);assert.ok(uploads.get(input.manifestFileId)?.state==='ready');
        reusedFileCount=input.files.filter(file=>baseFiles.some(original=>original.id===file.id)).length;
        assert.ok(input.files.some(file=>file.id===baseFiles[0].id),'unchanged result.md reuses its exact prior random ID');
        stagedProjectionId=input.projectionId;
        return json({projectionId:input.projectionId,workspaceHead:input.workspaceHead,fileCount:input.files.length-1,state:'staging'});
      }
      if(parsed.pathname===`${base}/runs/${runId}/encrypted-derived-artifacts`){
        const input=JSON.parse(options.body);return json({workspaceHead:input.workspaceHead,artifacts:input.artifacts,
          derivedArtifactsSha256:common.buildEncryptedDerivedArtifactsDigest(input.artifacts)});
      }
      if(parsed.pathname===storage+'/draft'){
        const input=JSON.parse(options.body),upload=uploads.get(input.uploadId);
        assert.equal(upload.state,'ready');
        assert.equal(input.baseHead,head);
        assert.equal(input.leaseId,nativeRun.leaseId);
        assert.equal(input.fencingToken,nativeRun.fencingToken);
        const ciphertext=Buffer.concat(upload.bytes);
        assert.equal(input.ciphertextSha256,digest(ciphertext));
        const revision={revisionId:randomUUID(),head:input.workspaceHead,baseHead:input.baseHead,scopeId,
          scopeEpoch:1,writerDeviceId:cryptoDeviceId,ciphertextSha256:input.ciphertextSha256,ciphertextSizeBytes:ciphertext.length,
          bundleFormat:input.bundleFormat,parentRevisionId:input.parentRevisionId};
        assert.equal(publishedFinalDraft,null,'the current assistant finish publishes one portable final draft');
        publishedFinalDraft={revision,ciphertext,fencingToken:input.fencingToken};
        nativeRun={...nativeRun,draftHead:input.workspaceHead,draftUpdatedAt:new Date().toISOString()};
        return json({run:nativeRun,draft:revision});
      }
      if(parsed.pathname===`${base}/runs/${runId}/encrypted-candidate-from-draft`){
        const input=JSON.parse(options.body),{revision,ciphertext}=publishedFinalDraft;
        assert.equal(latestCheckpoint.checkpointType,'handoff');
        assert.equal(latestCheckpoint.runId,runId);
        assert.equal(latestCheckpoint.candidateHead,input.workspaceHead);
        assert.equal(nativeRun.draftHead,input.workspaceHead);
        assert.equal(revision.revisionId,input.sourceDraftRevisionId);
        assert.equal(revision.ciphertextSha256,input.ciphertextSha256);
        assert.equal(revision.ciphertextSizeBytes,input.ciphertextSizeBytes);
        assert.equal(input.leaseId,nativeRun.leaseId);
        assert.equal(input.fencingToken,nativeRun.fencingToken);
        assert.equal(input.browserProjectionId,stagedProjectionId);
        acceptedRevisionBytes=ciphertext;acceptedPublications++;promotedFinalDrafts++;
        nativeRun={...nativeRun,candidateHead:input.workspaceHead,status:'accepted',acceptedAt:new Date().toISOString()};
        return json({run:nativeRun});
      }
      if(parsed.pathname===storage+'/candidate'){
        const input=JSON.parse(options.body),upload=uploads.get(input.uploadId);assert.equal(upload.state,'ready');
        assert.equal(latestCheckpoint.checkpointType,'handoff');assert.notEqual(input.workspaceHead,head);
        acceptedRevisionBytes=Buffer.concat(upload.bytes);acceptedPublications++;
        nativeRun={...nativeRun,candidateHead:input.workspaceHead,status:'accepted',acceptedAt:new Date().toISOString()};
        return json({run:nativeRun});
      }
      if(parsed.pathname===`${base}/runs/${runId}/context/related/${relatedId}/encrypted-bundle`){
        relatedReads++;
        if(trelioCallSignal())relatedOrdinaryBudgets++;
        assert.ok(options.signal instanceof AbortSignal,'native HTTP keeps its independent bounded signal');
        return new Response(relatedChain,{headers:{'x-trelio-e2ee':'v1','x-trelio-workspace-id':relatedId,
          'x-trelio-accepted-head':relatedHead,'x-trelio-encrypted-revision-id':relatedDeltaId,
          'x-trelio-scope-id':scopeId,'x-trelio-scope-epoch':'1',
          'x-trelio-ciphertext-sha256':digest(relatedDeltaBytes),'x-trelio-encrypted-bundle-format':'chain-v1'}});
      }
      if(parsed.pathname===`${base}/runs/${runId}/encrypted-bundle`){
        workspaceBundleReads++;
        return draftTransport?new Response(draftTransport.bytes,{headers:draftTransport.headers}):new Response(bytes,{headers:{'x-trelio-e2ee':'v1','x-trelio-workspace-id':descriptor.workspaceId,
          'x-trelio-accepted-head':head,'x-trelio-materialized-head':head,'x-trelio-materialized-source':'base',
          'x-trelio-encrypted-revision-id':revisionId,'x-trelio-scope-id':scopeId,'x-trelio-scope-epoch':'1',
          'x-trelio-ciphertext-sha256':digest(bytes)}});
      }
      return readFetch(url,options);
    };
    const writerPlan={prepared:true,scope:plan.scope,encryptedLifecycle:descriptor,localAction:{schemaVersion:1,operation:'open',
      parameters:{...runIdentity,runtimeSessionId:f.runtime.state.runtimeSessionId}}};
    // Real production topology: several accepted OLD recovery roots survive
    // in the shared registry, but the new Run has no local metadata yet.
    // Compose that discovery with the actual encrypted opener/related Git
    // chain below, including its empty/partial-base recovery and later save.
    // No old directory is selected merely because its mtime/fence is newer.
    const canonicalRoot=path.join(assistantTaskStorageDirectory(common.resolveWorkspaceBridgeConfigDirectory(),{
      origin:f.identity.origin,assistantId:f.identity.assistantId,deviceId:f.identity.deviceId,
      companyId:f.pass.companyId,taskId:f.pass.taskId}),'workspaces',descriptor.workspaceId);
    const {workspaceRecoveryDirectory:oldRecoveryRoot}=await import('../host-runtime/scripts/trelio-workspace-directory.mjs');
    const oldRoots=[];
    for(let index=0;index<2;index++){
      const oldRunId=randomUUID(),oldRoot=oldRecoveryRoot(canonicalRoot,descriptor.workspaceId,oldRunId);
      await common.ensurePrivateDirectory(path.join(oldRoot,'workspace'));
      await common.writePrivateJsonFile(path.join(oldRoot,'.trelio-run.json'),{schemaVersion:3,origin:f.identity.origin,
        workspaceId:descriptor.workspaceId,runId:oldRunId,workspaceDirectory:path.join(oldRoot,'workspace'),terminalStatus:'accepted'});
      await fs.writeFile(path.join(oldRoot,'workspace','retained.md'),'SYNTHETIC_RETAINED_SOURCE');oldRoots.push(oldRoot);
    }
    await common.writePrivateJsonFile(path.join(common.resolveWorkspaceBridgeConfigDirectory(),'runs.json'),{
      roots:[...await common.readRunRegistry(),...oldRoots]});
    if(fixture==='scheduled-sibling'){
      const {resolveAssistantWorkspaceRoot}=await import('../host-runtime/scripts/trelio-assistant-entry.mjs');
      const {workspaceParallelDirectory}=await import('../host-runtime/scripts/trelio-workspace-directory.mjs');
      const config=common.resolveWorkspaceBridgeConfigDirectory(),oldId=randomUUID(),oldFile=path.join(canonicalRoot,'workspace','retained.md');
      await common.ensurePrivateDirectory(path.dirname(oldFile));
      const metadataPath=path.join(canonicalRoot,'.trelio-run.json');
      await common.writePrivateJsonFile(metadataPath,{schemaVersion:3,origin:f.identity.origin,scopeType:'task',company,
        workspaceId:runIdentity.workspaceId,runId:oldId,workspaceDirectory:path.dirname(oldFile),baseHead:head,
        draftHead:relatedHead,materializedHead:relatedHead,latestDraftCheckpointId:randomUUID(),
        leaseId:randomUUID(),fencingToken:1,leaseExpiresAt:new Date(0).toISOString()});
      await fs.writeFile(oldFile,'Historical work after the expired lease');
      const original=await fs.readFile(metadataPath);
      await common.writePrivateJsonFile(path.join(config,'runs.json'),{roots:[...await common.readRunRegistry(),canonicalRoot]});
      const oldReceipt=randomUUID(),scheduled={...writerPlan,runIdentity,scope:{...plan.scope,
        retiredReconcile:{passId:randomUUID(),writerRetirementReceiptId:oldReceipt,expectedLeaseRevision:1},
        retiredScheduled:{writerRetirementReceiptId:oldReceipt,dueAt:Date.now()-1000}}};
      const target=await resolveAssistantWorkspaceRoot(config,scheduled,f.identity.origin);
      assert.equal(target,workspaceParallelDirectory(canonicalRoot,runIdentity.workspaceId,runId));
      // Use the actual managed profile, recipient, Git bundle and native claim
      // for the destination. The fixture has no read/claim route for oldId.
      await common.withWorkspaceExecutionProfile(writerProfile,async()=>{
        await writerProfile.prepareWorkspaceRun();
        await common.runWorkspaceCommand([
          'open','--origin',f.identity.origin,'--workspace',runIdentity.workspaceId,'--run',runId,
          '--runtime-session',f.runtime.state.runtimeSessionId,'--dir',target,
        ]);
      });
      assert.equal(claims,1);
      assert.equal((await common.readAssistantWorkspaceRunMetadata(target)).runId,runId);
      // The native file command only returns the five structural scope fields.
      // It must locate this exact registered Run without the scheduled selector.
      assert.equal(await resolveAssistantWorkspaceRoot(config,{scope:plan.scope,runIdentity},f.identity.origin),target);
      assert.deepEqual(await fs.readFile(metadataPath),original);
      assert.equal(await fs.readFile(oldFile,'utf8'),'Historical work after the expired lease');
      assert.ok((await common.readRunRegistry()).includes(canonicalRoot));
      stage('done');console.log('ASSISTANT_ENCRYPTED_INSPECTION_VERIFIED');return;
    }
    stage('open');
    const open=()=>common.withWorkspaceExecutionProfile(writerProfile,()=>executeAssistantWorkspacePlan(writerPlan,{
      withProfile:action=>action({...f,prepareWorkspaceRun:writerProfile.prepareWorkspaceRun})}));
    let opened=await open();
    let writable=path.join(assistantTaskStorageDirectory(common.resolveWorkspaceBridgeConfigDirectory(),{
      origin:f.identity.origin,assistantId:f.identity.assistantId,deviceId:f.identity.deviceId,
      companyId:f.pass.companyId,taskId:f.pass.taskId}),'workspaces',descriptor.workspaceId,'workspace');
    if(!named){
      // Reproduce an old opener stopped after base/context materialization but
      // before metadata publication. Keep its complete real Git/files intact,
      // and the empty original root, exactly as the failed native lifecycle.
      const {workspaceRecoveryDirectory}=await import('../host-runtime/scripts/trelio-workspace-directory.mjs');
      const original=path.dirname(writable),partial=workspaceRecoveryDirectory(original,descriptor.workspaceId,runId);
      await fs.rename(original,partial);await fs.mkdir(original);
      await fs.rm(path.join(partial,'.trelio-run.json'));
      const before=await common.fingerprintWorkspaceInspection(path.join(partial,'workspace'));
      const nextRoot=workspaceRecoveryDirectory(partial,descriptor.workspaceId,runId);
      // Native work is a hard boundary, even if the failed local opener left
      // only pristine bytes. Each refusal must precede a claim or new root.
      for(const field of ['draftHead','candidateHead','blockerJson','handoffJson']){
        const previous=nativeRun[field],beforeClaims=claims;
        nativeRun[field]=field.endsWith('Head')?head:{state:'synthetic'};
        try{await assert.rejects(open);assert.equal(claims,beforeClaims);
          await assert.rejects(fs.lstat(nextRoot),{code:'ENOENT'});
        }finally{if(previous===undefined)delete nativeRun[field];else nativeRun[field]=previous;}
      }
      // A real unsaved edit survives the failed reconstruction unchanged. The
      // fresh sibling may be removed only by its own failed-open cleanup.
      await fs.writeFile(path.join(partial,'workspace','result.md'),'UNSAVED_LOCAL_WORK');
      await assert.rejects(open);
      assert.equal(await fs.readFile(path.join(partial,'workspace','result.md'),'utf8'),'UNSAVED_LOCAL_WORK');
      await assert.rejects(fs.lstat(nextRoot),{code:'ENOENT'});
      await fs.writeFile(path.join(partial,'workspace','result.md'),'SELECTED_ACCEPTED_FILE');
      // Change the preserved source only after the first pristine comparison,
      // while the real related archive is downloading. Final publication must
      // recheck the source, not reuse an earlier clean result.
      const ordinaryFetch=globalThis.fetch;let changedLate=false;
      globalThis.fetch=async(url,options)=>{
        const response=await ordinaryFetch(url,options);
        if(new URL(url).pathname.endsWith('/context/related/'+relatedId+'/encrypted-bundle')){
          changedLate=true;await fs.writeFile(path.join(partial,'workspace','result.md'),'LATE_LOCAL_WORK');
        }
        return response;
      };
      try{await assert.rejects(open);assert.equal(changedLate,true);
        assert.equal(await fs.readFile(path.join(partial,'workspace','result.md'),'utf8'),'LATE_LOCAL_WORK');
        await assert.rejects(fs.lstat(nextRoot),{code:'ENOENT'});
      }finally{globalThis.fetch=ordinaryFetch;await fs.writeFile(path.join(partial,'workspace','result.md'),'SELECTED_ACCEPTED_FILE');}
      const beforeClaims=claims;
      opened=await open();writable=path.join(workspaceRecoveryDirectory(partial,descriptor.workspaceId,runId),'workspace');
      assert.equal(await common.fingerprintWorkspaceInspection(path.join(partial,'workspace')),before,'partial source bytes remain untouched');
      assert.equal((await fs.readdir(original)).length,0,'empty original stays untouched');
      assert.equal(await fs.stat(path.join(partial,'.trelio-run.json')).then(()=>true,()=>false),false,'no fabricated ownership metadata');
      assert.equal(claims,beforeClaims+1,'one new explicit open, no claim replay');
    }
    assert.equal(await fs.readFile(path.join(writable,'result.md'),'utf8'),'SELECTED_ACCEPTED_FILE');
    assert.equal(await fs.readFile(path.join(path.dirname(writable),'context','agent-instructions.md'),'utf8'),'SELECTED_ASSISTANT_RULES');
    assert.equal(JSON.parse(await fs.readFile(path.join(path.dirname(writable),'.trelio-run.json'),'utf8')).fencingToken,nativeRun.fencingToken);
    assert.equal(opened.operation,'open');
    for(const oldRoot of oldRoots)assert.equal(await fs.readFile(path.join(oldRoot,'workspace','retained.md'),'utf8'),
      'SYNTHETIC_RETAINED_SOURCE','exact new-Run discovery never moves, adopts or cleans old recovery work');
    assert.equal(relatedReads,named?1:3,'one original related GET per explicit open, never a transport retry');
    assert.equal(relatedOrdinaryBudgets,0,'related local Git must not inherit the ordinary transport minute');
    const relatedDirectory=path.join(path.dirname(writable),'context','related',relatedId);
    assert.equal(await fs.readFile(path.join(relatedDirectory,'result.md'),'utf8'),'SELECTED_ACCEPTED_FILE');
    assert.equal(await fs.readFile(path.join(relatedDirectory,'related.md'),'utf8'),'RELATED_DELTA');
    assert.equal((await fs.readdir(path.dirname(writable))).some(name=>name.startsWith('.ctx-')),false,
      'the compact same-volume context stage is gone after publication');
    if(process.platform!=='win32')assert.equal((await fs.stat(path.join(relatedDirectory,'result.md'))).mode&0o222,0);


    if(!named){
      // A related restore on an existing checkout must also retain the same
      // original signal. Isolate the completed context under a test-only name
      // to require one more restore, then cancel after actual crypto/Git chain
      // construction, before checkout publication. This does not fake a timer
      // expiry or wait for a wall-clock race on slower native runners.
      const backup=relatedDirectory+'-fixture-preserved';await fs.rename(relatedDirectory,backup);
      const savedTimeout=AbortSignal.timeout,savedRm=fs.rm;
      const cancellation=new AbortController();let originalClocks=0,chainSettled=false;
      AbortSignal.timeout=function(ms){const original=savedTimeout.call(AbortSignal,ms);
        if(ms!==8*60_000)return original;
        originalClocks++;return AbortSignal.any([original,cancellation.signal]);};
      fs.rm=async function(target,...args){
        const result=await savedRm.call(this,target,...args);
        if(String(target).endsWith(relatedId+'.bundle.trelioe1')&&!chainSettled){
          // The chain's final cleanup happens only after its real Git import.
          // Initial stale-file cleanup has no bundle yet, and cannot qualify.
          try{await fs.stat(String(target).slice(0,-'.trelioe1'.length));chainSettled=true;
            cancellation.abort(new Error('synthetic original materialization cancellation'));}catch{}
        }
        return result;
      };
      try{
        await assert.rejects(common.withWorkspaceExecutionProfile(writerProfile,()=>executeAssistantWorkspacePlan(writerPlan,{
          withProfile:action=>action({...f,prepareWorkspaceRun:writerProfile.prepareWorkspaceRun})})));
        assert.equal(chainSettled,true);assert.equal(originalClocks,1,'related restore never renews the original clock');
        await assert.rejects(fs.lstat(relatedDirectory),{code:'ENOENT'});
        assert.equal(await fs.readFile(path.join(backup,'related.md'),'utf8'),'RELATED_DELTA');
        assert.equal((await fs.readdir(path.dirname(writable))).some(name=>name.startsWith('.ctx-')),false,
          'cancelled restoration settles its own compact context stage');
      }finally{AbortSignal.timeout=savedTimeout;fs.rm=savedRm;await fs.rename(backup,relatedDirectory);}
      assert.equal(relatedOrdinaryBudgets,0,'existing-root open must use the same local deadline');
    }

    const localMetadataPath=path.join(path.dirname(writable),'.trelio-run.json');
    const localMetadata=JSON.parse(await fs.readFile(localMetadataPath,'utf8'));
    // The real large archive contains hydrated local snapshots beyond the
    // former command-envelope limit. Exercise both protected metadata readers.
    await fs.writeFile(localMetadataPath,JSON.stringify({...localMetadata,
      localFixtureSnapshot:'a'.repeat(600*1024)}));
    const {materializeAssistantWorkspaceFiles}=await import('../host-runtime/scripts/trelio-assistant-entry.mjs');
    const fileScope={...plan.scope,passId:f.pass.passId};
    const fileProof={runtimeSessionId:f.runtime.state.runtimeSessionId};
    const fileResult={structuredContent:{schemaVersion:1,kind:'assistant_workspace_files',
      scope:fileScope,runIdentity,runtimeSessionId:fileProof.runtimeSessionId,encryptedLifecycle:descriptor}};
    const readPinned=()=>common.withWorkspaceExecutionProfile(writerProfile,()=>materializeAssistantWorkspaceFiles({
      result:fileResult,arguments:{runIdentity,taskPass:f.pass,runtimeSessionProof:fileProof,
        command:{action:'read',source:'authority',path:'agent-instructions.md'}},
    },{withProfile:action=>action({...f,prepareWorkspaceRun:writerProfile.prepareWorkspaceRun})}));
    const pinned=await readPinned();
    assert.equal(pinned.structuredContent.text,'SELECTED_ASSISTANT_RULES');
    if(named){
      const metadataHandle=await fs.open(localMetadataPath,'r+');
      try{await metadataHandle.truncate(32*1024*1024+1);}
      finally{await metadataHandle.close();}
      await assert.rejects(readPinned(),/превышает допустимый размер/u);
      await fs.writeFile(localMetadataPath,JSON.stringify(localMetadata));
    }

    if(!named){
      // The retained encrypted Run has a committed local candidate but the
      // interrupted finish uploaded neither candidate nor handoff. Exercise
      // the real common opener, native lease claim and Git root, not a stub.
      const metadataPath=path.join(path.dirname(writable),'.trelio-run.json');
      const original=JSON.parse(await fs.readFile(metadataPath,'utf8'));
      await fs.writeFile(path.join(writable,'interrupted-save.md'),'RETAINED_INTERRUPTED_SAVE');
      await common.runGit(['add','interrupted-save.md'],{cwd:writable});
      await common.runGit(['commit','-m','Retained portable draft'],{cwd:writable});
      const draftHead=(await common.runGit(['rev-parse','HEAD'],{cwd:writable})).stdout.trim();
      // Match the retained shape: an exact sibling candidate includes the
      // same material and only this Run's newly generated worklog.
      await common.runGit(['reset','--soft',head],{cwd:writable});
      const automaticWorklogPath=`worklog/2026-11-13-run-${runId}.md`;
      await fs.mkdir(path.join(writable,'worklog'),{recursive:true});
      await fs.writeFile(path.join(writable,automaticWorklogPath),'SYNTHETIC_HANDOFF_WORKLOG');
      await common.runGit(['add',automaticWorklogPath],{cwd:writable});
      await common.runGit(['commit','-m','Retained finish candidate'],{cwd:writable});
      const candidate=(await common.runGit(['rev-parse','HEAD'],{cwd:writable})).stdout.trim();
      const {createFinishRecoveryMarker}=await import('../host-runtime/scripts/trelio-workspace-finish-recovery.mjs');
      await fs.writeFile(metadataPath,JSON.stringify({...original,candidateHead:candidate,materializedHead:candidate,
        draftHead,automaticWorklogPath,finishRecovery:createFinishRecoveryMarker(original)}));
      nativeRun={...nativeRun,status:'expired',draftHead};
      const execute=localAction=>common.withWorkspaceExecutionProfile(writerProfile,()=>executeAssistantWorkspacePlan(
        {...writerPlan,localAction},{withProfile:action=>action({...f,prepareWorkspaceRun:writerProfile.prepareWorkspaceRun}),
          readDraftRecovery:async()=>({...runIdentity,finishPending:true})}));
      const status={schemaVersion:1,operation:'status',parameters:{},runIdentity};
      const observed=await execute(status);
      assert.deepEqual(observed.nativeRunStatus,{status:'expired',baseHead:head,candidateHead:null});
      assert.equal(JSON.parse(observed.stdout).candidateHead,candidate);
      const before={claims,workspaceBundleReads};
      await fs.writeFile(path.join(writable,'interrupted-save.md'),'CHANGED_AFTER_CHECK');
      await assert.rejects(execute(writerPlan.localAction),{code:'ASSISTANT_WORKSPACE_OUTCOME_REVIEW_REQUIRED'});
      assert.equal(claims,before.claims,'a changed local candidate must not spend a native claim');
      await common.runGit(['restore','interrupted-save.md'],{cwd:writable});
      const otherDraft=(await common.runGit(['rev-parse','HEAD'],{cwd:writable})).stdout.trim();
      nativeRun={...nativeRun,draftHead:otherDraft};
      await assert.rejects(execute(writerPlan.localAction));
      assert.equal(claims,before.claims,'a changed native portable draft must refuse before claim');
      nativeRun={...nativeRun,draftHead};
      const recovered=await execute(writerPlan.localAction);
      assert.equal(recovered.operation,'open');
      assert.equal(claims,before.claims+1);
      assert.equal(workspaceBundleReads,before.workspaceBundleReads,'do not sync the retained candidate backwards');
      assert.equal((await common.runGit(['rev-parse','HEAD'],{cwd:writable})).stdout.trim(),candidate);
      assert.equal(await fs.readFile(path.join(writable,'interrupted-save.md'),'utf8'),'RETAINED_INTERRUPTED_SAVE');
      assert.equal(acceptedPublications,0,'reopen is not acceptance');
      const refreshed=JSON.parse(await fs.readFile(metadataPath,'utf8'));
      assert.equal(refreshed.fencingToken,nativeRun.fencingToken);
      assert.equal(refreshed.materializedHead,candidate);
      // Restore this synthetic tree to start the independent older fixture.
      await common.runGit(['reset','--hard',head],{cwd:writable});
      await fs.writeFile(metadataPath,JSON.stringify({...refreshed,candidateHead:null,draftHead:null,materializedHead:head,
        automaticWorklogPath:undefined,finishRecovery:undefined}));
      nativeRun={...nativeRun,draftHead:null};
    }

    // A saved encrypted draft and a later local committed delta are both real
    // material. Reopening an expired own Run must preserve that checkout and
    // materialize the native draft through the SAME common recovery callback.
    // A fresh open from the accepted base alone never exercises this boundary.
    await fs.writeFile(path.join(root,'server-draft.md'),'SYNTHETIC_NATIVE_DRAFT');
    await git(['add','server-draft.md']);await git(['commit','-m','Native portable draft']);
    const draftHead=(await git(['rev-parse','HEAD'])).stdout.trim(),draftId=randomUUID();
    const draftBundle=path.join(os.homedir(),'portable-draft.bundle'),draftCipher=path.join(os.homedir(),'portable-draft.trelioe1');
    await git(['bundle','create',draftBundle,'refs/heads/main','^'+head]);
    await encryptFileToCompanyContainer({sourcePath:draftBundle,destinationPath:draftCipher,scopePublicEncryptionJwk:publicJwk,
      originalName:'workspace.bundle',mimeType:'application/vnd.git.bundle',aad:{companyId:company.id,scopeId,scopeEpoch:1,
        entityType:'agent_workspace_revision',entityId:runId,entityRevision:nativeRun.fencingToken,schemaVersion:1}});
    const draftBytes=await fs.readFile(draftCipher),draftChainHeader=Buffer.from(canonicalJson({schemaVersion:1,companyId:company.id,
      workspaceId:descriptor.workspaceId,revisions:[{id:revisionId,workspaceHead:head,baseHead:null,bundleFormat:'full',parentRevisionId:null,
        scopeId,scopeEpoch:1,ciphertextSha256:digest(bytes),ciphertextSizeBytes:bytes.length},
      {id:draftId,workspaceHead:draftHead,baseHead:head,bundleFormat:'delta',parentRevisionId:revisionId,
        scopeId,scopeEpoch:1,ciphertextSha256:digest(draftBytes),ciphertextSizeBytes:draftBytes.length}]}));
    const chainSize=Buffer.alloc(4);chainSize.writeUInt32BE(draftChainHeader.length);
    const chainBytes=Buffer.concat([Buffer.from('TRELIOH1'),chainSize,draftChainHeader,bytes,draftBytes]);
    draftTransport={bytes:chainBytes,headers:{'x-trelio-e2ee':'v1','x-trelio-workspace-id':descriptor.workspaceId,
      'x-trelio-materialized-source':'draft','x-trelio-materialized-head':draftHead,'x-trelio-accepted-head':head,
      'x-trelio-encrypted-revision-id':draftId,'x-trelio-scope-id':scopeId,'x-trelio-scope-epoch':'1',
      'x-trelio-ciphertext-sha256':digest(draftBytes),'x-trelio-encrypted-bundle-format':'chain-v1',
      'x-trelio-writer-device-id':cryptoDeviceId,'x-trelio-bundle-format':'delta','x-trelio-parent-revision-id':revisionId,
      'x-trelio-revision-ciphertext-size':String(draftBytes.length)}};
    await fs.writeFile(path.join(writable,'local-only.md'),'SYNTHETIC_LOCAL_COMMITTED_DELTA');
    await common.runGit(['add','local-only.md'],{cwd:writable});await common.runGit(['commit','-m','Retained local delta'],{cwd:writable});
    const sourceDirectory=writable,sourceHead=(await common.runGit(['rev-parse','HEAD'],{cwd:writable})).stdout.trim();
    nativeRun={...nativeRun,status:'expired',draftHead};
    stage('recover');
    const reopened=await common.withWorkspaceExecutionProfile(writerProfile,()=>executeAssistantWorkspacePlan(writerPlan,{
      withProfile:action=>action({...f,prepareWorkspaceRun:writerProfile.prepareWorkspaceRun})}));
    const recovery=JSON.parse(reopened.stdout.trim().split('\n').at(-1)).assistantLocalRecovery;
    assert.equal(recovery.reasonCode,'DIVERGED_HISTORY');
    assert.equal(recovery.sourceFilesMustRemainUntouched,true);
    writable=path.join(recovery.suggestedDirectory,'workspace');
    const registered=await common.readRunRegistry();
    assert.equal(registered.includes(path.dirname(sourceDirectory)),false,'only the proven same-Run source locator is superseded');
    assert.equal(registered.includes(path.dirname(writable)),true);
    assert.equal(await fs.readFile(path.join(writable,'server-draft.md'),'utf8'),'SYNTHETIC_NATIVE_DRAFT');
    assert.equal((await common.runGit(['rev-parse','HEAD'],{cwd:sourceDirectory})).stdout.trim(),sourceHead);
    assert.equal(await fs.readFile(path.join(sourceDirectory,'local-only.md'),'utf8'),'SYNTHETIC_LOCAL_COMMITTED_DELTA');
    assert.equal(JSON.parse(await fs.readFile(path.join(path.dirname(writable),'.trelio-run.json'),'utf8')).fencingToken,nativeRun.fencingToken);
    // The agent, rather than open, chooses the compatible material to carry.
    await fs.copyFile(path.join(sourceDirectory,'local-only.md'),path.join(writable,'local-only.md'));
    await fs.mkdir(path.join(writable,'assistants',f.identity.assistantId),{recursive:true});
    await fs.writeFile(path.join(writable,'assistants',f.identity.assistantId,'WORK.md'),'# Goal\nVerified material result\n');
    await fs.writeFile(path.join(writable,'new-result.md'),'SYNTHETIC_ENCRYPTED_DELIVERABLE');
    let deniedFixtureRoute=null;
    const observedWriterProfile={...writerProfile,async prepareRequest(input){
      try{return await writerProfile.prepareRequest(input);}catch(error){
        deniedFixtureRoute=String(input.options?.method??'GET')+' '+String(input.pathname).split('?')[0]
          .replace(/[0-9a-f]{8}-[0-9a-f-]{27,}/giu,':id');throw error;
      }
    }};
    const finishPlan={...writerPlan,localAction:{schemaVersion:1,operation:'finish',runIdentity,
      parameters:{summary:'SYNTHETIC_FINISH_PRIVATE_SUMMARY result saved',evidence:['Verified exact committed files'],
        nextAction:'Continue only from the accepted material',taskOutcome:'no_status_change'}}};
    // A target read is consistency evidence only. Changed/foreign native
    // targets must stop before the handoff/payload publication; neither the
    // model's supplied outcome nor local metadata may override that refusal.
    const beforeHandoffPayloads=storedPayloads.length;
    for(const invalidTarget of ['foreign-workspace','wrong-scope','foreign-company']){
      handoffTargetMode=invalidTarget;
      await assert.rejects(common.withWorkspaceExecutionProfile(observedWriterProfile,()=>executeAssistantWorkspacePlan(finishPlan,{
        withProfile:action=>action({...f,prepareWorkspaceRun:writerProfile.prepareWorkspaceRun})})),
      {code:'ASSISTANT_WORKSPACE_BINDING_CHANGED'});
      assert.equal(storedPayloads.length,beforeHandoffPayloads);
      assert.equal(latestCheckpoint,null);assert.equal(acceptedPublications,0);
    }
    handoffTargetMode='valid';
    const handoffPlan={...finishPlan,localAction:{...finishPlan.localAction,operation:'checkpoint',
      parameters:{...finishPlan.localAction.parameters,type:'handoff'}}};
    const metadataPath=path.join(path.dirname(writable),'.trelio-run.json');
    if(retainedTask){
      const runAuthor={memberId:randomUUID(),displayName:'Synthetic original assistant'};
      nativeRun={...nativeRun,initiatedByMemberId:runAuthor.memberId,initiatedByDisplayName:runAuthor.displayName};
      const metadata=JSON.parse(await fs.readFile(metadataPath,'utf8'));
      await fs.writeFile(metadataPath,JSON.stringify({...metadata,runAuthor,candidateHead:draftHead}));
    }
    stage('handoff');
    if(!portableTask&&!localTask){
      const handedOff=await common.withWorkspaceExecutionProfile(observedWriterProfile,()=>executeAssistantWorkspacePlan(handoffPlan,{
        withProfile:action=>action({...f,prepareWorkspaceRun:writerProfile.prepareWorkspaceRun})}));
      assert.equal(handedOff.operation,'checkpoint');assert.equal(latestCheckpoint.checkpointType,'handoff');
      assert.equal(Object.hasOwn(latestCheckpoint,'taskOutcome'),!named);
    }
    let readDraftRecovery;
    if(retainedTask){
      const {createFinishRecoveryMarker}=await import('../host-runtime/scripts/trelio-workspace-finish-recovery.mjs');
      const metadata=JSON.parse(await fs.readFile(metadataPath,'utf8'));
      await fs.writeFile(metadataPath,JSON.stringify({...metadata,finishRecovery:createFinishRecoveryMarker(metadata)}));
      nativeRun={...nativeRun,status:'expired',leaseExpiresAt:new Date(Date.now()-1000).toISOString()};
      const relativePaths=['local-only.md',`assistants/${f.identity.assistantId}/WORK.md`,'new-result.md'];
      const replacements=await Promise.all(relativePaths.map(async filePath=>({pathSha256:digest(Buffer.from(filePath)),
        contentSha256:digest(await fs.readFile(path.join(writable,filePath)))})));
      const locators={...runIdentity,checkpointId:latestCheckpoint.id,draftHead};
      const p=finishPlan.localAction.parameters;
      const retainedHandoff={locators,automaticFiles:true,replacements,
        handoffSha256:digest(Buffer.from(JSON.stringify([p.summary,p.evidence,null,[],p.nextAction,p.taskOutcome])))};
      readDraftRecovery=async()=>({...runIdentity,finishPending:true,retainedHandoff});
      const savedContents=await fs.readFile(path.join(writable,'new-result.md'));
      const openRetained=()=>common.withWorkspaceExecutionProfile(observedWriterProfile,()=>executeAssistantWorkspacePlan(writerPlan,{
        withProfile:action=>action({...f,prepareWorkspaceRun:writerProfile.prepareWorkspaceRun}),readDraftRecovery,
      }));
      const beforeClaims=claims;
      await fs.writeFile(path.join(writable,'new-result.md'),'Synthetic unverified concurrent edit');
      await assert.rejects(openRetained(),{code:'ASSISTANT_WORKSPACE_OUTCOME_REVIEW_REQUIRED'});
      assert.equal(claims,beforeClaims);
      await fs.writeFile(path.join(writable,'new-result.md'),savedContents);
      await openRetained();
      assert.equal(claims,beforeClaims+1);
      assert.equal(nativeRun.id,runId);
      assert.equal(nativeRun.status,'running');
    }else if(localTask){
      const anchorHead=localBase?head:draftHead,checkpointId=localBase?null:randomUUID();
      const basis={...runIdentity,baseHead:head,anchorHead,checkpointId};
      if(localBase)await common.runGit(['reset','--mixed',head],{cwd:writable});
      latestCheckpoint=localBase?null:{id:checkpointId,runId,checkpointType:'draft',candidateHead:draftHead,createdAt:new Date().toISOString()};
      nativeRun={...nativeRun,status:'expired',draftHead:localBase?null:draftHead,leaseExpiresAt:new Date(Date.now()-1000).toISOString()};
      const metadata=JSON.parse(await fs.readFile(metadataPath,'utf8'));
      // An older Run's local checkpoint pointer must never replace the
      // server's absence of a checkpoint for this exact Run.
      const anchored={...metadata,latestDraftCheckpointId:checkpointId??randomUUID(),
        candidateHead:localBase?null:draftHead,draftHead:nativeRun.draftHead,materializedHead:anchorHead};
      await fs.writeFile(metadataPath,JSON.stringify(anchored));
      const relativePaths=['local-only.md',`assistants/${f.identity.assistantId}/WORK.md`,
        ...(localBase?['server-draft.md']:[])];
      const replacements=await Promise.all(relativePaths.map(async filePath=>({pathSha256:digest(Buffer.from(filePath)),
        contentSha256:digest(await fs.readFile(path.join(writable,filePath)))})));
      const {assistantArtifactPathDigest}=await import('../host-runtime/scripts/trelio-local-path.mjs');
      const exportPath=path.join(writable,'new-result.md'),exportBytes=await fs.readFile(exportPath);
      const artifact={pathSha256:assistantArtifactPathDigest(exportPath),contentSha256:digest(exportBytes),sizeBytes:exportBytes.length};
      const retainedArtifacts=[artifact];
      // A provider's file export must match the actual additional Git path
      // and bounded bytes. The exact replace receipts alone cannot save it.
      await assert.rejects(common.verifyAssistantLocalDraft({metadata:anchored,basis,replacements}));
      await assert.rejects(common.verifyAssistantLocalDraft({metadata:anchored,basis,replacements,
        retainedArtifacts:[{...artifact,sizeBytes:artifact.sizeBytes+1}]}));
      const {deltaSha256}=await common.verifyAssistantLocalDraft({metadata:anchored,basis,replacements,retainedArtifacts});
      readDraftRecovery=async()=>({...runIdentity,finishPending:true,localDraft:{basis:{...basis,deltaSha256},replacements,retainedArtifacts}});
      const recover=()=>common.withWorkspaceExecutionProfile(observedWriterProfile,()=>executeAssistantWorkspacePlan(writerPlan,{
        withProfile:action=>action({...f,prepareWorkspaceRun:writerProfile.prepareWorkspaceRun}),readDraftRecovery,
      }));
      const beforeClaims=claims;
      const added=path.join(writable,'unwitnessed.md');
      await fs.writeFile(added,'Synthetic unverified text');
      await assert.rejects(recover(),{code:'ASSISTANT_WORKSPACE_OUTCOME_REVIEW_REQUIRED'});
      assert.equal(claims,beforeClaims);
      await fs.rm(added);
      const originalCheckpoint=latestCheckpoint;
      latestCheckpoint={id:randomUUID(),runId,checkpointType:'draft',candidateHead:anchorHead};
      await assert.rejects(recover());
      assert.equal(claims,beforeClaims);
      latestCheckpoint=originalCheckpoint;
      await recover();
      assert.equal(claims,beforeClaims+1);
      assert.equal(acceptedPublications,0);
      assert.equal((await common.runGit(['rev-parse','HEAD'],{cwd:writable})).stdout.trim(),anchorHead);
    }else if(portableTask){
      // Lose the response AFTER the normal finish records its final portable
      // draft. This is a new native save attempt only for the immutable
      // existing material, with no dependency on an earlier browser trace.
      loseFinalHandoffResponse=true;
      await assert.rejects(common.withWorkspaceExecutionProfile(observedWriterProfile,()=>executeAssistantWorkspacePlan(finishPlan,{
        withProfile:action=>action({...f,prepareWorkspaceRun:writerProfile.prepareWorkspaceRun}),
      })),/bridge transport failed before an HTTP response/u);
      assert.equal(loseFinalHandoffResponse,false);
      assert.equal(nativeHandoffs,1);assert.equal(acceptedPublications,0);
      nativeRun={...nativeRun,status:'expired',leaseExpiresAt:new Date(Date.now()-1000).toISOString()};
      const portableFinish={...runIdentity,checkpointId:latestCheckpoint.id,draftHead:publishedFinalDraft.revision.head};
      readDraftRecovery=async()=>({...runIdentity,finishPending:true,portableFinish});
      const recover=()=>common.withWorkspaceExecutionProfile(observedWriterProfile,()=>executeAssistantWorkspacePlan(writerPlan,{
        withProfile:action=>action({...f,prepareWorkspaceRun:writerProfile.prepareWorkspaceRun}),readDraftRecovery,
      }));
      const beforeClaims=claims;
      const originalBytes=await fs.readFile(path.join(writable,'new-result.md'));
      await fs.writeFile(path.join(writable,'new-result.md'),'Synthetic unverified local change');
      await assert.rejects(recover(),{code:'ASSISTANT_WORKSPACE_OUTCOME_REVIEW_REQUIRED'});
      assert.equal(claims,beforeClaims);
      await fs.writeFile(path.join(writable,'new-result.md'),originalBytes);
      await recover();
      assert.equal(claims,beforeClaims+1);
    }else if(named){
      // The accepted named revision recovers the already committed handoff
      // under its own Run. No synthetic new checkpoint or task outcome.
      const metadata=JSON.parse(await fs.readFile(metadataPath,'utf8'));
      await common.runGit(['add','--all'],{cwd:writable});
      await common.runGit(['commit','-m','Retained named archive handoff'],{cwd:writable});
      const candidateHead=(await common.runGit(['rev-parse','HEAD'],{cwd:writable})).stdout.trim();
      const {createFinishRecoveryMarker}=await import('../host-runtime/scripts/trelio-workspace-finish-recovery.mjs');
      await fs.writeFile(metadataPath,JSON.stringify({...metadata,draftHead:candidateHead,candidateHead,materializedHead:candidateHead,
        finishRecovery:createFinishRecoveryMarker(metadata)}));
      nativeRun={...nativeRun,draftHead:candidateHead};
      latestCheckpoint={...latestCheckpoint,runId,candidateHead};
      readDraftRecovery=async()=>({...runIdentity,finishPending:true,namedArchive:true});
    }
    const handoffsBeforeFinish=nativeHandoffs;
    stage('finish');let finished;
    try{finished=await common.withWorkspaceExecutionProfile(observedWriterProfile,()=>executeAssistantWorkspacePlan(finishPlan,{
      withProfile:action=>action({...f,prepareWorkspaceRun:writerProfile.prepareWorkspaceRun}),readDraftRecovery}));}
    catch(error){throw new Error((deniedFixtureRoute??'fixture-native')+' '+error.code);}

    assert.equal(finished.operation,'finish');assert.equal(nativeRun.status,'accepted');assert.equal(acceptedPublications,1);
    if(named||retainedTask)assert.equal(nativeHandoffs,handoffsBeforeFinish,'a retained save must not write another handoff');
    else {
      if(portableTask)assert.equal(nativeHandoffs,handoffsBeforeFinish,'a portable save cannot rewrite its handoff');
      assert.equal(promotedFinalDrafts,1,'encryption promotes the same durable finish bytes');
      assert.equal(nativeRun.candidateHead,publishedFinalDraft.revision.head);
      assert.match((await common.runGit(['ls-tree','-r','--name-only',nativeRun.candidateHead,'--','worklog'],{cwd:writable})).stdout,
        new RegExp(`-run-${runId}\\.md`,'u'));
    }
    assert.equal(baseManifestReads,1,'a second save reads the native selected encrypted base manifest once');
    assert.ok(reusedFileCount>=1);
    await common.withWorkspaceExecutionProfile(writerProfile,async()=>{
      for(const pathname of [`/api/agent-workspaces/files/${randomUUID()}/encrypted-content`,
        `/api/agent-workspaces/files/${baseFiles[0].id}/encrypted-content`,
        `/api/agent-workspaces/files/${baseManifestId}/encrypted-content?head=${head}`])
        await assert.rejects(common.request(descriptor.requestOrigin,await writerProfile.requireToken(f.identity.origin),pathname),
          {code:'ASSISTANT_WORKSPACE_ORIGIN_DENIED'});
    });
    assert.ok(acceptedRevisionBytes?.subarray(0,8).equals(Buffer.from('TRELIOE1')));
    assert.equal(acceptedRevisionBytes.includes(Buffer.from('SYNTHETIC_ENCRYPTED_DELIVERABLE')),false);
    const acceptedCipher=path.join(os.homedir(),'accepted-result.trelioe1'),acceptedBundle=path.join(os.homedir(),'accepted-result.bundle');
    await fs.writeFile(acceptedCipher,acceptedRevisionBytes,{mode:0o600});
    const {decryptFileFromCompanyContainer}=await import('../host-runtime/scripts/trelio-company-encryption.mjs');
    const decoded=await decryptFileFromCompanyContainer({sourcePath:acceptedCipher,destinationPath:acceptedBundle,
      scopePrivateKey:pair.privateKey,scopePrivateJwk:privateJwk,expectedCiphertextSha256:digest(acceptedRevisionBytes)});
    assert.equal(decoded.header.aad.companyId,company.id);assert.equal(decoded.header.aad.entityId,runId);
    // Claim fences the new submission request. An exact promotion reuses
    // the original signed draft ciphertext, including its immutable AAD.
    assert.equal(decoded.header.aad.entityRevision,portableTask?publishedFinalDraft.fencingToken:nativeRun.fencingToken);
    await git(['fetch',acceptedBundle,'+refs/*:refs/remotes/result-proof/*']);
    assert.equal((await git(['show',nativeRun.candidateHead+':new-result.md'])).stdout,'SYNTHETIC_ENCRYPTED_DELIVERABLE');
    assert.match((await git(['show',nativeRun.candidateHead+':assistants/'+f.identity.assistantId+'/WORK.md'])).stdout,/Verified material result/);
    assert.equal(JSON.parse(await fs.readFile(path.join(path.dirname(writable),'.trelio-run.json'),'utf8')).terminalStatus,'accepted');
    globalThis.fetch=readFetch;
    // Fresh accepted read-back, not the editable writer folder, supplies the
    // encrypted business witness. The SAME managed HPKE/container/Git path
    // reads back the candidate we just accepted; only structural facts reach
    // the independent native completion boundary.
    selectedHead=nativeRun.candidateHead;selectedRevision=randomUUID();selectedDigest=digest(acceptedRevisionBytes);selectedFormat='chain-v1';
    // Native v2 stores a full base + delta chain. Return that exact existing
    // transport instead of incorrectly pretending the accepted delta alone is
    // a cloneable full bundle. The common history reader verifies both bodies.
    const chainHeader=Buffer.from(canonicalJson({schemaVersion:1,companyId:company.id,workspaceId:descriptor.workspaceId,revisions:[
      {id:revisionId,workspaceHead:head,baseHead:null,bundleFormat:'full',parentRevisionId:null,
        scopeId,scopeEpoch:1,ciphertextSha256:digest(bytes),ciphertextSizeBytes:bytes.length},
      {id:selectedRevision,workspaceHead:selectedHead,baseHead:head,bundleFormat:'delta',parentRevisionId:revisionId,
        scopeId,scopeEpoch:1,ciphertextSha256:selectedDigest,ciphertextSizeBytes:acceptedRevisionBytes.length}]}));
    const chainLength=Buffer.alloc(4);chainLength.writeUInt32BE(chainHeader.length);
    selectedCipher=Buffer.concat([Buffer.from('TRELIOH1'),chainLength,chainHeader,bytes,acceptedRevisionBytes]);
    snapshot.workspace.acceptedHead=selectedHead;
    stage('material');
    const {withAssistantEncryptedMaterial,withProductionAssistantWorkspace}=await import('../host-runtime/scripts/trelio-assistant-entry.mjs');
    const {buildRuntimeSessionProof}=await import('../host-runtime/scripts/trelio-runtime-session.mjs');
    const {assistantEncryptedMaterialProofPayload,assistantEncryptedMaterialProofTool}=await import('../host-runtime/scripts/trelio-assistant-transport.mjs');
    const completion={clientRequestId:randomUUID(),goalState:'waiting_external',cadence:'hourly',timeZone:'Europe/Moscow',
      workspaceId:descriptor.workspaceId,workspaceHead:selectedHead,acceptedRunId:runId,noChange:false,
      runtimeSessionProof:buildRuntimeSessionProof({state:f.runtime.state,toolName:'complete_assistant_pass'})};
    let completionCalls=0;
    const downloadsBeforeMaterial=downloads;
    const gitBeforeMaterial=await fs.readFile(process.env.GIT_TRACE2_EVENT);
    // Positive material preparation enters through the production private
    // Workspace composition. Substitute only the fixture's protected stores
    // and native responses, never the profile, signer or accepted-file path.
    const withProfile=(action,options)=>withProductionAssistantWorkspace(action,{...options,
      context:opened=>opened({...f.client,identity:f.identity},f.host,f.store)});
    const confirmMaterial=async wire=>{
      completionCalls++;
      assert.doesNotMatch(JSON.stringify(wire),/Verified material result|SYNTHETIC_ENCRYPTED_DELIVERABLE|privateKey|WORK\.md/u);
      const {runtimeSessionProof:proof,...facts}=wire.encryptedMaterialWitness;
      assert.equal(facts.cryptoDeviceId,cryptoDeviceId);assert.equal(facts.envelopeId,envelope.id);
      const manifest=assistantEncryptedMaterialProofPayload({...f.pass,...wire,...facts,references:[]});
      const tool=assistantEncryptedMaterialProofTool(digest(manifest));
      assert.equal(verify(null,Buffer.from(['trelio-runtime-proof-v1',proof.runtimeSessionId,tool,proof.issuedAt,proof.nonce].join('\n')),
        createPublicKey({key:Buffer.from(f.runtime.state.privateKeyPkcs8,'base64url'),format:'der',type:'pkcs8'}),Buffer.from(proof.signature,'base64url')),true);
      return {state:'confirmed'};
    };
    const completed=await withAssistantEncryptedMaterial({args:completion},confirmMaterial,{withProfile});
    if(named){
      assert.equal(completed.isError,true);
      assert.equal(completed.structuredContent.code,'ASSISTANT_WORKSPACE_MATERIAL_TARGET_REQUIRED');
      assert.deepEqual(completed.structuredContent.recovery,{readOnly:true,
        nextCall:{tool:'prepare_assistant_workspace_read',arguments:{}}});
      assert.equal(completionCalls,0,'named archive cannot dispatch task completion');
      assert.equal(downloads,downloadsBeforeMaterial,'scope refuses before accepted bundle download');
      assert.deepEqual(await fs.readFile(process.env.GIT_TRACE2_EVENT),gitBeforeMaterial,'scope refuses before Git materialization');
      // Scope/recipient violations are still hard errors, never a suggestion
      // to adopt another task or a canonical-Workspace recovery certificate.
      mode='foreign';
      await assert.rejects(withAssistantEncryptedMaterial({args:completion},
        ()=>assert.fail('foreign completion dispatched'),{withProfile}),
        {code:'ASSISTANT_WORKSPACE_BINDING_CHANGED'});
      mode='valid';
    }else{
      assert.equal(completed.state,'confirmed');assert.equal(completionCalls,1);
      // Exercise the production protected profile, the same HPKE recipient and
      // the exact accepted Git head again after the original writer stopped.
      // A stub that returns prepareWorkspaceMaterial=true misses this boundary.
      const readOriginalPass=f.client.readTaskPass;
      const retiredPass={writerRetirementReceiptId:randomUUID(),expectedLeaseRevision:4,
        outcome:{workspaceId:descriptor.workspaceId,runId,acceptedHead:selectedHead,nativeControlReceipts:[]}};
      f.changePass({...f.pass,retiredPass});
      f.client.readTaskPass=async()=>({...await readOriginalPass(),state:'closed',workMode:'task',leaseRevision:4});
      const retiredArgs={...completion,clientRequestId:retiredPass.writerRetirementReceiptId};
      try{
        await assert.rejects(withAssistantEncryptedMaterial({args:{...retiredArgs,workspaceId:randomUUID()}},
          ()=>assert.fail('foreign material dispatched'),{withProfile}),{code:'ASSISTANT_WORKSPACE_PROFILE_DENIED'});
        await assert.rejects(withAssistantEncryptedMaterial({args:{...retiredArgs,acceptedRunId:randomUUID()}},
          ()=>assert.fail('foreign Run dispatched'),{withProfile}),{code:'ASSISTANT_CAPABILITY_UNAVAILABLE'});
        const confirmed=await withAssistantEncryptedMaterial({args:retiredArgs},confirmMaterial,{withProfile});
        assert.equal(confirmed.state,'confirmed');assert.equal(completionCalls,2);
      }finally{f.changePass(f.pass);f.client.readTaskPass=readOriginalPass;}
    }
    // A named archive remains independently readable; refusal of task evidence
    // cannot delete, rewrite or prohibit the accepted related-context save.
    const inspect=()=>common.withWorkspaceExecutionProfile(f.profile,()=>common.inspectAcceptedWorkspace(f.identity.origin,{workspace:descriptor.workspaceId}));
    let inspection;
    if(fixture==='task'){
      // Simulate local Git and decryption outliving the first request. The
      // recheck must use the same managed envelope reader and live scope.
      const readSnapshot=globalThis.fetch,now=performance.now.bind(performance);
      let elapsed=0,snapshotReads=0;
      const clock=t.mock.method(performance,'now',()=>now()+elapsed);
      globalThis.fetch=async(url,options)=>{
        const response=await readSnapshot(url,options);
        if(new URL(url).pathname.endsWith('/read-snapshot')&&++snapshotReads===1)elapsed=61_000;
        return response;
      };
      try{
        inspection=await inspect();
        assert.equal(snapshotReads,2);
      }finally{globalThis.fetch=readSnapshot;clock.mock.restore();}
    }else inspection=await inspect();
    await common.validateAcceptedAssistantWorkState({inspection,assistantId:f.identity.assistantId,workspaceHead:selectedHead,previousHead:selectedHead});
    await assert.rejects(common.validateAcceptedAssistantWorkState({inspection,assistantId:f.identity.assistantId,workspaceHead:selectedHead,previousHead:head}),
      'old accepted head without this assistant state cannot attest noChange');
    await assert.rejects(withAssistantEncryptedMaterial({args:{...completion,encryptedMaterialWitness:{}}},()=>assert.fail('model witness must not be sent')));
    // Revoke during a fresh ciphertext read, after a previously legitimate
    // cache has been removed. Local materialization cannot publish success.
    mode='late-close';
    const file=path.join(directory,'result.md');if(process.platform!=='win32')await fs.chmod(file,0o600);
    await fs.writeFile(file,'tampered');await assert.rejects(run());
    stage('done');console.log('ASSISTANT_ENCRYPTED_INSPECTION_VERIFIED');
  }finally{globalThis.fetch=savedFetch;}
});

test('encrypted local Workspace arguments reuse the SAME payload signature and HPKE codecs without publishing a field',async()=>{
  const {sealAssistantWorkspaceArguments,openAssistantWorkspaceArguments}=await import('../host-runtime/scripts/trelio-assistant-transport.mjs');
  const f=await workspaceProfileFixture();
  const device=await f.profile.resolveCompanyEncryptionDevice({origin:f.identity.origin,companyId:f.pass.companyId});
  const pair=await webcrypto.subtle.generateKey({name:'ECDH',namedCurve:'P-256'},true,['deriveBits']);
  const publicEncryptionJwk=await webcrypto.subtle.exportKey('jwk',pair.publicKey),privateJwk=await webcrypto.subtle.exportKey('jwk',pair.privateKey);
  const cryptoDeviceId=randomUUID(),scopeId=randomUUID();
  const companyEncryption={device,runtime:{state:'encrypted',accessState:'ready',company:{id:f.pass.companyId},
    viewer:{userId:f.identity.assistantId},device:{id:cryptoDeviceId,fingerprint:device.fingerprint},
    scope:{id:scopeId,epoch:1,publicEncryptionJwk},
    envelope:{recipientType:'agent_device',recipientId:cryptoDeviceId,scopeId,scopeEpoch:1}},
    scopePrivateEncryptionKey:{privateKey:pair.privateKey,privateJwk}};
  const binding={operation:'checkpoint',runId:randomUUID(),workspaceId:randomUUID(),fencingToken:3,
    assistantUserId:f.identity.assistantId,deviceId:f.identity.deviceId,companyId:f.pass.companyId,taskId:f.pass.taskId,passId:f.pass.passId};
  const parameters={type:'draft',summary:'SYNTHETIC_PRIVATE_CHECKPOINT',evidence:['SYNTHETIC_PRIVATE_EVIDENCE']};
  const sealed=await sealAssistantWorkspaceArguments({binding,parameters,companyEncryption});
  assert.equal(JSON.stringify(sealed).includes(parameters.summary),false);
  assert.equal(JSON.stringify(sealed).includes(parameters.evidence[0]),false);
  assert.deepEqual(await openAssistantWorkspaceArguments({binding,sealed,companyEncryption}),parameters);
  // Different key ordering is the same binding; a changed pass/Run/action or
  // native fencing token is not. No raw value is carried by a refusal.
  const reordered=Object.fromEntries(Object.entries(binding).reverse());
  assert.deepEqual(await openAssistantWorkspaceArguments({binding:reordered,sealed,companyEncryption}),parameters);
  for(const changed of [{...binding,passId:randomUUID()},{...binding,runId:randomUUID()},
    {...binding,operation:'finish'},{...binding,fencingToken:4}])
    await assert.rejects(openAssistantWorkspaceArguments({binding:changed,sealed,companyEncryption}));
  for(const mutate of [value=>value.payload.signature='invalid',value=>value.payload.ciphertextSha256='0'.repeat(64),
    value=>value.payload.aad.companyId=randomUUID(),value=>value.payload.writerDeviceId=randomUUID(),
    value=>value.payload.unreviewed='extra']){
    const changed=structuredClone(sealed);mutate(changed);
    await assert.rejects(openAssistantWorkspaceArguments({binding,sealed:changed,companyEncryption}));
  }
  await assert.rejects(sealAssistantWorkspaceArguments({binding,parameters,
    companyEncryption:{...companyEncryption,runtime:{...companyEncryption.runtime,viewer:{userId:randomUUID()}}}}));
  await assert.rejects(sealAssistantWorkspaceArguments({binding,parameters:{summary:'x'.repeat(1024*1024+1)},companyEncryption}));
});

for(const profileKind of ['ordinary','retiredReconcile','retiredScheduled']) test(`encrypted lifecycle restores prose only inside the same ${profileKind} pass`,async()=>{
  const {withAssistantEncryptedWorkspaceArguments}=await import('../host-runtime/scripts/trelio-assistant-entry.mjs');
  const {canonicalJson}=await import('../host-runtime/scripts/trelio-company-encryption.mjs');
  const retiredReconcile={passId:randomUUID(),writerRetirementReceiptId:randomUUID(),expectedLeaseRevision:2};
  const retiredScheduled={writerRetirementReceiptId:retiredReconcile.writerRetirementReceiptId,dueAt:Date.now()};
  const passLinks=profileKind==='ordinary'?{}:profileKind==='retiredReconcile'?{retiredReconcile}:{retiredReconcile,retiredScheduled};
  const f=await workspaceProfileFixture({workspaceRun:true,passLinks});
  const managed=await f.profile.resolveCompanyEncryptionDevice({origin:f.identity.origin,companyId:f.pass.companyId});
  const pair=await webcrypto.subtle.generateKey({name:'ECDH',namedCurve:'P-256'},true,['deriveBits']);
  const publicJwk=await webcrypto.subtle.exportKey('jwk',pair.publicKey),privateJwk=await webcrypto.subtle.exportKey('jwk',pair.privateKey);
  const cryptoDeviceId=randomUUID(),scopeId=randomUUID(),company={id:f.pass.companyId,slug:'encrypted',name:'Synthetic'};
  const aad={suite:'trelio-e2ee-v1',companyId:company.id,scopeId,scopeEpoch:1,recipientType:'agent_device',recipientId:cryptoDeviceId};
  const hpke=await hpkeSeal({recipientPublicEncryptionJwk:managed.publicEncryptionJwk,
    plaintext:Buffer.from(JSON.stringify({suite:'trelio-e2ee-v1',version:1,scopePrivateEncryptionJwk:privateJwk})),aad});
  const envelope={id:randomUUID(),...aad,hpkeEnc:hpke.enc,ciphertext:hpke.ciphertext,aad};
  const previous=globalThis.fetch;let remoteCalls=0,mode='valid';
  const json=value=>new Response(JSON.stringify(value),{headers:{'content-type':'application/json'}});
  globalThis.fetch=async url=>{
    url=new URL(url);
    if(url.pathname.endsWith('/bridge-routing'))return json({schemaVersion:1,company,encryptionState:'encrypted',encryptedDataPlaneOrigin:'https://e2ee.trelio.ru'});
    if(url.pathname.endsWith('/encryption/runtime')){
      const found=url.searchParams.has('fingerprint');
      return json({state:'encrypted',suite:'trelio-e2ee-v1',company,viewer:{userId:f.identity.assistantId},accessState:found?'ready':'device_required',
        device:found?{id:cryptoDeviceId,fingerprint:managed.fingerprint}:null,scope:found?{id:scopeId,epoch:1,publicEncryptionJwk:publicJwk}:null,envelope:found?envelope:null});
    }
    assert.equal(url.origin,'https://e2ee.trelio.ru');
    assert.equal(url.pathname,`/api/digital-assistants/runtime/workspace/workspaces/${f.runIdentity.workspaceId}/runs/${f.runIdentity.runId}`);
    return json({schemaVersion:1,context:{run:{id:f.runIdentity.runId,workspaceId:f.runIdentity.workspaceId,status:'running',fencingToken:3}},encryptedPayloads:[]});
  };
  const scope={companyId:f.pass.companyId,taskId:f.pass.taskId,passId:f.pass.passId,assistantUserId:f.identity.assistantId,deviceId:f.identity.deviceId,...passLinks};
  let echoedScope=scope;
  const args={schemaVersion:1,operation:'checkpoint',runIdentity:f.runIdentity,parameters:{type:'draft',summary:'SYNTHETIC_PRIVATE_SUMMARY'}};
  const options={withProfile:action=>withWorkspaceExecutionProfile(f.profile,()=>action({...f,prepareWorkspaceRun:f.profile.prepareWorkspaceRun}))};
  const send=async wire=>{
    remoteCalls++;assert.equal(JSON.stringify(wire).includes(args.parameters.summary),false);
    // Native schema parsing/JSON serialization may rebuild every object in a
    // different key order. Exercise that real boundary instead of echoing the
    // same in-memory fixture DTO and hiding an insertion-order comparison bug.
    const parameters=JSON.parse(canonicalJson(wire.parameters));
    assert.notEqual(JSON.stringify(parameters),JSON.stringify(wire.parameters));
    if(mode==='tamper')parameters.encryptedArguments.payload.signature='invalid';
    if(mode==='extra')parameters.extra='SYNTHETIC_UNEXPECTED_FIELD';
    return {content:[{type:'text',text:'opaque native plan'}],structuredContent:{prepared:true,scope:JSON.parse(canonicalJson(echoedScope)),
      encryptedLifecycle:{schemaVersion:1,companyId:company.id,companySlug:company.slug,requestOrigin:'https://e2ee.trelio.ru',workspaceId:f.runIdentity.workspaceId},
      localAction:{schemaVersion:1,operation:wire.operation,runIdentity:wire.runIdentity,parameters}}};
  };
  try{
    const call=(input=args)=>withAssistantEncryptedWorkspaceArguments({name:'continue_assistant_workspace_action',args:input},send,options);
    const result=await call();
    assert.deepEqual(result.structuredContent.localAction.parameters,args.parameters);
    for(const operation of ['pause','finish']){
      const parameters={summary:args.parameters.summary,evidence:['Synthetic evidence'],nextAction:'Continue the existing task',
        ...(operation==='pause'?{questions:['Synthetic question']}:{taskOutcome:'no_status_change'})};
      const restored=await call({...args,operation,parameters});
      assert.deepEqual(restored.structuredContent.localAction.parameters,parameters);
      assert.deepEqual(restored.structuredContent.scope,scope);
    }
    const refused=[{...scope,taskId:randomUUID()},{...scope,foreign:true}];
    if(scope.retiredReconcile){
      const {retiredReconcile:removed,...missing}=scope;
      refused.push(missing,{...scope,retiredReconcile:{...removed,writerRetirementReceiptId:randomUUID()}});
    }else refused.push({...scope,retiredReconcile});
    if(scope.retiredScheduled){
      const {retiredScheduled:removed,...missing}=scope;
      refused.push(missing,{...scope,retiredScheduled:{...removed,dueAt:removed.dueAt+1}});
    }else refused.push({...scope,retiredScheduled});
    for(echoedScope of refused)await assert.rejects(call(),{code:'ASSISTANT_WORKSPACE_PLAN_INVALID'});
    echoedScope=scope;
    const beforeTampering=remoteCalls;
    mode='tamper';await assert.rejects(withAssistantEncryptedWorkspaceArguments({name:'continue_assistant_workspace_action',args},send,options));
    assert.equal(remoteCalls,beforeTampering+1,'one remote call per explicit request, no mutation retry');
    mode='extra';await assert.rejects(withAssistantEncryptedWorkspaceArguments({name:'continue_assistant_workspace_action',args},send,options));
    assert.equal(remoteCalls,beforeTampering+2,'ignoring object order never admits additional fields');
    f.close();await assert.rejects(withAssistantEncryptedWorkspaceArguments({name:'continue_assistant_workspace_action',args},send,options));
    assert.equal(remoteCalls,beforeTampering+2,'a closed pass refuses before remote company content I/O');
  }finally{globalThis.fetch=previous;}
});

test('common encryption refuses a managed profile without its own keys after native discovery and before a human unlock',async()=>{
  const original=globalThis.fetch;let requests=0,forms=0;
  globalThis.fetch=async()=>{requests++;return new Response(JSON.stringify({state:'encrypted',suite:'trelio-e2ee-v1',
    company:{id:randomUUID(),slug:'synthetic'},viewer:{userId:randomUUID()}}),{headers:{'content-type':'application/json'}});};
  try{
    const profile={requireToken:async()=>({}),prepareRequest:async({origin,pathname,options})=>({url:new URL(pathname,origin),headers:new Headers(),options})};
    await withWorkspaceExecutionProfile(profile,()=>assert.rejects(ensureCompanyEncryptionContext({
      origin:'https://assistant.test',token:{},company:{slug:'synthetic'},
      collectEncryptionKey:async()=>{forms++;throw new Error('human form must not open');},
    }),error=>error.code==='ASSISTANT_WORKSPACE_PROFILE_DENIED'));
    assert.equal(requests,1);assert.equal(forms,0);
  }finally{globalThis.fetch=original;}
});

test('assistant profile reuses the native HTTP engine with private auth and one-use operation proofs',async()=>{
  const f=await workspaceProfileFixture(), originalFetch=globalThis.fetch, seen=[];
  globalThis.fetch=async(url,options)=>{
    seen.push({url,options});return new Response('{}',{headers:{'content-type':'application/json'}});
  };
  try {
    await withWorkspaceExecutionProfile(f.profile,async()=>{
      const token=await nativeWorkspaceToken(f.identity.origin);
      assert.equal(typeof token,'object');assert.ok(!JSON.stringify(token).includes(f.credential));
      const route='/api/agent-workspaces/runs/'+randomUUID()+'/candidate';
      await nativeWorkspaceRequest(f.identity.origin,token,route,{method:'POST',body:'immutable bundle',
        headers:{authorization:'Bearer UNTRUSTED',cookie:'UNTRUSTED','x-trelio-assistant-pass':'UNTRUSTED','x-trelio-assistant-proof':'UNTRUSTED'}});
      await nativeWorkspaceRequest(f.identity.origin,token,route,{method:'POST',body:'immutable bundle'});
      const nonces=new Set();
      for(const {url,options} of seen){
        assert.equal(url.origin,f.identity.origin);assert.ok(url.pathname.startsWith('/api/digital-assistants/runtime/workspace/'));
        assert.equal(options.redirect,'error');assert.equal(options.credentials,'omit');assert.equal(options.body,'immutable bundle');
        assert.equal(options.headers.get('cookie'),null);
        assert.equal(options.headers.get('authorization'),'Bearer '+f.credential);
        assert.deepEqual(JSON.parse(options.headers.get('x-trelio-assistant-pass')),{companyId:f.pass.companyId,taskId:f.pass.taskId,passId:f.pass.passId});
        const proof=JSON.parse(options.headers.get('x-trelio-assistant-proof'));
        assert.equal(verify(null,Buffer.from(['trelio-runtime-proof-v1',proof.runtimeSessionId,'assistant_workspace_data_plane_candidate',proof.issuedAt,proof.nonce].join('\n')),
          f.keys.publicKey,Buffer.from(proof.signature,'base64url')),true);
        assert.ok(!JSON.stringify(proof).includes('privateKeyPkcs8'));nonces.add(proof.nonce);
      }
      assert.equal(nonces.size,2);assert.equal(f.contacts(),2);
      // Unknown routes/origins are refused before private access and HTTP.
      await assert.rejects(nativeWorkspaceRequest('https://other.test',token,route),/ORIGIN_DENIED/);
      for(const bad of ['/api/agent-workspaces/runs/id/cancel','/api/agent-workspaces/bridge-pairings','/api/agent-workspaces/runs/../candidate']){
        await assert.rejects(nativeWorkspaceRequest(f.identity.origin,token,bad));
      }
      assert.equal(seen.length,2);assert.equal(f.contacts(),2);
      assert.throws(()=>withWorkspaceExecutionProfile({...f.profile},async()=>{}),/profile is unavailable/);
    });
    assert.equal(currentWorkspaceExecutionProfile(),null);
    // A parallel/sequential ordinary call retains its original native path
    // and synthetic human auth, rather than inheriting this device's profile.
    await nativeWorkspaceRequest(f.identity.origin,'synthetic-human','/api/agent-workspaces/bridge-compatibility');
    assert.equal(seen.at(-1).url.pathname,'/api/agent-workspaces/bridge-compatibility');
    assert.equal(seen.at(-1).options.headers.get('authorization'),'Bearer synthetic-human');
  } finally {globalThis.fetch=originalFetch;}
});

test('assistant Workspace request refuses ended sessions, rebind and closed passes before mutation; no retry',async()=>{
  const f=await workspaceProfileFixture(), originalFetch=globalThis.fetch;let calls=0;
  globalThis.fetch=async()=>{calls++;throw new Error('synthetic network failure');};
  const slot={origin:f.identity.origin,kind:'runtime',id:f.pass.passId};
  try {
    await withWorkspaceExecutionProfile(f.profile,async()=>{
      const token=await nativeWorkspaceToken(f.identity.origin), route='/api/agent-workspaces/runs/'+randomUUID()+'/heartbeat';
      await assert.rejects(nativeWorkspaceRequest(f.identity.origin,token,route,{method:'POST'}));
      assert.equal(calls,1,'an uncertain native mutation is not repeated');
      await f.store.put(slot,{...f.runtime,ended:true});
      await assert.rejects(nativeWorkspaceRequest(f.identity.origin,token,route,{method:'POST'}),/SESSION_REQUIRED/);
      assert.equal(calls,1);
      await f.store.put(slot,f.runtime);
      f.changeIdentity({...f.identity,deviceId:randomUUID()});
      await assert.rejects(nativeWorkspaceRequest(f.identity.origin,token,route,{method:'POST'}),/BINDING_CHANGED/);
      f.changeIdentity(f.identity);f.changePass({...f.pass,passId:randomUUID()});
      await assert.rejects(nativeWorkspaceRequest(f.identity.origin,token,route,{method:'POST'}),/BINDING_CHANGED/);
      f.changePass(f.pass);f.close();
      await assert.rejects(nativeWorkspaceRequest(f.identity.origin,token,route,{method:'POST'}),/REVIEW_REQUIRED/);
      assert.equal(calls,1);
    });
  }finally{globalThis.fetch=originalFetch;}
});


test('parallel human requests are isolated and expired child async resources cannot fall back to human auth',async()=>{
  const f=await workspaceProfileFixture(), originalFetch=globalThis.fetch,seen=[];let child;
  globalThis.fetch=async(url,options)=>{seen.push({url,authorization:options.headers.get('authorization')});return new Response('{}');};
  let release,entered;const barrier=new Promise(resolve=>{release=resolve;}), ready=new Promise(resolve=>{entered=resolve;});
  try{
    const pending=withWorkspaceExecutionProfile(f.profile,async()=>{
      child=new AsyncResource('assistant-workspace-fixture');entered();await barrier;
      const token=await nativeWorkspaceToken(f.identity.origin);
      await nativeWorkspaceRequest(f.identity.origin,token,'/api/agent-workspaces/bridge-compatibility');
    });
    await ready;
    await nativeWorkspaceRequest(f.identity.origin,'synthetic-human','/api/agent-workspaces/bridge-compatibility');
    release();await pending;
    assert.equal(seen[0].url.pathname,'/api/agent-workspaces/bridge-compatibility');
    assert.equal(seen[0].authorization,'Bearer synthetic-human');
    assert.ok(seen[1].url.pathname.startsWith('/api/digital-assistants/runtime/workspace/'));
    assert.throws(()=>child.runInAsyncScope(()=>currentWorkspaceExecutionProfile()),/profile is unavailable/);
    assert.equal(currentWorkspaceExecutionProfile(),null);
  }finally{release();child?.emitDestroy();globalThis.fetch=originalFetch;}
});


test('assistant protected bootstrap specializes human-only clauses and never reads the human unfiled vault',async()=>{
  const common=await import('../host-runtime/scripts/trelio-workspace.mjs');
  const {readUnfiledResponseContext}=await import('../host-runtime/scripts/trelio-unfiled-context.mjs');
  const human=common.buildAgentWorkspaceRuntimeAgentsMarkdown();
  assert.equal(human,common.AGENT_WORKSPACE_RUNTIME_AGENTS_MARKDOWN);
  const assistant=common.buildAgentWorkspaceRuntimeAgentsMarkdown('WORKSPACE_CONTEXT.md',{assistant:true});
  for (const template of [human,assistant]) {
    assert.doesNotMatch(template,/по умолчанию отвечай по-русски/iu);
    assert.match(template,/выбранном пользователем языке.*беседы с человеком.*языке аккаунта из закреплённых правил/u);
  }
  assert.ok(assistant.includes('continue_assistant_workspace_action'));assert.ok(assistant.includes('complete_assistant_pass'));
  assert.ok(!assistant.includes('through `continue_trelio_workspace_action`'));
  assert.ok(!assistant.includes('`get_task_review_context`'));
  assert.ok(assistant.includes('pinned agent-instructions.md and user-profile.md'));
  assert.ok(assistant.includes('use_assistant_workspace_files'));
  const profile={kind:'digital_assistant',requireToken:async()=>({}),prepareRequest:async()=>assert.fail('queue attempted HTTP')};
  const result=await common.withWorkspaceExecutionProfile(profile,()=>readUnfiledResponseContext('https://trelio.ru','fixture',{bridge:{
    currentWorkspaceExecutionProfile:common.currentWorkspaceExecutionProfile,
    readExistingBridgeSessionToken:async()=>assert.fail('assistant attempted human vault'),
  }}));
  assert.equal(result,undefined);
});


test('live assistant schema projection hides hook-owned required fields without copying domain validators',async()=>{
  const {assistantModelInputSchema}=await import('../host-runtime/scripts/trelio-assistant-transport.mjs');
  const wire={type:'object',additionalProperties:false,required:['clientRequestId','taskPass'],properties:{
    clientRequestId:{type:'string',format:'uuid'},taskPass:{type:'object',required:['passId'],properties:{passId:{type:'string'}}},
    runtimeSessionProof:{type:'object'},parameters:{type:'object',properties:{summary:{type:'string',maxLength:16000}}},
  }};
  const snapshot=structuredClone(wire),model=assistantModelInputSchema(wire);
  assert.deepEqual(model.required,['clientRequestId']);assert.deepEqual(Object.keys(model.properties),['clientRequestId','parameters']);
  assert.deepEqual(model.properties.parameters,wire.properties.parameters);assert.equal(model.additionalProperties,false);
  assert.deepEqual(wire,snapshot,'the current backend schema remains the exact validation authority');
});


test('accepted cache resolver isolates actual assistant/device/task identity and refuses changed binding',async()=>{
  const {resolveWorkspaceInspectionDirectory}=await import('../host-runtime/scripts/trelio-workspace.mjs');
  const f=await workspaceProfileFixture(),g=await workspaceProfileFixture(),config=path.join(os.tmpdir(),'synthetic-config');
  const first=await f.profile.resolveInspectionDirectory(config);
  const {assistantTaskStorageDirectory}=await import('../host-runtime/scripts/trelio-assistant-transport.mjs');
  assert.equal(first,path.join(assistantTaskStorageDirectory(config,{...f.identity,companyId:f.pass.companyId,taskId:f.pass.taskId}),'inspections'));
  assert.notEqual(first,await g.profile.resolveInspectionDirectory(config));
  const human=await resolveWorkspaceInspectionDirectory();
  await withWorkspaceExecutionProfile(f.profile,async()=>assert.notEqual(await resolveWorkspaceInspectionDirectory(),human));
  await assert.rejects(withWorkspaceExecutionProfile({kind:'digital_assistant',requireToken:async()=>{},prepareRequest:async()=>{}},
    resolveWorkspaceInspectionDirectory),error=>error.code==='ASSISTANT_WORKSPACE_PROFILE_DENIED');
  f.changeIdentity({...f.identity,deviceId:randomUUID()});
  await assert.rejects(f.profile.resolveInspectionDirectory(config),error=>error.code==='ASSISTANT_WORKSPACE_BINDING_CHANGED');
});


test('accepted read is exposed as read-only while continuation remains a guarded write boundary',()=>{
  assert.ok(ASSISTANT_MCP_READ_TOOLS.includes('prepare_assistant_workspace_read'));
  assert.ok(!ASSISTANT_MCP_READ_TOOLS.includes('continue_assistant_workspace_action'));
});


test('owner dialogue tools use live backend schemas and poll projection keeps only a validated question UUID', async () => {
  const {ASSISTANT_MCP_READ_TOOLS,ASSISTANT_MCP_TOOLS}=await import('../host-runtime/scripts/trelio-assistant-transport.mjs');
  assert.ok(ASSISTANT_MCP_READ_TOOLS.includes('get_assistant_owner_question'));
  assert.ok(ASSISTANT_MCP_TOOLS.includes('ask_assistant_owner'));
  assert.ok(!ASSISTANT_MCP_READ_TOOLS.includes('ask_assistant_owner'));
  assert.ok(ASSISTANT_MCP_TOOLS.includes('request_assistant_action'));
  assert.ok(!ASSISTANT_MCP_READ_TOOLS.includes('request_assistant_action'));
  const origin='https://assistant.test',assistantId=randomUUID(),deviceId=randomUUID(),companyId=randomUUID(),questionId=randomUUID();
  const store=memoryStore();await store.put({origin,kind:'device',id:assistantId},{assistantId,deviceId,credential:`tda_${'a'.repeat(43)}`,expiresAt:10000});
  const event={id:randomUUID(),revision:'1',taskId:randomUUID(),wake:true,bindingId:randomUUID(),bindingRevision:0,taskState:'accepted',ownerQuestionId:questionId};
  const client=createAssistantDeviceClient({origin,assistantId,deviceId,store,now:()=>100,http:async()=>({events:[{...event,answerText:'PRIVATE ANSWER'}],nextCursor:'1',hasMore:false})});
  assert.deepEqual((await client.poll(companyId)).events,[event]);
  event.ownerQuestionId='PRIVATE QUESTION';await assert.rejects(client.poll(companyId));
});

test('own-profile discovery preserves the legacy intake pair and uses its bounded native view for a genuine task origin',async()=>{
  const origin='https://assistant.test',assistantId=randomUUID(),deviceId=randomUUID(),store=memoryStore();
  await store.put({origin,kind:'device',id:assistantId},{assistantId,deviceId,credential:`tda_${'p'.repeat(43)}`,expiresAt:10000});
  let available=false,active={kind:'task'},calls=0;
  const native=name=>({name,description:`Native ${name}`,inputSchema:{type:'object',properties:{},additionalProperties:true}});
  const client=createAssistantMcpClient({origin,assistantId,deviceId,store,now:()=>100,readActivePass:async()=>active,
    withWorkspaceArguments:(input,send)=>send(input.args),httpRequest:async input=>{
      const profile=input.config.headers['x-trelio-assistant-capability-profile']??'task';
      const reply=result=>({sessionId:`profile-${profile}`,message:{jsonrpc:'2.0',id:input.payload?.id,result}});
      if(input.method==='DELETE'||input.payload.method==='notifications/initialized')return reply({});
      if(input.payload.method==='initialize')return reply({protocolVersion:'2025-06-18'});
      if(input.payload.method==='tools/list')return reply({tools:[native('get_assistant_status'),...(profile==='source_intake'
        ?[native('get_assistant_intake_context'),native('resolve_assistant_intake'),...(available?[native('request_assistant_profile_update')]:[])]
        :profile==='company_context'?['search','fetch','get_trelio_tool_contract'].map(native):[native('get_task')])]});
      assert.equal(profile,'source_intake','schema and native call use the SAME narrow presentation, without another task schema copy');
      assert.equal(input.payload.params.name,'request_assistant_profile_update');calls++;
      return reply({content:[],structuredContent:{state:'pending',questionId:randomUUID()}});
    }});
  assert.ok(!(await client.listTools()).some(tool=>tool.name==='request_assistant_profile_update'),'old backends remain supported without an invented definition');
  available=true;
  assert.equal((await client.listTools()).filter(tool=>tool.name==='request_assistant_profile_update').length,1);
  const draft={instructionsMarkdown:'Own rule',expectedRevisionId:null,changeSummary:'Own change',reason:'Personal preference',clientRequestId:randomUUID()};
  assert.equal((await client.callTool('request_assistant_profile_update',draft)).structuredContent.state,'pending');
  active={kind:'source_intake',intakeKind:'route_existing'};
  await assert.rejects(client.callTool('request_assistant_profile_update',draft),{code:'ASSISTANT_CAPABILITY_UNAVAILABLE'});
  assert.equal(calls,1,'triage never dispatches a profile mutation');
});


test('compact task storage binds every identity without a long concatenated cwd',async()=>{
  const {assistantTaskStorageDirectory}=await import('../host-runtime/scripts/trelio-assistant-transport.mjs');
  const config=path.join(os.tmpdir(),'synthetic-config'),scope={origin:'https://trelio.ru',assistantId:randomUUID(),deviceId:randomUUID(),companyId:randomUUID(),taskId:randomUUID()};
  const root=assistantTaskStorageDirectory(config,scope);
  assert.equal(path.relative(config,root).split(path.sep).at(-1).length,64);
  for(const key of ['assistantId','deviceId','companyId','taskId'])assert.notEqual(root,assistantTaskStorageDirectory(config,{...scope,[key]:randomUUID()}));
  assert.notEqual(root,assistantTaskStorageDirectory(config,{...scope,origin:'https://other.example'}));
  assert.equal(root,assistantTaskStorageDirectory(config,{...scope,assistantId:scope.assistantId.toUpperCase()}));
});

// The same private local attachment primitive serves both actor profiles. The
// fixture replaces only HTTP/auth plumbing, never filesystem publication/ACL.
test('assistant original file uses fixed binary delivery, exact digest and native private local storage', async () => {
  const fs=await import('node:fs/promises'),{createHash}=await import('node:crypto');
  const common=await import('../host-runtime/scripts/trelio-workspace.mjs');
  const attachments=await import('../host-runtime/scripts/trelio-local-attachments.mjs');
  const {materializeAssistantAttachment}=await import('../host-runtime/scripts/trelio-assistant-transport.mjs');
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'assistant-original-file-'));
  const bytes=Buffer.from('Exact original bytes\n'),attachmentId=randomUUID(),taskId=randomUUID();
  const descriptor={schemaVersion:1,delivery:'assistant-local-file',taskId,attachmentId,originalName:'../../private.txt',mimeType:'text/plain',
    sizeBytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex'),revision:'b'.repeat(64)};
  let requests=0,publications=0,profile=true,body=bytes,headers={};
  const http={...common,currentWorkspaceExecutionProfile:()=>profile?{kind:'digital_assistant'}:null,
    requireToken:async()=>Object.freeze({}),request:async(origin,_token,pathname,options)=>{
      requests++;assert.equal(origin,'https://assistant.test');
      assert.equal(pathname,`/api/agent-workspaces/scopes/task/${taskId}/attachments/${attachmentId}?revision=${descriptor.revision}`);
      assert.equal(options.maximumErrorResponseBytes,16*1024);
      return new Response(body,{headers:{'content-type':'application/octet-stream','content-length':String(bytes.length),
        'x-trelio-attachment-sha256':descriptor.sha256,'x-trelio-attachment-revision':descriptor.revision,...headers}});
    }};
  const local={...attachments,materializeLocalAttachment:async value=>{publications++;return attachments.materializeLocalAttachment({...value,root});}};
  const input={result:{structuredContent:descriptor,content:[{type:'text',text:'REMOTE_PRIVATE_BYTES_NEVER_FORWARD'}]},
    attachmentId,origin:'https://assistant.test',common:http,attachments:local};
  try{
    const result=await materializeAssistantAttachment(input),file=result.structuredContent;
    assert.equal(file.delivery,'local-file');assert.equal(file.sha256,descriptor.sha256);
    assert.deepEqual(await fs.readFile(file.localFilePath),bytes);
    assert.ok(file.localFilePath.startsWith(root+path.sep));assert.equal(path.basename(file.localFilePath),'attachment.txt');
    if(process.platform!=='win32')assert.equal((await fs.stat(file.localFilePath)).mode&0o777,0o600);
    assert.doesNotMatch(JSON.stringify(result),/REMOTE_PRIVATE_BYTES_NEVER_FORWARD|dataBase64|downloadUrl/);
    assert.equal(publications,1);
    // A wrong/short body or dishonest response metadata never creates a file.
    for(const wrong of [Buffer.from('wrong bytes'),bytes.subarray(0,1)]){
      body=wrong;await assert.rejects(materializeAssistantAttachment(input),/SOURCE_CHANGED/);
    }
    body=bytes;headers={'content-length':'999999999'};
    await assert.rejects(materializeAssistantAttachment(input),/SOURCE_CHANGED/);headers={};
    profile=false;const before=requests;await assert.rejects(materializeAssistantAttachment(input),/PROFILE_DENIED/);
    assert.equal(requests,before,'no active device profile cannot select the human vault');profile=true;
    for(const changes of [{downloadUrl:'https://untrusted.test/file'},{sizeBytes:attachments.LOCAL_ATTACHMENT_MAX_BYTES+1},{attachmentId:randomUUID()}]){
      await assert.rejects(materializeAssistantAttachment({...input,result:{...input.result,structuredContent:{...descriptor,...changes}}}),/DESCRIPTOR_INVALID/);
    }
    assert.equal(publications,1);
  }finally{await fs.rm(root,{recursive:true,force:true});}
});

test('plain company original Workspace file composes actual production MCP callback and common downloader without human keys',async()=>{
  if(process.env.TRELIO_ASSISTANT_PLAIN_FILE_FIXTURE!=='1'){
    const root=await fs.mkdtemp(path.join(os.tmpdir(),'assistant-plain-file-process-'));
    const {execFile}=await import('node:child_process'),{promisify}=await import('node:util'),{fileURLToPath}=await import('node:url');
    const childEnv={...process.env,HOME:root,USERPROFILE:root,LOCALAPPDATA:path.join(root,'AppData','Local'),
      TRELIO_WORKSPACE_DISABLE_KEYCHAIN:'1',TRELIO_ASSISTANT_PLAIN_FILE_FIXTURE:'1'};delete childEnv.NODE_TEST_CONTEXT;
    try{const result=await promisify(execFile)(process.execPath,['--test','--test-name-pattern','plain company original Workspace file',fileURLToPath(import.meta.url)],
      {env:childEnv,timeout:30000,maxBuffer:1024*1024});assert.match(result.stdout,/ASSISTANT_PLAIN_SOURCE_FILE_VERIFIED/);
    }catch(error){throw new Error(String(error.stdout??'').split('\n').filter(line=>/error:|code:|not ok|Expected|actual|expected/.test(line)).slice(0,15).join('\n')||'Plain source file child failed');}
    finally{await fs.rm(root,{recursive:true,force:true});}return;
  }
  const common=await import('../host-runtime/scripts/trelio-workspace.mjs');
  const {materializeProductionAssistantCompanyFile}=await import('../host-runtime/scripts/trelio-assistant-entry.mjs');
  const f=await workspaceProfileFixture(),workspaceId=randomUUID(),workspaceHead='b'.repeat(40),filePath='sources/original.pdf';
  const bytes=Buffer.from('PLAIN_ORIGINAL_SOURCE_BYTES\0'),rulesMarkdown='Synthetic shared platform rule',rulesId=randomUUID(),
    rulesSha=createHash('sha256').update(rulesMarkdown).digest('hex');
  let mode='plain',stale=false,late=false,fileReads=0,sourceProfiles=0;const requests=[];
  f.client.companies=async()=>[{companyId:f.pass.companyId,encryptionState:mode}];
  const original=globalThis.fetch;
  globalThis.fetch=async(url,options)=>{
    url=new URL(url);requests.push(url.pathname);assert.equal(options.headers.get('authorization'),`Bearer ${f.credential}`);
    assert.equal(options.headers.get('cookie'),null);const json=value=>new Response(JSON.stringify(value),{headers:{'content-type':'application/json'}});
    if(url.pathname.endsWith('/bridge-compatibility'))return json({supported:true,agentRules:{status:options.headers.get('x-trelio-agent-rules-sha256')===rulesSha?'current':'update_required',
      revisionId:rulesId,version:1,sha256:rulesSha,rulesMarkdown}});
    if(url.pathname.endsWith('/read-snapshot'))return json({company:{id:f.pass.companyId,slug:'synthetic'},workspace:{id:workspaceId,acceptedHead:stale?'a'.repeat(40):workspaceHead},
      agentInstructionsSnapshot:{compiledMarkdown:'SOURCE_READ_AUTHORITY'},userProfileSnapshot:null});
    assert.equal(url.pathname,`/api/digital-assistants/runtime/workspace/workspaces/${workspaceId}/file`);
    assert.equal(url.searchParams.get('head'),workspaceHead);assert.equal(url.searchParams.get('path'),filePath);fileReads++;
    if(late)f.close();return new Response(bytes,{headers:{'x-trelio-accepted-head':workspaceHead,'content-type':'application/pdf'}});
  };
  const withProfile=async(action,options={})=>{
    const profile=options.sourceWorkspaceFile?await createAssistantWorkspaceProfile({identity:f.identity,host:f.host,client:f.client,store:f.store,
      sourceWorkspaceFile:options.sourceWorkspaceFile,lockDirectory:os.tmpdir(),lock:(_file,callback)=>callback()}):f.profile;
    if(options.sourceWorkspaceFile)sourceProfiles++;
    return withWorkspaceExecutionProfile(profile,()=>action({identity:f.identity,readCompanyContentMode:profile.readCompanyContentMode,
      assertPlainSourceFileRead:profile.assertPlainSourceFileRead}));
  };
  try{
    const args={workspaceId,workspaceHead,filePath,delivery:'local-file'};
    const nativeResult={content:[],structuredContent:{delivery:'local-file',bridge:{action:{arguments:{schemaVersion:1,operation:'download_file',
      parameters:{workspaceId,workspaceHead,filePath}}}}}};
    const read=(result=nativeResult)=>materializeProductionAssistantCompanyFile({identity:f.identity,result,arguments:args,withProfile});
    const result=await read();
    assert.deepEqual(await fs.readFile(result.structuredContent.localFilePath),bytes);assert.equal(sourceProfiles,1);assert.equal(fileReads,1);
    assert.equal(result.structuredContent.agentInstructionsSnapshot.compiledMarkdown,'SOURCE_READ_AUTHORITY');
    assert.equal(requests.some(value=>value.includes('/encryption/')||value.includes('/payloads/resolve')),false,'plain source never discovers human keys');
    assert.deepEqual(await f.host.readActivePass(),f.pass);
    await assert.rejects(read({...nativeResult,structuredContent:{...nativeResult.structuredContent,bridge:{action:{arguments:{schemaVersion:1,operation:'download_file',parameters:{workspaceId:randomUUID(),workspaceHead,filePath}}}}}}),{code:'ASSISTANT_MCP_INVALID_RESPONSE'});
    stale=true;await assert.rejects(read(),/WORKSPACE_OUTDATED/);assert.equal(fileReads,1);stale=false;
    late=true;await assert.rejects(read(),/PASS_REVIEW_REQUIRED/);
    console.log('ASSISTANT_PLAIN_SOURCE_FILE_VERIFIED');
  }finally{globalThis.fetch=original;f.close();}
});

test('company registry slot reuses the fixed private-file profile and refuses sibling, mode and late-pass changes',async()=>{
  const common=await import('../host-runtime/scripts/trelio-workspace.mjs'),attachments=await import('../host-runtime/scripts/trelio-local-attachments.mjs');
  const {materializeAssistantAttachment}=await import('../host-runtime/scripts/trelio-assistant-transport.mjs');
  const f=await workspaceProfileFixture(),root=await fs.mkdtemp(path.join(os.tmpdir(),'assistant-registry-file-'));
  let mode='plain',late=false,requests=0,publications=0;
  f.client.companies=async()=>[{companyId:f.pass.companyId,encryptionState:mode}];
  const selection={registryId:randomUUID(),rowId:randomUUID(),expectedRowRevision:3,columnKey:'documents',documentIndex:0};
  const bytes=Buffer.from('PUBLISHED_ONE_FILE_CANARY'),descriptor={schemaVersion:1,delivery:'assistant-registry-local-file',companyId:f.pass.companyId,
    companySlug:'synthetic',...selection,originalName:'published.txt',mimeType:'text/plain',sizeBytes:bytes.length,
    sha256:createHash('sha256').update(bytes).digest('hex'),revision:'b'.repeat(64)};
  const profile=await createAssistantWorkspaceProfile({identity:f.identity,host:f.host,client:f.client,store:f.store,
    sourceRegistryDocument:descriptor,lockDirectory:root,lock:(_file,action)=>action()});
  const original=globalThis.fetch;
  globalThis.fetch=async(url,options)=>{
    requests++;url=new URL(url);assert.equal(url.origin,f.identity.origin);
    assert.equal(url.pathname,`/api/digital-assistants/runtime/workspace/company-context/synthetic/registry-documents/${selection.registryId}/${selection.rowId}/documents/0`);
    assert.equal(url.searchParams.get('rowRevision'),'3');assert.equal(url.searchParams.get('revision'),descriptor.revision);
    assert.equal(JSON.parse(options.headers.get('x-trelio-assistant-pass')).taskId,f.pass.taskId);
    if(late)f.close();
    return new Response(bytes,{headers:{'content-type':'application/octet-stream','content-length':String(bytes.length),
      'x-trelio-attachment-sha256':descriptor.sha256,'x-trelio-attachment-revision':descriptor.revision}});
  };
  const local={...attachments,materializeLocalAttachment:async input=>{publications++;return attachments.materializeLocalAttachment({...input,root});}};
  const run=(changes={})=>withWorkspaceExecutionProfile(profile,()=>materializeAssistantAttachment({origin:f.identity.origin,
    result:{content:[],structuredContent:{...descriptor,...changes}},registryDocument:selection,common,attachments:local,
    assertCurrent:()=>profile.assertCompanyContextCurrent()}));
  try{
    const result=await run();assert.deepEqual(await fs.readFile(result.structuredContent.localFilePath),bytes);assert.equal(publications,1);
    for(const change of [{rowId:randomUUID()},{documentIndex:1},{workspaceId:randomUUID()},{downloadUrl:'https://foreign.test'}])await assert.rejects(run(change));
    const token=await profile.requireToken(f.identity.origin),before=requests;
    await assert.rejects(profile.prepareRequest({origin:f.identity.origin,token,
      pathname:`/api/agent-workspaces/workspaces/${randomUUID()}/read-snapshot`,options:{},buildHeaders:()=>({})}),/ORIGIN_DENIED/);
    mode='encrypted';await assert.rejects(run(),/ENCRYPTED_CONTENT_REQUIRED/);assert.equal(requests,before);mode='plain';
    late=true;await assert.rejects(run(),/PASS_REVIEW_REQUIRED/);assert.equal(publications,1);
  }finally{globalThis.fetch=original;f.close();await fs.rm(root,{recursive:true,force:true});}
});

test('knowledge-page original uses the fixed plain source profile and common private file writer',async()=>{
  const common=await import('../host-runtime/scripts/trelio-workspace.mjs'),attachments=await import('../host-runtime/scripts/trelio-local-attachments.mjs');
  const {materializeAssistantAttachment}=await import('../host-runtime/scripts/trelio-assistant-transport.mjs');
  const f=await workspaceProfileFixture(),root=await fs.mkdtemp(path.join(os.tmpdir(),'assistant-knowledge-file-'));
  f.client.companies=async()=>[{companyId:f.pass.companyId,encryptionState:'plain'}];
  const selection={pageId:randomUUID(),attachmentId:randomUUID()},bytes=Buffer.from('KNOWLEDGE_PLAIN_ORIGINAL');
  const descriptor={schemaVersion:1,delivery:'assistant-knowledge-local-file',companyId:f.pass.companyId,companySlug:'synthetic',
    knowledgePageId:selection.pageId,attachmentId:selection.attachmentId,originalName:'knowledge.txt',mimeType:'text/plain',sizeBytes:bytes.length,
    sha256:createHash('sha256').update(bytes).digest('hex'),revision:'c'.repeat(64)};
  const profile=await createAssistantWorkspaceProfile({identity:f.identity,host:f.host,client:f.client,store:f.store,
    sourceAttachment:descriptor,lockDirectory:root,lock:(_file,action)=>action()});
  const original=globalThis.fetch;let reads=0;
  globalThis.fetch=async(url,options)=>{reads++;url=new URL(url);
    assert.equal(url.pathname,`/api/digital-assistants/runtime/workspace/company-context/synthetic/knowledge-pages/${selection.pageId}/attachments/${selection.attachmentId}`);
    assert.equal(JSON.parse(options.headers.get('x-trelio-assistant-pass')).taskId,f.pass.taskId);
    return new Response(bytes,{headers:{'content-type':'application/octet-stream','content-length':String(bytes.length),
      'x-trelio-attachment-sha256':descriptor.sha256,'x-trelio-attachment-revision':descriptor.revision}});};
  const run=knowledgeAttachment=>withWorkspaceExecutionProfile(profile,()=>materializeAssistantAttachment({origin:f.identity.origin,
    result:{content:[],structuredContent:descriptor},attachmentId:selection.attachmentId,knowledgeAttachment,common,
    attachments:{...attachments,materializeLocalAttachment:input=>attachments.materializeLocalAttachment({...input,root})},
    assertCurrent:()=>profile.assertCompanyContextCurrent()}));
  try{const result=await run(selection);assert.deepEqual(await fs.readFile(result.structuredContent.localFilePath),bytes);
    await assert.rejects(run({...selection,pageId:randomUUID()}));assert.equal(reads,1);
    assert.deepEqual(await f.host.readActivePass(),f.pass);
  }finally{globalThis.fetch=original;f.close();await fs.rm(root,{recursive:true,force:true});}
});

test('encrypted original attachment reuses genuine managed HPKE and SAME local-file delivery for both native AAD namespaces',async()=>{
  const common=await import('../host-runtime/scripts/trelio-workspace.mjs');
  const attachments=await import('../host-runtime/scripts/trelio-local-attachments.mjs');
  const {materializeAssistantAttachment}=await import('../host-runtime/scripts/trelio-assistant-transport.mjs');
  const f=await workspaceProfileFixture({encryptedAttachment:true}),scopeId=randomUUID(),cryptoDeviceId=randomUUID();
  // Enrollment is NOT performed by download: this memory store represents an
  // already enrolled managed device, independently from its native recipient.
  const managed=await f.profile.resolveCompanyEncryptionDevice({origin:f.identity.origin,companyId:f.pass.companyId});
  const pair=await webcrypto.subtle.generateKey({name:'ECDH',namedCurve:'P-256'},true,['deriveBits']);
  const publicJwk=await webcrypto.subtle.exportKey('jwk',pair.publicKey),privateJwk=await webcrypto.subtle.exportKey('jwk',pair.privateKey);
  const envelopeAad={suite:'trelio-e2ee-v1',companyId:f.pass.companyId,scopeId,scopeEpoch:1,recipientType:'agent_device',recipientId:cryptoDeviceId};
  const sealed=await hpkeSeal({recipientPublicEncryptionJwk:managed.publicEncryptionJwk,
    plaintext:Buffer.from(JSON.stringify({suite:'trelio-e2ee-v1',version:1,scopePrivateEncryptionJwk:privateJwk})),aad:envelopeAad});
  const envelope={id:randomUUID(),...envelopeAad,hpkeEnc:sealed.enc,ciphertext:sealed.ciphertext,aad:envelopeAad};
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'assistant-encrypted-original-')),source=path.join(root,'source.txt');
  const secret=Buffer.from('PRIVATE_ORIGINAL_ATTACHMENT_CANARY');await fs.writeFile(source,secret,{mode:0o600});
  const savedFetch=globalThis.fetch;let selected,body,mode='valid',downloads=0,writes=0;
  const materializer={...attachments,materializeLocalAttachment:async input=>{writes++;return attachments.materializeLocalAttachment({...input,root:path.join(root,'downloads')});}};
  globalThis.fetch=async(url,options)=>{
    url=new URL(url);assert.equal(options.headers.get('authorization'),`Bearer ${f.credential}`);
    assert.equal(options.headers.get('cookie'),null);assert.equal(options.redirect,'error');
    const json=value=>new Response(JSON.stringify(value),{headers:{'content-type':'application/json'}});
    if(url.pathname==='/api/digital-assistants/runtime/encryption/runtime'){
      assert.equal(url.origin,f.identity.origin);assert.equal(options.headers.get('x-trelio-assistant-encryption-device'),null);
      const found=url.searchParams.has('fingerprint');
      return json({state:'encrypted',suite:'trelio-e2ee-v1',company:{id:f.pass.companyId,slug:'encrypted',name:'Synthetic'},viewer:{userId:f.identity.assistantId},
        accessState:found?'ready':'device_required',device:found?{id:cryptoDeviceId,fingerprint:managed.fingerprint}:null,
        scope:found?{id:scopeId,epoch:mode==='epoch'?2:1,publicEncryptionJwk:publicJwk}:null,envelope:found?envelope:null});
    }
    assert.equal(url.origin,'https://e2ee.trelio.ru');assert.equal(url.pathname,selected.knowledgePageId?`/api/digital-assistants/runtime/workspace/company-context/encrypted/knowledge-pages/${selected.knowledgePageId}/attachments/${selected.attachmentId}`:`/api/digital-assistants/runtime/workspace/scopes/task/${selected.taskId}/attachments/${selected.attachmentId}`);
    assert.equal(url.searchParams.get('revision'),selected.revision);assert.equal(options.headers.get('x-trelio-assistant-encryption-device'),cryptoDeviceId);
    downloads++;if(mode==='late-close')f.close();
    return new Response(body,{headers:{'content-length':String(body.length),'content-type':'application/octet-stream',
      'x-trelio-attachment-sha256':selected.sha256,'x-trelio-attachment-revision':selected.revision}});
  };
  try{
    for(const entityType of ['file.task_attachments','agent_workspace_browser_file','file.company_page_attachments']){
      const attachmentId=randomUUID(),aad={suite:'trelio-e2ee-v1',companyId:f.pass.companyId,scopeId,scopeEpoch:1,entityType,entityId:randomUUID(),entityRevision:1,schemaVersion:1,purpose:'file'};
      const target=path.join(root,`${attachmentId}.cipher`);
      await encryptFileToCompanyContainer({sourcePath:source,destinationPath:target,scopePublicEncryptionJwk:publicJwk,aad,originalName:'../../PRIVATE_NAME_CANARY.txt',mimeType:'text/plain'});
      body=await fs.readFile(target);selected={schemaVersion:2,delivery:'assistant-encrypted-local-file',companyId:f.pass.companyId,companySlug:'encrypted',
        requestOrigin:'https://e2ee.trelio.ru',...(entityType==='file.company_page_attachments'?{knowledgePageId:randomUUID()}:{taskId:entityType==='agent_workspace_browser_file'?randomUUID():f.pass.taskId}),attachmentId,sizeBytes:body.length,sha256:createHash('sha256').update(body).digest('hex'),revision:'a'.repeat(64),aad};
      // A fresh download profile cannot silently switch its selected source.
      const profile=await createAssistantWorkspaceProfile({identity:f.identity,host:f.host,client:f.client,store:f.store,
        ...(selected.taskId!==f.pass.taskId?{sourceAttachment:selected}:{}),lockDirectory:root,lock:(_file,action)=>action()});
      const run=changes=>withWorkspaceExecutionProfile(profile,()=>materializeAssistantAttachment({origin:f.identity.origin,attachmentId,
        result:{structuredContent:{...selected,...changes},content:[{type:'text',text:'REMOTE_UNTRUSTED_CANARY'}]},common,attachments:materializer,
        ...(selected.knowledgePageId?{knowledgeAttachment:{pageId:selected.knowledgePageId,attachmentId}}:{}),
        prepareEncryptedRead:value=>profile.prepareAttachmentRead(value)}));
      assert.equal(body.includes(secret),false);assert.doesNotMatch(JSON.stringify(selected),/PRIVATE_NAME|PRIVATE_ORIGINAL/);
      const result=await run(),output=result.structuredContent;
      assert.equal(output.delivery,'local-file');assert.deepEqual(await fs.readFile(output.localFilePath),secret);
      assert.equal(output.originalName,'../../PRIVATE_NAME_CANARY.txt');assert.equal(output.mimeType,'text/plain');
      if(selected.taskId!==f.pass.taskId){
        await assert.rejects(f.profile.prepareAttachmentRead(selected),{code:'ASSISTANT_WORKSPACE_BINDING_CHANGED'});
        assert.deepEqual(await f.host.readActivePass(),f.pass,'source file never changes writable task authority');
      }
      assert.doesNotMatch(JSON.stringify(result.content),/REMOTE_UNTRUSTED/);
      for(const key of ['aad','requestOrigin','companySlug','dataBase64','downloadUrl'])assert.equal(Object.hasOwn(output,key),false);
      const before=downloads,publications=writes;
      await assert.rejects(run({aad:{...aad,entityId:randomUUID()}}));assert.equal(writes,publications);
      for(const change of [{unreviewed:'PRIVATE'},{requestOrigin:'https://evil.test'},{aad:{...aad,unknown:'PRIVATE'}},{sizeBytes:26*1024*1024}])await assert.rejects(run(change));
      assert.equal(downloads,before,'invalid descriptors do not perform binary I/O');
      const unrelatedAad={...selected,aad:{...aad,entityId:randomUUID()}};
      const other=await createAssistantWorkspaceProfile({identity:f.identity,host:f.host,client:f.client,store:f.store,
        ...(selected.taskId!==f.pass.taskId?{sourceAttachment:unrelatedAad}:{}),lockDirectory:root,lock:(_file,action)=>action()});
      await assert.rejects(withWorkspaceExecutionProfile(other,()=>materializeAssistantAttachment({origin:f.identity.origin,attachmentId,
        result:{structuredContent:unrelatedAad,content:[]},common,attachments:materializer,
        ...(selected.knowledgePageId?{knowledgeAttachment:{pageId:selected.knowledgePageId,attachmentId}}:{}),prepareEncryptedRead:value=>other.prepareAttachmentRead(value)})),/SOURCE_CHANGED/);
      assert.equal(writes,publications,'a valid digest and ready scope do not admit a different native-selected full header AAD');
      const originalBody=body;body=Buffer.from(body);body[body.length-1]^=1;await assert.rejects(run(),/SOURCE_CHANGED/);body=originalBody;
      assert.equal(writes,publications);mode='epoch';await assert.rejects(run());mode='valid';assert.equal(writes,publications);
      if(entityType==='file.company_page_attachments'){mode='late-close';await assert.rejects(run());assert.equal(writes,publications);}
    }
  }finally{globalThis.fetch=savedFetch;await fs.rm(root,{recursive:true,force:true});}
});

test('MCP original download is hidden without a trusted materializer and returns only its local result',async()=>{
  const origin='https://assistant.test',assistantId=randomUUID(),deviceId=randomUUID(),store=memoryStore();
  await store.put({origin,kind:'device',id:assistantId},{assistantId,deviceId,credential:`tda_${'d'.repeat(43)}`,expiresAt:1});
  let calls=0,materializations=0,failDownload=false;
  const httpRequest=async input=>{
    const response=result=>({sessionId:'fixture',message:{jsonrpc:'2.0',id:input.payload?.id,result}});
    if(input.method==='DELETE')return response({});
    if(input.payload.method==='initialize')return response({protocolVersion:'2025-06-18'});
    if(input.payload.method==='notifications/initialized')return response({});
    if(input.payload.method==='tools/list')return response({tools:['get_assistant_status','download_attachment'].map(name=>({
      name,description:'Live schema',inputSchema:{type:'object',properties:{attachmentId:{type:'string'},taskPass:{},runtimeSessionProof:{}}}}))});
    calls++;return response({content:[{type:'text',text:'REMOTE_FILE_PLAN'}],structuredContent:{attachmentId:input.payload.params.arguments.attachmentId}});
  };
  const base={origin,assistantId,deviceId,store,httpRequest};
  const closed=createAssistantMcpClient(base);
  assert.deepEqual((await closed.listTools()).map(tool=>tool.name),['get_assistant_status']);
  await assert.rejects(closed.callTool('download_attachment',{attachmentId:randomUUID()}),/CAPABILITY_UNAVAILABLE/);assert.equal(calls,0);
  const delivered={content:[{type:'text',text:'Private local file'}],structuredContent:{delivery:'local-file',localFilePath:'fixture-local-file'}};
  const client=createAssistantMcpClient({...base,materializeAttachment:async({result,attachmentId,signal})=>{
    materializations++;assert.equal(result.structuredContent.attachmentId,attachmentId);assert.ok(signal instanceof AbortSignal);
    if(failDownload)throw new AssistantTransportError('ASSISTANT_ATTACHMENT_SOURCE_CHANGED');return delivered;
  }});
  assert.equal((await client.listTools()).find(tool=>tool.name==='download_attachment').annotations.readOnlyHint,true);
  assert.deepEqual(await client.callTool('download_attachment',{attachmentId:randomUUID()}),delivered);
  failDownload=true;await assert.rejects(client.callTool('download_attachment',{attachmentId:randomUUID()}),/SOURCE_CHANGED/);
  assert.equal(calls,2);assert.equal(materializations,2,'uncertain binary read has no automatic replay');
});


test('source diagnostics are fixed device-only structural calls, strict before private I/O and without retries',async()=>{
  const origin='https://assistant.test',assistantId=randomUUID(),deviceId=randomUUID(),companyId=randomUUID(),sourceId=randomUUID();
  const store=memoryStore(),credential=`tda_${'h'.repeat(43)}`;let calls=0;
  await store.put({origin,kind:'device',id:assistantId},{assistantId,deviceId,credential,expiresAt:1});
  const valid={revision:0,sourceRevision:2,generation:0,code:'not_checked',lastCheckedAt:null};let output=valid;
  const bodies=[];
  const http=createAssistantHttp({origin,fetchImpl:async(url,options)=>{
    calls++;assert.equal(options.credentials,'omit');assert.equal(options.redirect,'error');assert.equal(options.cache,'no-store');
    assert.equal(options.headers.authorization,`Bearer ${credential}`);
    if(options.method==='GET'){
      assert.equal(url,`${origin}/api/digital-assistants/runtime/source-skills/health?companyId=${companyId}&sourceId=${sourceId}`);
      assert.equal(options.body,undefined);
    }else{assert.equal(url,`${origin}/api/digital-assistants/runtime/source-skills/health`);bodies.push(JSON.parse(options.body));}
    if(output instanceof Error)throw output;
    return new Response(JSON.stringify({...output,body:'PRIVATE_PROVIDER_BODY'}),{headers:{'content-type':'application/json'}});
  }});
  const client=createAssistantDeviceClient({origin,assistantId,deviceId,store,http});
  assert.deepEqual(await client.readSourceHealth(companyId,sourceId),valid);
  const input={companyId,sourceId,sourceRevision:2,expectedRevision:0,clientRequestId:randomUUID(),code:'ready'};
  output={...valid,revision:1,code:'ready',lastCheckedAt:'2026-01-01T00:00:00Z'};
  assert.deepEqual(await client.reportSourceHealth(input),output);assert.deepEqual(bodies,[input]);
  const acknowledgement={...input,phase:'acknowledgement',code:'acknowledgement_uncertain'};
  output={...output,code:'acknowledgement_uncertain'};
  assert.deepEqual(await client.reportSourceHealth(acknowledgement),output);
  assert.deepEqual(bodies[1],acknowledgement);
  assert.deepEqual(await client.reportSourceHealth(input),output,'healthy reading preserves native ACK diagnostic');
  output={...output,code:'read_failed'};
  assert.deepEqual(await client.reportSourceHealth({...acknowledgement,code:'ready'}),output,'ACK success preserves native read failure');
  const before=calls;
  for(const extra of [{message:'PRIVATE'},{cursor:'PRIVATE'},{code:'authenticated'},{sourceRevision:-1},
    {code:'acknowledgement_uncertain'},{phase:undefined},{phase:'provider'},{phase:'acknowledgement',code:'read_failed'}])
    await assert.rejects(client.reportSourceHealth({...input,...extra}),/INVALID_INPUT/);
  await assert.rejects(client.readSourceHealth('bad',sourceId),/INVALID_INPUT/);assert.equal(calls,before);
  for(output of [{...valid,code:'unknown'},{...valid,code:'ready'},{...valid,lastCheckedAt:'2026-01-01T00:00:00Z'},
    {...valid,sourceRevision:-1},{...valid,revision:NaN}])await assert.rejects(client.readSourceHealth(companyId,sourceId),/INVALID_RESPONSE/);
  output={...valid,revision:9,code:'ready',lastCheckedAt:'2026-01-01T00:00:00Z'};
  await assert.rejects(client.reportSourceHealth(input),/INVALID_RESPONSE/);
  const count=calls;output=new Error('PRIVATE_TRANSPORT');
  await assert.rejects(client.reportSourceHealth(input),error=>error.code==='ASSISTANT_TRANSPORT_UNAVAILABLE'&&!error.message.includes('PRIVATE'));
  assert.equal(calls,count+1,'unknown report outcome is never retried');
});

test('source routing uses fixed device HTTP and projects only exact requested opaque keys/current source generation',async()=>{
  const origin='https://assistant.test',assistantId=randomUUID(),deviceId=randomUUID(),companyId=randomUUID(),sourceId=randomUUID();
  const store=memoryStore(),credential=`tda_${'r'.repeat(43)}`;await store.put({origin,kind:'device',id:assistantId},{assistantId,deviceId,credential,expiresAt:1});
  const conversationKey=`telegram-conversation/v1.${'a'.repeat(64)}`;
  let input={companyId,sourceId,sourceRevision:3,conversationKeys:[conversationKey]};
  const route={id:randomUUID(),sourceId,sourceRevision:3,conversationKey,bindingId:randomUUID(),bindingRevision:2,taskId:randomUUID()};
  let output={schemaVersion:1,sourceId,sourceRevision:3,routes:[{...route,title:'PRIVATE_BODY'}]},calls=0;
  const http=createAssistantHttp({origin,fetchImpl:async(url,options)=>{
    calls++;assert.equal(url,`${origin}/api/digital-assistants/runtime/source-skills/routing`);
    assert.equal(options.method,'POST');assert.equal(options.credentials,'omit');assert.equal(options.redirect,'error');
    assert.equal(options.headers.authorization,`Bearer ${credential}`);assert.deepEqual(JSON.parse(options.body),input);
    if(output instanceof Error)throw output;
    return new Response(JSON.stringify(output),{status:200,headers:{'content-type':'application/json'}});
  }});
  const client=createAssistantDeviceClient({origin,assistantId,deviceId,store,http});
  assert.deepEqual(await client.sourceRoutes(input),[route]);
  input={companyId,sourceId,sourceRevision:3,routeIds:[route.id],settlementPassId:randomUUID()};
  assert.deepEqual(await client.sourceRoutes(input),[route],'retained pass UUID crosses only the existing exact routing reader');
  input={companyId,sourceId,sourceRevision:3,conversationKeys:[conversationKey]};
  const before=calls;
  for(const extra of [{messageId:'message:123:4'},{conversationKeys:['PRIVATE']},{conversationKeys:[conversationKey,conversationKey]},
    {conversationKeys:[]},{sourceRevision:-1},{companyId:'unknown'},
    {settlementPassId:randomUUID()},{routeIds:[route.id],conversationKeys:undefined,settlementPassId:'invalid'}])await assert.rejects(client.sourceRoutes({...input,...extra}),/INVALID_INPUT/);
  assert.equal(calls,before,'malformed routing never reaches credentials or HTTP');
  for(output of [{schemaVersion:2,sourceId,sourceRevision:3,routes:[route]},
    {schemaVersion:1,sourceId,sourceRevision:2,routes:[]},
    {schemaVersion:1,sourceId,sourceRevision:3,routes:[{...route,conversationKey:`telegram-conversation/v1.${'b'.repeat(64)}`}]},
    {schemaVersion:1,sourceId,sourceRevision:3,routes:[route,route]}])await assert.rejects(client.sourceRoutes(input),/INVALID_RESPONSE/);
  output=new Error('PRIVATE_HTTP');const count=calls;
  await assert.rejects(client.sourceRoutes(input),error=>error.code==='ASSISTANT_TRANSPORT_UNAVAILABLE'&&!error.message.includes('PRIVATE'));
  assert.equal(calls,count+1,'failed lookup is not retried or converted to an empty routing inventory');
});


test('private browser profile admits only its original grant and Run, signs fresh native proofs and isolates fallback storage',async()=>{
  const binding={grantId:randomUUID(),runId:randomUUID(),workspaceId:randomUUID()};
  const f=await workspaceProfileFixture({secretBrowserFill:binding});
  const token=await f.profile.requireToken(f.identity.origin),base=`/api/agent-secrets/checkout-grants/${binding.grantId}`;
  let privateReads=0;
  const get=f.store.get;f.store.get=async scope=>{privateReads++;return get(scope);};
  const buildHeaders=(_token,input)=>new Headers(input);
  const prepare=(pathname,options={},origin=f.identity.origin)=>f.profile.prepareRequest({origin,token,pathname,options,buildHeaders});
  for(const [pathname,options,origin] of [
    [`${base}/browser-fill-context?runId=${randomUUID()}`,{}],
    [`${base}/browser-fill-context?runId=${binding.runId}&runId=${binding.runId}`,{}],
    [`/api/agent-secrets/checkout-grants/${randomUUID()}/consume`,{method:'POST',body:JSON.stringify({runId:binding.runId})}],
    [`${base}/consume`,{method:'POST',body:JSON.stringify({runId:randomUUID()})}],
    [`${base}/consume`,{method:'POST',body:JSON.stringify({runId:binding.runId,value:'MUST_NOT_DELIVER'})}],
    [`${base}/consume?retry=1`,{method:'POST',body:JSON.stringify({runId:binding.runId})}],
    [`${base}/value`,{}],['/api/agent-secrets/generated-save-context',{}],
    [`${base}/consume`,{method:'POST',body:JSON.stringify({runId:binding.runId})},'https://other.test'],
  ])await assert.rejects(prepare(pathname,options,origin),/ORIGIN_DENIED/);
  assert.equal(privateReads,0,'an unknown Secret path/body/Run is denied before credential or signer I/O');
  const nonces=new Set();
  for(const [suffix,method,body,tool] of [
    [`/browser-fill-context?runId=${binding.runId}`,'GET',undefined,'assistant_secret_browser_context'],
    ['/consume','POST',{runId:binding.runId},'assistant_secret_browser_consume'],
    ['/browser-fill-outcome','POST',{runId:binding.runId,outcome:'succeeded'},'assistant_secret_browser_outcome'],
  ]){
    const result=await prepare(base+suffix,{method,...(body?{body:JSON.stringify(body)}:{}),headers:{cookie:'MUST_NOT_FORWARD',authorization:'Bearer HUMAN'}});
    assert.equal(result.url.origin,f.identity.origin);assert.equal(result.url.pathname,base+suffix.split('?')[0]);
    assert.equal(result.headers.get('authorization'),`Bearer ${f.credential}`);assert.equal(result.headers.get('cookie'),null);
    assert.deepEqual(JSON.parse(result.headers.get('x-trelio-assistant-pass')),{companyId:f.pass.companyId,taskId:f.pass.taskId,passId:f.pass.passId});
    const proof=JSON.parse(result.headers.get('x-trelio-assistant-proof'));
    assert.equal(verify(null,Buffer.from(['trelio-runtime-proof-v1',proof.runtimeSessionId,tool,proof.issuedAt,proof.nonce].join('\n')),
      f.keys.publicKey,Buffer.from(proof.signature,'base64url')),true);
    assert.ok(!nonces.has(proof.nonce));nonces.add(proof.nonce);
    assert.equal(result.options.credentials,'omit');assert.equal(result.options.redirect,'error');
  }
  const storage=await f.profile.resolveSecretBrowserStorage({configDirectory:os.tmpdir(),grantId:binding.grantId,runId:binding.runId});
  assert.ok(storage.profileDirectory.includes('secret-browser'));assert.ok(storage.profileDirectory.includes('digital-assistants'));
  assert.notEqual(storage.profileDirectory,path.join(os.tmpdir(),'secret-browser','profile'));
  await assert.rejects(f.profile.resolveSecretBrowserStorage({configDirectory:os.tmpdir(),grantId:randomUUID(),runId:binding.runId}));
  const ordinary=await workspaceProfileFixture();
  await assert.rejects(ordinary.profile.resolveSecretBrowserStorage({configDirectory:os.tmpdir(),...binding}));
  f.close();const before=privateReads;
  await assert.rejects(prepare(`${base}/consume`,{method:'POST',body:JSON.stringify({runId:binding.runId})}),/REVIEW_REQUIRED/);
  assert.equal(privateReads,before,'closed pass never reads the private device or signer');
});


test('company Secret metadata remains structural and rejects ignored holder prose before HTTP',async()=>{
  const {withAssistantCompanyContentArguments}=await import('../host-runtime/scripts/trelio-assistant-entry.mjs');
  let sends=0;
  const send=async args=>{sends++;return args;},withProfile=()=>assert.fail('structural list never opens keys or a browser');
  const sourceTaskId=randomUUID();
  const input={name:'continue_assistant_workspace_action',args:{schemaVersion:1,operation:'secret_list',parameters:{holder:'company',sourceTaskId,offset:0,limit:20}}};
  assert.deepEqual(await withAssistantCompanyContentArguments(input,send,{withProfile}),input.args);
  for(const parameters of [{holder:'other'}, {holder:'company',scopeId:randomUUID()}, {holder:'company',name:'COMPANY_SECRET_CANARY'},
    {holder:'company',sourceTaskId:'COMPANY_SECRET_CANARY'}, {sourceTaskId}, {holder:'company',limit:'20'}])await assert.rejects(withAssistantCompanyContentArguments({...input,args:{...input.args,parameters}},send,{withProfile}),
      {code:'ASSISTANT_ENCRYPTED_CONTENT_REQUIRED'});
  assert.equal(sends,1);
});

test('private signed authentication binds one grant, exact skill vector and fresh device proofs without human fallback',async()=>{
  const {buildTrelioWorkspaceActionInvocation}=await import('../host-runtime/scripts/trelio-local-context.mjs');
  let binding;
  const f=await workspaceProfileFixture({secretSkill:({pass,runtime})=>(binding={
    grantId:randomUUID(),runId:randomUUID(),workspaceId:randomUUID(),companySlug:'fixture',fieldKey:'password',environmentVariable:'TRELIO_SERVICE_PASSWORD',
    skill:{companyId:pass.companyId,skillId:'synthetic-private',releaseId:randomUUID(),
      runtimeSessionId:runtime.state.runtimeSessionId,arguments:['login']},
  })});
  const nativeEncryption=await f.profile.prepareRequest({origin:f.identity.origin,token:await f.profile.requireToken(f.identity.origin),
    pathname:'/api/agent-workspaces/encryption/runtime?companySlug=fixture',options:{},buildHeaders:()=>new Headers()});
  assert.equal(nativeEncryption.url.pathname,'/api/digital-assistants/runtime/encryption/runtime');
  for(const query of ['companySlug=foreign','companySlug=fixture&fingerprint=forged','companySlug=fixture&companySlug=fixture'])
    await assert.rejects(f.profile.prepareRequest({origin:f.identity.origin,token:await f.profile.requireToken(f.identity.origin),
      pathname:'/api/agent-workspaces/encryption/runtime?'+query,options:{},buildHeaders:()=>new Headers()}));
  const expected=buildTrelioWorkspaceActionInvocation({schemaVersion:1,operation:'skill_run',parameters:binding.skill});
  const commandArguments=['trelio-workspace',...expected.argumentsList];
  assert.deepEqual(await f.profile.authorizePrivateSkillCheckout({grantId:binding.grantId,runId:binding.runId,commandArguments}),
    {fieldKey:'password',environmentVariable:'TRELIO_SERVICE_PASSWORD'});
  for(const change of [{grantId:randomUUID()},{runId:randomUUID()},{commandArguments:['powershell','-Command','write-output']},
    {commandArguments:[...commandArguments,'--export']}])
    await assert.rejects(f.profile.authorizePrivateSkillCheckout({grantId:binding.grantId,runId:binding.runId,commandArguments,...change}));
  const token=await f.profile.requireToken(f.identity.origin),base=`/api/agent-secrets/checkout-grants/${binding.grantId}`;
  let reads=0;const get=f.store.get;f.store.get=async input=>{reads++;return get(input);};
  const prepare=(pathname,options={})=>f.profile.prepareRequest({origin:f.identity.origin,token,pathname,options,buildHeaders:(_token,input)=>new Headers(input)});
  for(const [pathname,options] of [
    [`${base}/browser-fill-context?runId=${binding.runId}`,{}],
    [`${base}/browser-fill-context?runId=${binding.runId}&purpose=signed_skill&purpose=signed_skill`,{}],
    [`${base}/consume`,{method:'POST',body:JSON.stringify({runId:binding.runId})}],
    [`${base}/consume`,{method:'POST',body:JSON.stringify({runId:binding.runId,purpose:'signed_skill',ownerApproved:true})}],
    [`${base}/browser-fill-outcome`,{method:'POST',body:JSON.stringify({runId:binding.runId,purpose:'signed_skill'})}],
    ['/api/agent-skills/runtime/setup-secret',{method:'POST',body:'{}'}],
  ])await assert.rejects(prepare(pathname,options));
  assert.equal(reads,0,'unsupported fields/routes fail before signer/credential reads');
  const nonces=new Set();
  for(const [pathname,options,tool] of [
    [`${base}/browser-fill-context?runId=${binding.runId}&purpose=signed_skill`,{},'assistant_secret_skill_context'],
    [`${base}/consume`,{method:'POST',body:JSON.stringify({runId:binding.runId,purpose:'signed_skill'})},'assistant_secret_skill_consume'],
    ['/api/agent-skills/runtime/resolve',{method:'POST',body:JSON.stringify({companyId:binding.skill.companyId,
      skillId:binding.skill.skillId,expectedReleaseId:binding.skill.releaseId})},'assistant-skill:resolve'],
  ]){
    const selected=await prepare(pathname,{...options,headers:{authorization:'Bearer HUMAN',cookie:'HUMAN',
      'x-trelio-assistant-secret-checkout':'FORGED'}});
    const proof=JSON.parse(selected.headers.get('x-trelio-assistant-proof'));
    assert.equal(verify(null,Buffer.from(['trelio-runtime-proof-v1',proof.runtimeSessionId,tool,proof.issuedAt,proof.nonce].join('\n')),
      f.keys.publicKey,Buffer.from(proof.signature,'base64url')),true);
    assert.ok(!nonces.has(proof.nonce));nonces.add(proof.nonce);
    assert.equal(selected.headers.get('authorization'),`Bearer ${f.credential}`);assert.equal(selected.headers.get('cookie'),null);
    assert.equal(selected.headers.get('x-trelio-assistant-secret-checkout'),tool==='assistant-skill:resolve'
      ? JSON.stringify({grantId:binding.grantId,runId:binding.runId}) : null);
  }
  const old=reads;
  await assert.rejects(prepare('/api/agent-skills/runtime/resolve',{method:'POST',body:JSON.stringify({
    companyId:binding.skill.companyId,skillId:'another-skill',expectedReleaseId:binding.skill.releaseId})}));
  assert.equal(reads,old);
  const ordinary=await workspaceProfileFixture();
  await assert.rejects(ordinary.profile.authorizePrivateSkillCheckout({grantId:binding.grantId,runId:binding.runId,commandArguments}));
  const ordinaryToken=await ordinary.profile.requireToken(ordinary.identity.origin);
  const unbound=await ordinary.profile.prepareRequest({origin:ordinary.identity.origin,token:ordinaryToken,
    pathname:'/api/agent-skills/runtime/resolve',options:{method:'POST',body:JSON.stringify({companyId:ordinary.pass.companyId}),
      headers:{'x-trelio-assistant-secret-checkout':'FORGED'}},buildHeaders:(_token,input)=>new Headers(input)});
  assert.equal(unbound.headers.get('x-trelio-assistant-secret-checkout'),null);
  f.close();
  await assert.rejects(f.profile.authorizePrivateSkillCheckout({grantId:binding.grantId,runId:binding.runId,commandArguments}),/REVIEW_REQUIRED/);
});

test('private generation composes native sealed preflight, SAME protected key/password engine and one write without value output',async()=>{
  const common=await import('../host-runtime/scripts/trelio-workspace.mjs');
  const {handleAssistantGeneratedPrivateSecret}=await import('../host-runtime/scripts/trelio-secret-generate.mjs');
  const input={runId:randomUUID(),clientRequestId:randomUUID(),ownerDecisionId:randomUUID(),expectedTaskUpdatedAt:new Date().toISOString()};
  const descriptor={...input,workspaceId:randomUUID()},f=await workspaceProfileFixture({secretGeneration:descriptor});
  const scope={assistantUserId:f.identity.assistantId,deviceId:f.identity.deviceId,companyId:f.pass.companyId,taskId:f.pass.taskId};
  const fields=[{key:'password',label:'Password',type:'password',required:true}];
  const prepared={schemaVersion:1,completed:false,...scope,runId:input.runId,secretId:input.clientRequestId,fields,
    generatedFields:[{key:'password',generator:'password',length:32}]};
  const safe={created:true,secret:{id:input.clientRequestId,scopeType:'assistant',currentVersion:1,hasValue:true}};
  let mode='pending',writes=0,keys=0,committed=false,original=null;
  const prior=globalThis.fetch;
  globalThis.fetch=async(url,options)=>{
    url=new URL(url);assert.equal(options.headers.get('authorization')===`Bearer ${f.credential}`,true);
    const proof=JSON.parse(options.headers.get('x-trelio-assistant-proof'));
    const json=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json'}});
    if(options.method===undefined||options.method==='GET'){
      assert.equal(verify(null,Buffer.from(['trelio-runtime-proof-v1',proof.runtimeSessionId,'assistant_secret_generate_context',proof.issuedAt,proof.nonce].join('\n')),f.keys.publicKey,Buffer.from(proof.signature,'base64url')),true);
      if(mode==='pending')return json({code:'ASSISTANT_OWNER_DECISION_REQUIRED'},403);
      if(committed)return json({completed:true,receipt:{...safe,values:'MUST_NOT_OUTPUT'}});
      if(mode==='foreign')return json({...prepared,companyId:randomUUID()});
      if(mode==='revoked')f.close();
      return json(prepared);
    }
    assert.equal(options.method,'PUT');assert.equal(verify(null,Buffer.from(['trelio-runtime-proof-v1',proof.runtimeSessionId,'assistant_secret_generate_write',proof.issuedAt,proof.nonce].join('\n')),f.keys.publicKey,Buffer.from(proof.signature,'base64url')),true);writes++;
    const body=JSON.parse(options.body);
    assert.equal(body.expectedCurrentVersion,0);assert.equal(body.clientRequestId,input.clientRequestId);
    assert.equal(Object.keys(body.values).join(','),'password');assert.equal(body.values.password.length,32);
    assert.equal(/^[a-f0-9]{64}$/u.test(body.requestFingerprint),true);
    if(original)assert.equal(JSON.stringify(original)===JSON.stringify(body),true,'same native intent derives the same bytes');
    original=body;
    if(mode==='uncertain'){committed=true;throw new Error('Synthetic lost native response');}
    return json({...safe,requestFingerprint:'MUST_NOT_OUTPUT',secret:{...safe.secret,values:'MUST_NOT_OUTPUT'}});
  };
  const invoke=()=>withWorkspaceExecutionProfile(f.profile,async()=>handleAssistantGeneratedPrivateSecret({
    origin:f.identity.origin,input,scope,token:await common.requireToken(f.identity.origin),
    withGenerationKey:action=>{keys++;return f.profile.withSecretGenerationKey(action);}}));
  try{
    await assert.rejects(invoke());assert.equal(keys,0);assert.equal(writes,0);
    mode='foreign';await assert.rejects(invoke());assert.equal(keys,0);assert.equal(writes,0);
    mode='valid';assert.deepEqual(await invoke(),safe);assert.equal(keys,1);assert.equal(writes,1);
    assert.deepEqual(await invoke(),safe);assert.equal(writes,2,'separate explicit invocation, no hidden retry');
    mode='uncertain';await assert.rejects(invoke());assert.equal(writes,3);
    const before=keys;assert.deepEqual(await invoke(),safe);assert.equal(keys,before,'committed read-back precedes deriving material');assert.equal(writes,3);
    committed=false;mode='revoked';await assert.rejects(invoke());assert.equal(writes,3,'revoked pass cannot reach value write');
  }finally{globalThis.fetch=prior;}
  const missing=await workspaceProfileFixture();
  await assert.rejects(missing.profile.withSecretGenerationKey(()=>assert.fail('key leaked without native plan')));
});

test('stable native intake metadata survives cached task chats while execution keeps the active pass view',async()=>{
 const origin='https://view.test',assistantId=randomUUID(),deviceId=randomUUID(),store=memoryStore(),credential=`tda_${'v'.repeat(43)}`;
 await store.put({origin,kind:'device',id:assistantId},{assistantId,deviceId,credential,expiresAt:1});
 const route={decision:'route_existing',taskId:randomUUID(),clientRequestId:randomUUID()};
 const resolverSchema={type:'object',required:['decision','clientRequestId','intakePass','runtimeSessionProof'],additionalProperties:false,
   properties:{decision:{type:'string',enum:['route_existing','reply_owner']},taskId:{type:'string',format:'uuid'},
     clientRequestId:{type:'string',format:'uuid'},intakePass:{},runtimeSessionProof:{},
     routes:{type:'array',items:{type:'object'},minItems:1},ignoredEventIds:{type:'array',items:{type:'string'}},
     unsubscribeEventIds:{type:'array',items:{type:'string'}}}};
 const batchFields=['routes','ignoredEventIds','unsubscribeEventIds'];
 let active={kind:'source_intake'},calls=0;const views=[];
 const client=createAssistantMcpClient({origin,assistantId,deviceId,store,readActivePass:async()=>active,httpRequest:async input=>{
  views.push(input.config.headers['x-trelio-assistant-capability-profile']??'task');
  const response=result=>({sessionId:'view-fixture',message:{jsonrpc:'2.0',id:input.payload?.id,result}});
  if(input.method==='DELETE'||input.payload.method==='notifications/initialized')return response({});
  if(input.payload.method==='initialize')return response({protocolVersion:'2025-06-18'});
  if(input.payload.method==='tools/list')return response({tools:(input.config.headers['x-trelio-assistant-capability-profile']==='source_intake'
   ?['get_assistant_status','get_assistant_intake_context','resolve_assistant_intake']:['get_assistant_status','get_task'])
    .map(name=>({name,description:'Native bounded view',inputSchema:name==='resolve_assistant_intake'?resolverSchema
      :{type:'object',properties:{intakePass:{},runtimeSessionProof:{}}}}))});
  assert.deepEqual(input.payload.params.arguments,route,'the live native call receives the unchanged single-task decision');
  calls++;return response({content:[],structuredContent:{}});
 }});
 const expected=['get_assistant_status','get_task','get_assistant_intake_context','resolve_assistant_intake'];
 const resolverProperties=tools=>tools.find(tool=>tool.name==='resolve_assistant_intake').inputSchema.properties;
 const ownerCatalogue=await client.listTools();
 assert.deepEqual(ownerCatalogue.map(tool=>tool.name),expected);
 assert.deepEqual([...new Set(views)],['company_context','source_intake']);
 assert.deepEqual(Object.keys(resolverProperties(ownerCatalogue)),['decision','taskId','clientRequestId']);
 assert.deepEqual(resolverProperties(ownerCatalogue).taskId,resolverSchema.properties.taskId);
 await assert.rejects(client.callTool('create_task',{}),/CAPABILITY_UNAVAILABLE/);assert.equal(calls,0);
 await client.callTool('resolve_assistant_intake',route);assert.equal(calls,1);
 active={kind:'source_intake',intakeKind:'route_existing'};
 const triageCatalogue=await client.listTools();
 assert.ok(batchFields.every(field=>Object.hasOwn(resolverProperties(triageCatalogue),field)));
 active=null;views.length=0;
 const cachedCatalogue=await client.listTools();assert.deepEqual(cachedCatalogue.map(tool=>tool.name),expected);
 assert.ok(batchFields.every(field=>Object.hasOwn(resolverProperties(cachedCatalogue),field)));
 assert.deepEqual([...new Set(views)],['task','source_intake','company_context']);
 active={kind:'task'};await assert.rejects(client.callTool('resolve_assistant_intake',{}),/CAPABILITY_UNAVAILABLE/);
});


test('outgoing review is optional native metadata and stays content-free for both origins', async () => {
  const {withAssistantCompanyContentArguments}=await import('../host-runtime/scripts/trelio-assistant-entry.mjs');
  const origin='https://review.test',assistantId=randomUUID(),deviceId=randomUUID(),store=memoryStore();
  await store.put({origin,kind:'device',id:assistantId},{assistantId,deviceId,credential:`tda_${'r'.repeat(43)}`,expiresAt:1});
  const name='review_outgoing_message',proof={runtimeSessionProof:{},taskPass:{}},calls=[];
  let active={kind:'task'},offered=false;
  const client=createAssistantMcpClient({origin,assistantId,deviceId,store,readActivePass:async()=>active,
    withWorkspaceArguments:(input,send)=>withAssistantCompanyContentArguments(input,send,{
      withProfile:()=>assert.fail('static prompt never loads company content mode'),
    }),
    httpRequest:async input=>{
      const view=input.config.headers['x-trelio-assistant-capability-profile']??'task';
      const response=result=>({sessionId:'review-fixture',message:{jsonrpc:'2.0',id:input.payload?.id,result}});
      if(input.method==='DELETE'||input.payload.method==='notifications/initialized')return response({});
      if(input.payload.method==='initialize')return response({protocolVersion:'2025-06-18'});
      if(input.payload.method==='tools/list'){
        const names=view==='source_intake'?['get_assistant_status','get_assistant_intake_context','resolve_assistant_intake',
          ...(offered?[name]:[])]:['get_assistant_status'];
        return response({tools:names.map(tool=>({name:tool,description:'Native metadata',inputSchema:{
          type:'object',properties:{},additionalProperties:false}}))});
      }
      calls.push({view,...input.payload.params});
      return response({content:[{type:'text',text:'Use your current draft'}]});
    },
  });
  assert.ok(!(await client.listTools()).some(tool=>tool.name===name),'no fabricated tool on older backends');
  offered=true;
  const definition=(await client.listTools()).find(tool=>tool.name===name);
  assert.equal(definition?.annotations.readOnlyHint,true);
  assert.deepEqual(Object.keys(definition.inputSchema.properties??{}),[]);
  await client.callTool(name,proof);
  active={kind:'source_intake'};
  await client.callTool(name,{runtimeSessionProof:{},intakePass:{}});
  await assert.rejects(client.callTool(name,{draft:'PRIVATE_DRAFT'}),/ASSISTANT_MCP_INPUT_INVALID/u);
  await assert.rejects(withAssistantCompanyContentArguments({name,args:{recipient:'PRIVATE_RECIPIENT'}},
    ()=>assert.fail('text reached HTTP')),/ASSISTANT_MCP_INPUT_INVALID/u);
  assert.deepEqual(calls,Array.from({length:2},()=>({view:'source_intake',name,arguments:{}})));
  active={kind:'source_intake',intakeKind:'route_existing'};
  await assert.rejects(client.callTool(name,{}),/ASSISTANT_CAPABILITY_UNAVAILABLE/u);
  assert.equal(calls.length,2);
});

test('stable task plus native intake catalogue stays within the unchanged 64KiB budget without truncating business metadata',async()=>{
 const origin='https://catalogue.test',assistantId=randomUUID(),deviceId=randomUUID(),store=memoryStore();
 await store.put({origin,kind:'device',id:assistantId},{assistantId,deviceId,credential:`tda_${'c'.repeat(43)}`,expiresAt:1});
 const {ASSISTANT_MCP_TOOLS}=await import('../host-runtime/scripts/trelio-assistant-transport.mjs');
 const excluded=['get_assistant_intake_context','resolve_assistant_intake','connect_remote_agent_skill','doctor_remote_agent_skill',
  'call_remote_agent_skill_tool','download_attachment','download_registry_document','download_knowledge_base_attachment','get_trelio_tool_contract'];
 const names=ASSISTANT_MCP_TOOLS.filter(n=>!excluded.includes(n)).slice(0,35);
 const schema={$schema:'http://json-schema.org/draft-07/schema#',type:'object',properties:{title:{type:'string',maxLength:4096},
  nested:{type:'object',properties:{runtimeSessionProof:{const:'BUSINESS_FIELD'}}}},required:['title'],additionalProperties:false};
 const native=name=>({name,description:'',inputSchema:structuredClone(schema)});
 const normal=names.map(native),intake=['get_assistant_intake_context','resolve_assistant_intake'].map(native);
 // Fill only the native descriptions, leaving every schema and real property
 // intact. The two native sessions separately fit their original limits.
 let size=Buffer.byteLength(JSON.stringify([...normal,...intake].map(t=>({...t,annotations:{readOnlyHint:false,
  destructiveHint:false,idempotentHint:false,openWorldHint:false}}))));
 const padding=Math.floor((67000-size)/(normal.length+intake.length));
 for(const tool of [...normal,...intake])tool.description='x'.repeat(padding);
 normal[0].description+='x'.repeat(67000-size-padding*(normal.length+intake.length));
 let malformed=false,calls=0;
 const client=createAssistantMcpClient({origin,assistantId,deviceId,store,httpRequest:async input=>{
  const response=result=>({sessionId:'catalogue',message:{jsonrpc:'2.0',id:input.payload?.id,result}});
  if(input.method==='DELETE'||input.payload.method==='notifications/initialized')return response({});
  if(input.payload.method==='initialize')return response({protocolVersion:'2025-06-18'});
  assert.equal(input.payload.method,'tools/list');calls++;
  const selected=input.config.headers['x-trelio-assistant-capability-profile']==='source_intake'?intake:normal;
  return response({tools:malformed&&selected===intake?intake.slice(0,1):selected});
 }});
 const model=await client.listTools();assert.ok(Buffer.byteLength(JSON.stringify(model))<=65536);
 assert.ok(model.some(t=>t.name==='get_assistant_intake_context'));assert.ok(model.some(t=>t.name==='resolve_assistant_intake'));
 for(const tool of model){const original=[...normal,...intake].find(t=>t.name===tool.name);
  assert.equal(tool.description,original.description);assert.deepEqual(tool.inputSchema.properties,original.inputSchema.properties);
  assert.deepEqual(tool.inputSchema.required,['title']);assert.equal(tool.inputSchema.additionalProperties,false);}
 assert.equal(calls,3);malformed=true;
 await assert.rejects(client.listTools(),/ASSISTANT_MCP_INVALID_RESPONSE/,'one missing intake definition is never a legacy fallback');
});

test('a private intake opens the complete native company-read catalogue from its first turn',async()=>{
 const origin='https://initial-discovery.test',assistantId=randomUUID(),deviceId=randomUUID(),store=memoryStore();
 await store.put({origin,kind:'device',id:assistantId},{assistantId,deviceId,credential:`tda_${'d'.repeat(43)}`,expiresAt:1});
 let active=null;const calls=[],catalogueViews=[];
 const fileRead='get_agent_workspace_file';
 const pinnedFile={workspaceId:randomUUID(),workspaceHead:'a'.repeat(40),filePath:'artifacts/state.json'};
 const companyReads=['search','search_tasks','fetch','get_project_meta','list_my_tasks','get_contact','get_task',fileRead];
 const definition=name=>({name,description:`Native ${name}`,inputSchema:{type:'object',properties:{
  ...(['search','search_tasks'].includes(name)?{queries:{type:'array',items:{type:'string'},minItems:1}}:{}),
  ...(name==='fetch'?{id:{type:'string'}}:{}),
  ...(name===fileRead?Object.fromEntries(Object.keys(pinnedFile).map(key=>[key,{type:'string'}])):{}),
  intakePass:{},taskPass:{},runtimeSessionProof:{}},additionalProperties:false}});
 const client=createAssistantMcpClient({origin,assistantId,deviceId,store,readActivePass:async()=>active,httpRequest:async input=>{
  const view=input.config.headers['x-trelio-assistant-capability-profile']??'task';
  const response=result=>({sessionId:'initial',message:{jsonrpc:'2.0',id:input.payload?.id,result}});
  if(input.method==='DELETE'||input.payload.method==='notifications/initialized')return response({});
  if(input.payload.method==='initialize')return response({protocolVersion:'2025-06-18'});
  if(input.payload.method==='tools/list'){
   catalogueViews.push(view);
   return response({tools:(view==='company_context'
    ?['get_assistant_status','get_trelio_tool_contract',...companyReads]
    :view==='source_intake'?['get_assistant_status','get_assistant_intake_context','resolve_assistant_intake']
    :['get_assistant_status','get_task','update_task_title']).map(definition)});
  }
  const {name,arguments:args}=input.payload.params;
  if(name===fileRead) assert.deepEqual(args,pinnedFile,'the native exact read receives only the selected immutable file');
  calls.push({view,name});return response({content:[],structuredContent:{view}});
 }});
 const taskTools=await client.listTools();
 for(const name of ['get_task','update_task_title','get_assistant_intake_context','resolve_assistant_intake','get_trelio_tool_contract'])
  assert.ok(taskTools.some(tool=>tool.name===name),`${name} keeps its native task/setup path`);
 assert.equal(taskTools.find(tool=>tool.name===fileRead)?.annotations.readOnlyHint,true,'a task can read a known accepted file before opening a Run');
 for(const name of companyReads.filter(name=>name!=='get_task'&&name!==fileRead))
  assert.equal(taskTools.some(tool=>tool.name===name),false,'no second search subset in an unbound task catalogue');
 active={kind:'source_intake',intakeKind:'owner_command'};
 catalogueViews.length=0;
 const ownerTools=await client.listTools();
 assert.deepEqual(catalogueViews,['company_context','source_intake'],'native pass selects the existing read view before any model command');
 for(const name of companyReads)
  assert.equal(ownerTools.find(tool=>tool.name===name)?.annotations.readOnlyHint,true,`${name} is a genuine shared native read`);
 assert.equal(ownerTools.some(tool=>tool.name==='update_task_title'),false,'intake metadata never includes a task writer');
 assert.deepEqual(calls,[],'discovery performs no content read or write');
 assert.equal(JSON.stringify(ownerTools).includes('intakePass'),false);
 assert.ok(Buffer.byteLength(JSON.stringify(ownerTools))<=65536);
 assert.equal((await client.callTool('search_tasks',{queries:['current assignment']})).structuredContent.view,'company_context');
 assert.equal((await client.callTool('get_task',{})).structuredContent.view,'company_context');
 assert.equal((await client.callTool('get_contact',{})).structuredContent.view,'company_context');
 await assert.rejects(client.callTool('update_task_title',{title:'not permitted'}),/CAPABILITY_UNAVAILABLE/);
 active={kind:'source_intake',intakeKind:'route_existing'};
 await assert.rejects(client.callTool('search_tasks',{queries:['not an owner']}),/CAPABILITY_UNAVAILABLE/);
 active={kind:'task'};
 assert.equal((await client.callTool('search',{queries:['native task read']})).structuredContent.view,'company_context');
 assert.equal((await client.callTool(fileRead,pinnedFile)).structuredContent.view,'company_context','the initial task route uses the actual company-read schema and handler');
 assert.equal((await client.callTool('get_task',{})).structuredContent.view,'task','ordinary exact task read keeps its original native adapter');
 assert.deepEqual(calls.map(call=>call.name),['search_tasks','get_task','get_contact','search',fileRead,'get_task'],'no extra model view command or writer');
});

test('catalogue scalar sharing is lossless, tool-local and preserves all native bounds and business annotations',()=>{
 const leaf={type:'string',format:'uuid',pattern:'^[a-f0-9-]{36}$',minLength:36,maxLength:36,
  description:'A complete native UUID constraint and description '.repeat(5)};
 const source={$schema:'http://json-schema.org/draft-07/schema#',type:'object',properties:{
  first:leaf,second:structuredClone(leaf),nested:{type:'object',properties:{runtimeSessionProof:structuredClone(leaf)},additionalProperties:false},
  values:{type:'array',items:structuredClone(leaf),minItems:2,maxItems:4}},required:['first','second'],additionalProperties:false};
 const before=structuredClone(source),shared=assistantModelInputSchema(source,{compactScalars:true});
 assert.deepEqual(source,before,'native wire schema is never mutated');
 assert.ok(Buffer.byteLength(JSON.stringify(shared))<Buffer.byteLength(JSON.stringify(source)));
 assert.ok(shared.definitions);assert.match(shared.properties.first.$ref,/^#\/definitions\/trelio_scalar_/);
 const expand=node=>{
  if(Array.isArray(node))return node.map(expand);
  if(!node||typeof node!=='object')return node;
  if(node.$ref){const [,group,key]=node.$ref.split('/');return expand(shared[group][key]);}
  return Object.fromEntries(Object.entries(node).filter(([key])=>key!=='definitions').map(([key,value])=>[key,expand(value)]));
 };
 assert.deepEqual(expand(shared),source,'complete schema including nested business proof fields expands byte-for-byte structurally');
 for(const extra of [{$id:'https://scope.test/schema'},{$ref:'#/definitions/other'},{$anchor:'changed-scope'},
  {dependentSchemas:{other:{type:'object'}}},{unknownNativeKeyword:true}]){
  const original={...source,...extra};
  if(extra.$ref)assert.throws(()=>assistantModelInputSchema(original,{compactScalars:true}),/ASSISTANT_MCP_INVALID_RESPONSE/);
  else assert.deepEqual(assistantModelInputSchema(original,{compactScalars:true}),original,'unknown/reference resolution semantics stay inline');
 }
 const tiny={type:'object',properties:{one:{type:'string'},two:{type:'string'}}};
 assert.deepEqual(assistantModelInputSchema(tiny,{compactScalars:true}),tiny,'reference overhead never expands a small contract');
});

test('catalogue container sharing preserves full native alternatives and only reachable tool-local definitions',()=>{
 const item={type:'object',properties:{label:{type:'string',minLength:1,maxLength:300},
  nativeBusinessProof:{anyOf:[{type:'string',format:'uuid',description:'Keep this complete native business constraint '.repeat(4)},{type:'null'}]}},
  required:['label','nativeBusinessProof'],additionalProperties:false};
 const pair={type:'array',items:item,minItems:1,maxItems:20};
 const source={type:'object',properties:{first:pair,second:structuredClone(pair),third:structuredClone(pair)},
  required:['first','second'],additionalProperties:false};
 const original=structuredClone(source),shared=assistantModelInputSchema(source,{compactContainers:true});
 assert.deepEqual(source,original);assert.ok(shared.$defs);assert.ok(shared.properties.first.$ref);
 const collision=assistantModelInputSchema({...source,$defs:{ts0:{type:'integer',minimum:41}}},{compactContainers:true});
 assert.deepEqual(collision.$defs.ts0,{type:'integer',minimum:41});assert.notEqual(collision.properties.first.$ref,'#/$defs/ts0');
 const used=new Set(),expand=node=>{
  if(Array.isArray(node))return node.map(expand);
  if(!node||typeof node!=='object')return node;
  if(node.$ref){const [,group,key]=node.$ref.split('/');assert.equal(group,'$defs');used.add(key);return expand(shared[group][key]);}
  return Object.fromEntries(Object.entries(node).filter(([key])=>key!=='$defs').map(([key,value])=>[key,expand(value)]));
 };
 assert.deepEqual(expand(shared),original);
 assert.deepEqual([...used].sort(),Object.keys(shared.$defs).sort(),'unused parent/child candidates must not consume the catalogue budget');
 assert.ok(Buffer.byteLength(JSON.stringify(shared))<Buffer.byteLength(JSON.stringify(original)));
 for(const patch of [{$id:'https://scope.invalid'},{$dynamicAnchor:'scope'},{$ref:'#/other'},
  {properties:{...source.properties,foreign:{$ref:'#/$defs/foreign'}}}]){
  const native={...source,...patch};
  if(patch.$ref)assert.throws(()=>assistantModelInputSchema(native,{compactContainers:true}),/INVALID_RESPONSE/);
  else assert.deepEqual(assistantModelInputSchema(native,{compactContainers:true}),native,'a document with reference/scope semantics is never refactored');
 }
});

test('the complete attachment-capable catalogue compacts containers instead of dropping tools or increasing its native ceiling',async()=>{
 const origin='https://full-catalogue.test',assistantId=randomUUID(),deviceId=randomUUID(),store=memoryStore();
 await store.put({origin,kind:'device',id:assistantId},{assistantId,deviceId,credential:`tda_${'f'.repeat(43)}`,expiresAt:1});
 const objectSchema={type:'object',properties:{text:{type:'string',maxLength:128},flag:{type:'boolean'}},required:['text'],additionalProperties:false};
 const schema={type:'object',properties:Object.fromEntries(Array.from({length:12},(_,i)=>['option'+i,structuredClone(objectSchema)])),additionalProperties:false};
 const normal=['get_assistant_status','get_task','download_attachment','create_task','update_checklist','create_comment'].map(name=>({name,description:'',inputSchema:structuredClone(schema)}));
 const intake=['get_assistant_intake_context','resolve_assistant_intake'].map(name=>({name,description:'',inputSchema:{type:'object',properties:{}}}));
 // Each native view individually fits. Their complete model catalogue with
 // real materializers must stay bounded too; scalar-only sharing cannot save
 // these short repeated object schemas. No tools/description may be removed.
 const padded=[...normal,...intake];for(const tool of padded)tool.description='N'.repeat(4090);
 for(let i=0;i<6;i++){normal[i].inputSchema.properties.padding={type:'string',description:'B'.repeat(3900)};}
 const wire={normal:JSON.stringify(normal),intake:JSON.stringify(intake)};let bodyReads=0;
 const client=createAssistantMcpClient({origin,assistantId,deviceId,store,materializeAttachment:()=>{bodyReads++;assert.fail('metadata must not read a body');},httpRequest:async input=>{
  const response=result=>({sessionId:'full-catalogue',message:{jsonrpc:'2.0',id:input.payload?.id,result}});
  if(input.method==='DELETE'||input.payload.method==='notifications/initialized')return response({});
  if(input.payload.method==='initialize')return response({protocolVersion:'2025-06-18'});
  assert.equal(input.payload.method,'tools/list');
  return response({tools:input.config.headers['x-trelio-assistant-capability-profile']==='source_intake'?intake:normal});
 }});
 const tools=await client.listTools();assert.ok(Buffer.byteLength(JSON.stringify(tools))<=65536);
 assert.deepEqual(new Set(tools.map(t=>t.name)),new Set(padded.map(t=>t.name)));
 for(const tool of tools)assert.equal(tool.description,padded.find(t=>t.name===tool.name).description);
 assert.equal(bodyReads,0);assert.deepEqual(wire,{normal:JSON.stringify(normal),intake:JSON.stringify(intake)});
});

test('managed Remote MCP reuses credential paths and exact native attempt fence without human namespace access',async()=>{
  let input,receipts=0;
  const f=await workspaceProfileFixture({remoteMcp:({pass})=>{
    input={companyId:pass.companyId,projectId:null,skillId:'synthetic-remote',releaseId:randomUUID(),
      toolName:'update_record',arguments:{private:'SYNTHETIC_UNSENT'},ownerDecisionId:randomUUID(),clientRequestId:randomUUID()};
    return {input,consumed:false,authorize:async()=>{receipts++;return {structuredContent:{schemaVersion:1,
      receiptId:randomUUID(),ownerDecisionId:input.ownerDecisionId,attemptAdmitted:true,providerOutcome:'not_observed',replayAllowed:false}};}};
  }});
  const {resolveRemoteMcpCredentialFile}=await import('../host-runtime/scripts/trelio-remote-mcp.mjs');
  const localIdentity={companyId:f.pass.companyId,projectId:null,memberId:randomUUID(),skillId:input.skillId};
  const normal=resolveRemoteMcpCredentialFile(localIdentity,{homeDirectory:'/synthetic-home',environment:{}});
  await withWorkspaceExecutionProfile(f.profile,async()=>{
    const managed=resolveRemoteMcpCredentialFile(localIdentity,{homeDirectory:'/synthetic-home',environment:{}});
    assert.notEqual(managed,normal);assert.ok(managed.includes(f.identity.assistantId));assert.ok(managed.includes(f.identity.deviceId));
    assert.throws(()=>resolveRemoteMcpCredentialFile({...localIdentity,companyId:randomUUID()}),{code:'ASSISTANT_WORKSPACE_PROFILE_DENIED'});
    const selected={releaseId:input.releaseId,localIdentity};
    await f.profile.authorizeRemoteMcpWrite(selected,input.toolName,input.arguments,input);
    await assert.rejects(f.profile.authorizeRemoteMcpWrite(selected,input.toolName,input.arguments,input),{code:'ASSISTANT_REMOTE_MCP_WRITE_DENIED'});
    assert.equal(receipts,1);
  });
  f.close();await assert.rejects(f.profile.assertRemoteMcpCurrent(),{code:'ASSISTANT_PASS_REVIEW_REQUIRED'});
});

test('same selected skill hydrator opens only native Remote MCP config/title with the current managed recipient',async()=>{
  const common=await import('../host-runtime/scripts/trelio-workspace.mjs');
  const {hydrateAssistantEncryptedSkill}=await import('../host-runtime/scripts/trelio-assistant-transport.mjs');
  const companyId=randomUUID(),assistantId=randomUUID(),scopeId=randomUUID(),deviceId=randomUUID(),entityId=randomUUID(),envelopeId=randomUUID();
  const pair=await webcrypto.subtle.generateKey({name:'ECDH',namedCurve:'P-256'},true,['deriveBits']);
  const publicJwk=await webcrypto.subtle.exportKey('jwk',pair.publicKey),privateJwk=await webcrypto.subtle.exportKey('jwk',pair.privateKey);
  const fields={remote_mcp_config_json:{schemaVersion:1,endpoint:'https://selected.example/mcp',allowedTools:['read_context']},title:'SYNTHETIC_REMOTE_PRIVATE_TITLE'};
  const aad={companyId,scopeId,scopeEpoch:1,entityType:'api.browser_mutation',entityId,entityRevision:1,schemaVersion:1,purpose:'content'};
  const payload={...aad,...await encryptCompanyPayload({scopePublicEncryptionJwk:publicJwk,aad,payload:{values:fields}})};
  const fingerprint='managed-remote-fingerprint';
  const opened={runtime:{company:{id:companyId},viewer:{userId:assistantId},device:{id:deviceId,fingerprint},
    envelope:{id:envelopeId},scope:{id:scopeId,epoch:1}},scopePrivateEncryptionKey:{privateKey:pair.privateKey,privateJwk}};
  const bundle={schemaVersion:1,companyId,recipientDeviceId:deviceId,envelopeId,scopeId,scopeEpoch:1,encryptedPayloads:[payload]};
  const raw={releaseId:randomUUID(),company:{id:companyId,slug:'encrypted'},skill:{id:'synthetic-remote',title:buildCompanyEncryptedTextMarker(entityId,'title')},
    remoteMcp:{contentProtection:'company_e2ee_v1',config:null},assistantEncryption:bundle};
  // Construct markers with the actual shared codec, not an assumed wire shape.
  raw.remoteMcp.config=(await import('../host-runtime/scripts/trelio-company-encryption.mjs')).buildCompanyEncryptedJsonMarker(entityId,'remote_mcp_config_json');
  let current=0;const input={raw,bundle,common,origin:'https://trelio.ru',token:'opaque-test-handle',companyId,assistantId,fingerprint,
    openCompany:async()=>opened,assertCurrent:async()=>{current++;}};
  const result=await hydrateAssistantEncryptedSkill(input);assert.deepEqual(result.rawResolution.remoteMcp.config,fields.remote_mcp_config_json);
  assert.equal(result.rawResolution.skill.title,fields.title);assert.equal(result.rawResolution.assistantEncryption,undefined);assert.equal(current,2);
  await assert.rejects(hydrateAssistantEncryptedSkill({...input,bundle:{...bundle,recipientDeviceId:randomUUID()}}),{code:'ASSISTANT_SOURCE_BINDING_CHANGED'});
  await assert.rejects(hydrateAssistantEncryptedSkill({...input,bundle:{...bundle,encryptedPayloads:[payload,{...payload,entityId:randomUUID()}]}}),{code:'ASSISTANT_ENCRYPTED_SNAPSHOT_PAYLOAD_INVALID'});
});

test('native skill consent is a closed structural receipt with owned encrypted identity before HTTP',async()=>{
  const {withAssistantCompanyContentArguments}=await import('../host-runtime/scripts/trelio-assistant-entry.mjs');
  const parameters={skillId:'company-runtime',projectId:null,releaseId:randomUUID(),publicationId:randomUUID(),runtimeArtifactId:randomUUID(),
    packageSha256:'a'.repeat(64),instructionsSha256:'b'.repeat(64),clientRequestId:randomUUID(),ownerDecisionId:randomUUID(),expectedTaskUpdatedAt:new Date().toISOString()};
  const base={schemaVersion:1,operation:'skill_consent',parameters};let mode='plain',sent=0,prepared=0;
  const invoke=args=>withAssistantCompanyContentArguments({name:'continue_assistant_workspace_action',args},async wire=>{sent++;return wire;},
    {withProfile:action=>action({readCompanyContentMode:async()=>mode,prepareSkillConsentArguments:async value=>{prepared++;return {...value,encryptionFingerprint:'c'.repeat(43)};}})});
  for(const changed of [{...base,extra:'CONSENT_PRIVATE_CANARY'},{...base,runIdentity:{runId:randomUUID(),workspaceId:randomUUID()}},
    {...base,parameters:{...parameters,deviceId:randomUUID()}},{...base,parameters:{...parameters,extra:'CONSENT_PRIVATE_CANARY'}},
    {...base,parameters:{...parameters,encryptionFingerprint:'d'.repeat(43)}}])await assert.rejects(invoke(changed));
  assert.equal(sent,0);assert.equal(prepared,0);
  assert.deepEqual(await invoke(base),base);assert.equal(sent,1);assert.equal(prepared,0);
  mode='encrypted';const result=await invoke(base);assert.equal(result.parameters.encryptionFingerprint,'c'.repeat(43));
  assert.equal(sent,2);assert.equal(prepared,1);assert.equal(JSON.stringify(result).includes('CONSENT_PRIVATE_CANARY'),false);
});


test('skill consent owner request crosses actual MCP without a fake ordinary tool and rejects nested canaries before tools call',async()=>{
  const f=await workspaceProfileFixture();let calls=0;const canary='PRIVATE_SKILL_CONSENT_NESTED_CANARY';
  const fields={skillId:'company-runtime',projectId:null,releaseId:randomUUID(),publicationId:randomUUID(),runtimeArtifactId:randomUUID(),
    packageSha256:'a'.repeat(64),instructionsSha256:'b'.repeat(64)};
  const client=createAssistantMcpClient({...f.identity,store:f.store,httpRequest:async input=>{
    const reply=result=>({sessionId:'consent-preflight',message:{jsonrpc:'2.0',id:input.payload?.id,result}});
    if(input.method==='DELETE'||input.payload.method==='notifications/initialized')return reply({});
    if(input.payload.method==='initialize')return reply({protocolVersion:'2025-06-18'});
    if(input.payload.method==='tools/list')return reply({tools:[{name:'request_assistant_action',description:'Native owner action',inputSchema:{type:'object'}}]});
    assert.equal(input.payload.method,'tools/call');calls++;assert.equal(JSON.stringify(input.payload).includes(canary),false);
    assert.deepEqual(input.payload.params.arguments.fields,fields);return reply({structuredContent:{questionId:randomUUID()},content:[]});
  }});
  const args={operation:'accept_skill_runtime',fields,reason:'Review exact current package',clientRequestId:randomUUID(),expectedTaskUpdatedAt:new Date().toISOString()};
  try{
    for(const extra of [{extra:canary},{deviceId:randomUUID()},{binding:{text:canary}}])
      await assert.rejects(client.callTool('request_assistant_action',{...args,fields:{...fields,...extra}}));
    assert.equal(calls,0);
    await client.callTool('request_assistant_action',args);assert.equal(calls,1);
  }finally{f.close();}
});


test('company NEW Secret profile binds native derived card ID, exact original plan and one-use proofs before any value HTTP',async()=>{
  const common=await import('../host-runtime/scripts/trelio-workspace.mjs');
  const {handleAssistantCompanySecretCreation}=await import('../host-runtime/scripts/trelio-secret-generate.mjs');
  const runId=randomUUID(),input={holder:'company',runId,clientRequestId:randomUUID(),ownerDecisionId:randomUUID(),expectedTaskUpdatedAt:new Date().toISOString(),
    plan:{metadataMode:'neutral',cardType:'password',scopeType:'task',runId,valueSource:'generated',generatedFields:[{key:'password',generator:'password',length:24}]}};
  const f=await workspaceProfileFixture({secretGeneration:{...input,workspaceId:randomUUID()}});
  const scope={assistantUserId:f.identity.assistantId,deviceId:f.identity.deviceId,companyId:f.pass.companyId,taskId:f.pass.taskId};
  const cardId=randomUUID(),fields=[{key:'password',label:'Password',type:'password',required:true}];
  const prepared={schemaVersion:1,completed:false,...scope,secretId:cardId,runId,companySlug:'fixture',companyMemberId:randomUUID(),scopeType:'task',scopeId:scope.taskId,
    storageMode:'trelio',encryptionState:'plain',currentVersion:0,generatedSecretStorageSupported:true,valueSource:'generated',metadata:{name:'Company secret',publicDescription:'',templateType:'custom',fields},
    fields,generatedFields:input.plan.generatedFields};
  const receipt={created:true,secret:{id:cardId,holder:'company',companyId:scope.companyId,scopeType:'task',scopeId:scope.taskId,storageMode:'trelio',currentVersion:1,hasValue:true},
    setupPath:`/fixture/agent-secrets/${cardId}/setup/`};
  const prior=globalThis.fetch;let writes=0;
  globalThis.fetch=async(url,options)=>{
    url=new URL(url);const proof=JSON.parse(options.headers.get('x-trelio-assistant-proof'));
    const method=options.method??'GET',tool=method==='GET'?'assistant_secret_generate_context':'assistant_secret_generate_write';
    assert.equal(verify(null,Buffer.from(['trelio-runtime-proof-v1',proof.runtimeSessionId,tool,proof.issuedAt,proof.nonce].join('\n')),f.keys.publicKey,Buffer.from(proof.signature,'base64url')),true);
    if(method==='PUT'){writes++;assert.equal(url.pathname,`/api/agent-secrets/secrets/${cardId}/value-from-bridge`);
      const body=JSON.parse(options.body);assert.equal(body.secretId,cardId);assert.equal(body.plan.valueSource,'generated');
      assert.equal(body.values.password.length,24);assert.equal(body.userExplicitlyRequestedGeneratedPersistentStorage,undefined);}
    return new Response(JSON.stringify(method==='GET'?prepared:{completed:true,receipt}),{headers:{'content-type':'application/json'}});
  };
  try{
    const result=await withWorkspaceExecutionProfile(f.profile,async()=>handleAssistantCompanySecretCreation({origin:f.identity.origin,input,scope,
      token:await common.requireToken(f.identity.origin),withGenerationKey:f.profile.withSecretGenerationKey,onContext:f.profile.selectCompanySecretContext}));
    assert.deepEqual(result,receipt);assert.equal(writes,1);
    const token=await f.profile.requireToken(f.identity.origin);
    await assert.rejects(f.profile.prepareRequest({origin:f.identity.origin,token,pathname:`/api/agent-secrets/secrets/${randomUUID()}/value-from-bridge`,
      options:{method:'PUT',body:JSON.stringify({...input,stage:'save',secretId:randomUUID()})},buildHeaders:(_token,input)=>new Headers(input)}));
    await assert.rejects(f.profile.selectCompanySecretContext({...prepared,companyId:randomUUID()}));
  }finally{globalThis.fetch=prior;}
});

// Generic fields are intentionally a native record. Close this host-created
// operation before preparation HTTP, without inventing an ordinary task alias.
test('human-input setup request rejects model recipes before real MCP and reconciles a lost admission without process work',async()=>{
  const {withAssistantCompanyContentArguments}=await import('../host-runtime/scripts/trelio-assistant-entry.mjs');
  const {normalizeAssistantSkillAccountSetupPlan,normalizeAssistantSkillAccountSetupParameters}=await import('../host-runtime/scripts/trelio-assistant-transport.mjs');
  const f=await workspaceProfileFixture();let calls=0;
  const fields={skillId:'public-login',projectId:null,releaseId:randomUUID(),accountId:randomUUID(),commandId:'login'};
  const client=createAssistantMcpClient({...f.identity,store:f.store,httpRequest:async input=>{
    const reply=result=>({sessionId:'setup-preflight',message:{jsonrpc:'2.0',id:input.payload?.id,result}});
    if(input.method==='DELETE'||input.payload.method==='notifications/initialized')return reply({});
    if(input.payload.method==='initialize')return reply({protocolVersion:'2025-06-18'});
    if(input.payload.method==='tools/list')return reply({tools:[{name:'request_assistant_action',description:'Native setup',inputSchema:{type:'object'}}]});
    calls++;assert.deepEqual(input.payload.params.arguments.fields,fields);return reply({structuredContent:{questionId:randomUUID()},content:[]});
  }});
  const request={operation:'setup_skill_account',fields,reason:'Open protected account login',clientRequestId:randomUUID(),expectedTaskUpdatedAt:new Date().toISOString()};
  try{
    for(const extra of [{arguments:['login','PRIVATE_CANARY']},{deviceId:randomUUID()},{inspectedCommand:{purpose:'authenticate_existing'}},{extra:'PRIVATE_CANARY'}])
      await assert.rejects(client.callTool('request_assistant_action',{...request,fields:{...fields,...extra}}));
    assert.equal(calls,0);await client.callTool('request_assistant_action',request);assert.equal(calls,1);
    const parameters={...fields,clientRequestId:request.clientRequestId,ownerDecisionId:randomUUID(),expectedTaskUpdatedAt:request.expectedTaskUpdatedAt};
    assert.deepEqual(normalizeAssistantSkillAccountSetupParameters(parameters),parameters);
    const marker={$trelioE2ee:{v:1,id:randomUUID(),field:'skill_setup_command_json'}};
    assert.deepEqual(normalizeAssistantSkillAccountSetupParameters({...parameters,inspectedCommand:marker}).inspectedCommand,marker);
    for(const extra of [{arguments:['login']},{encryptionFingerprint:'c'.repeat(43)},{inspectedCommand:{...marker.$trelioE2ee}},{extra:'PRIVATE_CANARY'}])
      assert.throws(()=>normalizeAssistantSkillAccountSetupParameters({...parameters,...extra}));
    let prepared=0,sent=0,profiles=0;
    const base={schemaVersion:1,operation:'skill_account_setup',parameters};
    const invoke=args=>withAssistantCompanyContentArguments({name:'continue_assistant_workspace_action',args},async wire=>{
      sent++;assert.equal(wire.parameters.encryptionFingerprint,'c'.repeat(43));
      return {content:[],structuredContent:{state:'admitted',reconcileOnly:true,replayAllowed:false,receiptId:randomUUID()}};
    },{withProfile:action=>{profiles++;return action({readCompanyContentMode:async()=>'encrypted',prepareSkillAccountSetupArguments:async value=>{
      prepared++;return {...value,encryptionFingerprint:'c'.repeat(43)};}});}});
    for(const bad of [{...base,extra:'PRIVATE_CANARY'},{...base,runIdentity:{runId:randomUUID(),workspaceId:randomUUID()}},
      {...base,parameters:{...parameters,argv:['PRIVATE_CANARY']}}])await assert.rejects(invoke(bad));
    assert.equal(prepared,0);assert.equal(sent,0);
    const reconciled=await invoke(base);assert.equal(reconciled.structuredContent.reconcileOnly,true);
    assert.equal(sent,1);assert.equal(profiles,1,'a read-back receipt never constructs an execution profile');
    const plan={schemaVersion:1,requestId:parameters.clientRequestId,accountId:fields.accountId,companyId:randomUUID(),projectId:null,memberId:randomUUID(),connectionId:null,connectionConfigSha256:null,
      skillId:fields.skillId,releaseId:fields.releaseId,artifactId:randomUUID(),packageSha256:'a'.repeat(64),commandId:'login',purpose:'authenticate_existing',maximumDurationMs:60000,arguments:['login','--headed']};
    assert.deepEqual(normalizeAssistantSkillAccountSetupPlan(plan),plan);
    for(const changed of [{...plan,argv:['PRIVATE_CANARY']},{...plan,maximumDurationMs:600001},{...plan,purpose:'register_new'},
      {...plan,arguments:['login','https://private.test/secret']}])assert.throws(()=>normalizeAssistantSkillAccountSetupPlan(changed));
  }finally{f.close();}
});

test('private protected input binds exact native plan/card/pass and never exports a value through its task profile',async()=>{
  const common=await import('../host-runtime/scripts/trelio-workspace.mjs');
  const {handleAssistantNewSecretCreation}=await import('../host-runtime/scripts/trelio-secret-generate.mjs');
  const runId=randomUUID(),input={holder:'assistant',runId,clientRequestId:randomUUID(),ownerDecisionId:randomUUID(),expectedTaskUpdatedAt:new Date().toISOString(),
    plan:{metadataMode:'neutral',cardType:'password',runId,valueSource:'protected_input'}};
  const f=await workspaceProfileFixture({secretGeneration:{...input,workspaceId:randomUUID()}});
  const scope={assistantUserId:f.identity.assistantId,deviceId:f.identity.deviceId,companyId:f.pass.companyId,taskId:f.pass.taskId};
  const fields=[{key:'password',label:'Password',type:'password',required:true}];
  const context={schemaVersion:1,completed:false,...scope,secretId:input.clientRequestId,runId,storageMode:'trelio',currentVersion:0,
    protectedInputStorageSupported:true,valueSource:'protected_input',metadata:{name:'Personal secret',templateType:'custom'},fields};
  const receipt={created:true,secret:{id:input.clientRequestId,holder:'assistant',scopeType:'assistant',storageMode:'trelio',currentVersion:1,hasValue:true}};
  let pending=false,saved=false,writes=0;const nonces=new Set(),prior=globalThis.fetch;
  globalThis.fetch=async(url,options)=>{
    url=new URL(url);const proof=JSON.parse(options.headers.get('x-trelio-assistant-proof'));
    const method=options.method??'GET',tool=method==='GET'?'assistant_secret_generate_context':'assistant_secret_generate_write';
    assert.equal(verify(null,Buffer.from(['trelio-runtime-proof-v1',proof.runtimeSessionId,tool,proof.issuedAt,proof.nonce].join('\n')),f.keys.publicKey,Buffer.from(proof.signature,'base64url')),true);
    assert.equal(nonces.has(proof.nonce),false);nonces.add(proof.nonce);
    if(method==='GET')return new Response(JSON.stringify(saved?{completed:true,receipt}:pending?{pending:true,secretId:input.clientRequestId}:context));
    writes++;const body=JSON.parse(options.body);assert.equal(url.pathname,`/api/agent-secrets/secrets/${input.clientRequestId}/value-from-bridge`);
    assert.equal(body.holder,'assistant');
    if(body.stage==='begin'){pending=true;return new Response(JSON.stringify({started:true,secretId:input.clientRequestId}));}
    assert.equal(body.values.password,'PRIVATE_PROFILE_CAPTURE_CANARY');saved=true;
    return new Response(JSON.stringify({completed:true,receipt}));
  };
  try{
    const result=await withWorkspaceExecutionProfile(f.profile,async()=>handleAssistantNewSecretCreation({origin:f.identity.origin,input,scope,
      token:await common.requireToken(f.identity.origin),withGenerationKey:f.profile.withSecretGenerationKey,onContext:f.profile.selectCompanySecretContext,
      collectValues:async({persistValues})=>persistValues({password:'PRIVATE_PROFILE_CAPTURE_CANARY'})}));
    assert.deepEqual(result,receipt);assert.equal(writes,2);assert.equal(JSON.stringify(result).includes('PRIVATE_PROFILE_CAPTURE_CANARY'),false);
    const token=await f.profile.requireToken(f.identity.origin);
    for(const changed of [{holder:'company'},{plan:{...input.plan,valueSource:'generated'}},{name:'arbitrary-company-metadata'}]){
      await assert.rejects(f.profile.prepareRequest({origin:f.identity.origin,token,pathname:`/api/agent-secrets/secrets/${input.clientRequestId}/value-from-bridge`,
        options:{method:'PUT',body:JSON.stringify({...input,secretId:input.clientRequestId,stage:'save',expectedCurrentVersion:0,requestFingerprint:'a'.repeat(64),values:{password:'synthetic'},...changed})},
        buildHeaders:(_token,input)=>new Headers(input)}));
    }
    assert.equal(writes,2);
  }finally{globalThis.fetch=prior;}
});

test('external signup plan is a closed exact-origin projection and only its admission uses managed continuation',async()=>{
  const {assistantExternalAccountPlan,supportsAssistantManagedContent}=await import('../host-runtime/scripts/trelio-assistant-transport.mjs');
  const plan={siteOrigin:'https://signup.example.test',purpose:'Task account',intendedHolder:'company',signupPlan:'Create the free account and verify its home page'};
  assert.equal(assistantExternalAccountPlan(plan),true);
  for(const change of [{siteOrigin:'https://signup.example.test/'},{siteOrigin:'https://user:password@signup.example.test'},{purpose:' '},{signupPlan:' '},{intendedHolder:'owner'},{password:'SECRET_CANARY'},{approved:true}])assert.equal(assistantExternalAccountPlan({...plan,...change}),false);
  assert.equal(supportsAssistantManagedContent('continue_assistant_workspace_action',{operation:'external_account_admit'}),true);
  assert.equal(supportsAssistantManagedContent('continue_assistant_workspace_action',{operation:'signup_and_pay'}),false);
});


test('first outgoing hint drops stale or foreign source authority while retaining the one positive send',async()=>{
  const {createAssistantOutgoingConversationObserver}=await import('../host-runtime/scripts/trelio-assistant-transport.mjs');
  const identity={assistantId:randomUUID(),deviceId:randomUUID()},companyId=randomUUID(),taskId=randomUUID(),accountId=randomUUID(),projectId=randomUUID();
  let pass={schemaVersion:1,...identity,companyId,taskId,passId:randomUUID(),deliveryId:randomUUID(),threadId:randomUUID(),bindingId:randomUUID(),bindingRevision:0};
  let row={id:randomUUID(),companyId,deviceId:identity.deviceId,localAccountId:accountId,projectId,skillId:'telegram-mtproto',state:'active',revision:0};
  let rows=[row],outage=false,closed=false,reads=0;
  const client={readTaskPass:async()=>({...pass,state:closed?'closed':'leased',leaseExpiresAt:new Date(Date.now()+60000).toISOString()}),
    sourceAccounts:async()=>{reads++;if(outage)throw new Error('PRIVATE_NATIVE_HINT_ERROR');return structuredClone(rows);}};
  const observer=createAssistantOutgoingConversationObserver({identity,client,host:{readActivePass:async()=>pass}});
  const input={artifact:{skillId:'telegram-mtproto'},executionContext:{companyId,projectId,account:{id:accountId}},runtimeArguments:['send','--conversation-reference']};
  const positive={stdout:JSON.stringify({sent:true,conversationReference:{available:true,conversationKey:`telegram-conversation/v1.${'a'.repeat(64)}`}})};
  assert.equal(await observer.prepare({...input,runtimeArguments:['send']}),null);assert.equal(reads,0);
  for(const changed of [{companyId:randomUUID()},{deviceId:randomUUID()},{localAccountId:randomUUID()},{projectId:randomUUID()},
    {state:'paused'},{skillId:'email-imap-smtp'}]){
    rows=[{...row,...changed}];const result=JSON.parse((await observer.project(await observer.prepare(input),positive)).stdout);
    assert.equal(result.sent,true);assert.equal(result.assistantSourceConversation.state,'unavailable');
    assert.equal(result.assistantSourceConversation.candidates,undefined);
  }
  rows=[row];const stale=await observer.prepare(input);row={...row,revision:1};rows=[row];
  assert.equal(JSON.parse((await observer.project(stale,positive)).stdout).assistantSourceConversation.state,'unavailable');
  const paused=await observer.prepare(input);closed=true;
  assert.equal(JSON.parse((await observer.project(paused,positive)).stdout).assistantSourceConversation.state,'unavailable');closed=false;
  outage=true;const lost=JSON.parse((await observer.project(await observer.prepare(input),positive)).stdout);
  assert.equal(lost.sent,true);assert.doesNotMatch(JSON.stringify(lost),/PRIVATE_NATIVE_HINT_ERROR/);outage=false;
  const preview={stdout:JSON.stringify({sent:false,prepared:true})};
  assert.deepEqual(await observer.project(await observer.prepare(input),preview),preview);
});

test('triage device transport preserves null-thread company decisions and refuses role/batch swaps before body',async()=>{
 const origin='https://assistant.test',assistantId=randomUUID(),deviceId=randomUUID(),companyId=randomUUID(),sourceId=randomUUID(),intakeId=randomUUID();
 const eventIds=[randomUUID(),randomUUID()],input={companyId,sourceId,intakeId,sourceRevision:2,kind:'route_existing',eventId:eventIds[0],eventIds,
   threadId:null,conversationKey:`email-conversation/v1.${'a'.repeat(64)}`};
 const credential=`tda_${'q'.repeat(43)}`;let reads=0,calls=0,changed=null,projection={schemaVersion:1,kind:'route_existing',id:intakeId,companyId,sourceId,sourceRevision:2,
   eventId:eventIds[0],eventIds,threadId:null,state:'waiting_owner',companySelectionRequired:true,taskId:null,receiptId:randomUUID(),readConfirmed:false,
   execution:null,leaseExpiresAt:new Date(Date.now()+60000).toISOString()};
 const client=createAssistantDeviceClient({origin,assistantId,deviceId,store:{get:async()=>{reads++;return {assistantId,deviceId,credential,expiresAt:1};}},
   http:async(operation,body,token)=>{calls++;assert.equal(operation,'intakeBegin');assert.deepEqual(body,input);assert.equal(token,credential);return {...projection,...changed};}});
 assert.equal((await client.beginSourceIntake(input)).execution,null);assert.equal(calls,1);
 projection={...projection,state:'redirected',redirect:{sourceId:randomUUID(),companyId:randomUUID(),sourceRevision:4},companySelectionRequired:false};
 assert.equal((await client.beginSourceIntake(input)).state,'redirected','structural redirect with no chat/model remains recoverable');
 for(const invalid of [{...input,body:'PRIVATE'},{...input,ownerIdentityId:randomUUID()},{...input,eventIds:[eventIds[1],eventIds[0]]},
   {...input,eventIds:[eventIds[0],eventIds[0]]},{...input,conversationKey:'PRIVATE'}]){
   const before=reads;await assert.rejects(client.beginSourceIntake(invalid),/INVALID_INPUT/);assert.equal(reads,before);
 }
 for(const patch of [{kind:'owner_command'},{eventIds:[randomUUID()]},{state:'leased',execution:null}]){
   changed=patch;await assert.rejects(client.beginSourceIntake(input),/INVALID_RESPONSE/);
 }
});


test('health protocol v3 is fixed host metadata and independent dispatch/auth/hook latches stay closed',async()=>{
  const origin='https://assistant.test',assistantId=randomUUID(),deviceId=randomUUID(),store=memoryStore();
  const credential=`tda_${'x'.repeat(43)}`;await store.put({origin,kind:'device',id:assistantId},{assistantId,deviceId,credential,expiresAt:1});
  let revision=3,calls=0,body;
  const state=()=>({revision,code:'dispatch_review_required',generation:1,
    latchedCodes:['codex_auth_required','hook_review_required','dispatch_review_required'],
    compatibility:{minimumPluginVersion:'3.0.0',minimumRuntimeVersion:'3.8.11'}});
  const http=createAssistantHttp({origin,fetchImpl:async(url,options)=>{
    calls++;assert.equal(options.headers['x-trelio-assistant-health-protocol'],'3');
    assert.equal(options.headers.authorization,`Bearer ${credential}`);
    if(options.method==='POST'){body=JSON.parse(options.body);revision++;}
    return new Response(JSON.stringify(state()),{headers:{'content-type':'application/json'}});
  }});
  const client=createAssistantDeviceClient({origin,assistantId,deviceId,store,http});
  assert.equal((await client.readHealth()).code,'dispatch_review_required');
  const input={expectedRevision:revision,clientRequestId:randomUUID(),code:'ready',clearedReason:'dispatch_review_required'};
  assert.equal((await client.reportHealth(input)).latchedCodes.length,3);assert.deepEqual(body,input);
  await assert.rejects(client.reportHealth({...input,healthProtocol:'2'}),/INVALID_INPUT/);
  await assert.rejects(client.reportHealth({...input,clearedReason:'PRIVATE'}),/INVALID_INPUT/);assert.equal(calls,2);
});

test('device-only terminal continuation uses SAME renew route, exact owner receipt and closed structural projection',async()=>{
  const origin='https://assistant.test',assistantId=randomUUID(),deviceId=randomUUID(),store=memoryStore();
  await store.put({origin,kind:'device',id:assistantId},{assistantId,deviceId,credential:`tda_${'x'.repeat(43)}`,expiresAt:1});
  const companyId=randomUUID(),taskId=randomUUID(),passId=randomUUID(),bindingId=randomUUID(),deliveryId=randomUUID(),threadId=randomUUID(),reviewId=randomUUID();
  const base={companyId,taskId,passId,expectedLeaseRevision:3,terminalTurnId:randomUUID(),clientRequestId:randomUUID()};
  let state='waiting_owner',corrupt=null;const calls=[];
  let evidence=null;
  const client=createAssistantDeviceClient({origin,assistantId,deviceId,store,http:async(operation,input)=>{
    calls.push({...input});
    if(operation==='passRead')return {passId,state:'review_required',leaseRevision:3,businessReady:false,retainedFinishEvidence:evidence};
    assert.equal(operation,'passRenew');
    const value={schemaVersion:1,state,reviewId,invocationId:reviewId,terminalTurnId:base.terminalTurnId,expectedLeaseRevision:3,
      questionPath:'/test/agent-work/',resumed:state==='resumed'?{leaseRevision:4,leaseExpiresAt:new Date(Date.now()+1200000).toISOString()}:null,
      pass:{passId,bindingId,bindingRevision:2,deliveryId,threadId,state:state==='resumed'?'leased':'review_required',leaseRevision:state==='resumed'?4:3,
        leaseExpiresAt:new Date(Date.now()+(state==='resumed'?1200000:-1)).toISOString(),execution:{modelId:'gpt-6.1-sol',effortLevel:'high',revision:1}}};
    return corrupt?corrupt(value):value;
  }});
  assert.equal((await client.continueTaskPass({...base,continuation:'review'})).state,'waiting_owner');
  assert.equal(calls[0].reviewId,undefined);
  state='approved';assert.equal((await client.continueTaskPass({...base,reviewId,continuation:'read'})).state,'approved');
  state='resumed';const receipt=await client.continueTaskPass({...base,reviewId,continuation:'resume'});assert.equal(receipt.pass.deliveryId,deliveryId);
  assert.equal(receipt.pass.threadId,threadId);assert.equal(receipt.pass.leaseRevision,4);
  for(const change of [v=>({...v,invocationId:randomUUID()}),v=>({...v,terminalTurnId:randomUUID()}),
    v=>({...v,resumed:{...v.resumed,leaseRevision:5}}),v=>({...v,untrusted:'PRIVATE_CANARY'}),v=>({...v,pass:{...v.pass,passId:randomUUID()}})]){
    corrupt=change;await assert.rejects(client.continueTaskPass({...base,reviewId,continuation:'read'}),/INVALID_RESPONSE/);
  }
  const count=calls.length;
  await assert.rejects(client.continueTaskPass({...base,continuation:'review',reviewId}),/INVALID_INPUT/);
  await assert.rejects(client.continueTaskPass({...base,continuation:'read'}),/INVALID_INPUT/);
  assert.equal(calls.length,count);
  corrupt=v=>({...v,schemaVersion:2,questionPath:null});
  await assert.rejects(client.continueTaskPass({...base,reviewId,continuation:'read'}),/INVALID_RESPONSE/);
  const automatic=await client.continueTaskPass({...base,reviewId,continuation:'read',automatic:true});
  assert.equal(automatic.schemaVersion,2);assert.equal(automatic.questionPath,null);
  assert.equal(calls.at(-1).automatic,true);assert.equal(automatic.invocationId,reviewId);
  await assert.rejects(client.continueTaskPass({...base,reviewId,continuation:'read',automatic:false}),/INVALID_INPUT/);

  // Every native review/read/resume returns a fresh JSON object. The host
  // compares these server-issued links to the protected pass before starting
  // another marker. No client-supplied link is sent as renewal authority.
  const retiredReconcile={passId:randomUUID(),writerRetirementReceiptId:randomUUID(),expectedLeaseRevision:2};
  const retiredScheduled={writerRetirementReceiptId:retiredReconcile.writerRetirementReceiptId,dueAt:Date.now()};
  for(const links of [{retiredReconcile},{retiredReconcile,notificationId:randomUUID()},{retiredReconcile,retiredScheduled},
    {retiredReconcile,retiredScheduled,notificationId:randomUUID()}]){
    corrupt=v=>({...v,schemaVersion:2,questionPath:null,pass:{...v.pass,workMode:'task',...structuredClone(links)}});
    for(const continuation of ['review','read','resume']){
      state=continuation==='resume'?'resumed':'approved';
      const result=await client.continueTaskPass({...base,continuation,automatic:true,...(continuation==='review'?{}:{reviewId})});
      for(const [key,value] of Object.entries(links)){
        assert.deepEqual(result.pass[key],value);
        assert.equal(Object.hasOwn(calls.at(-1),key),false);
      }
    }
  }
  for(const malformed of [{retiredScheduled},{retiredReconcile:{...retiredReconcile,extra:true}},
    {retiredReconcile,retiredScheduled:{...retiredScheduled,writerRetirementReceiptId:randomUUID()}},
    {retiredReconcile,retiredScheduled,notificationId:'invalid'}]){
    corrupt=v=>({...v,schemaVersion:2,questionPath:null,pass:{...v.pass,workMode:'task',...malformed}});
    await assert.rejects(client.continueTaskPass({...base,reviewId,continuation:'read',automatic:true}),{code:'ASSISTANT_TRANSPORT_INVALID_RESPONSE'});
  }
  corrupt=v=>({...v,schemaVersion:2,questionPath:null,pass:{...v.pass,workMode:'discussion',retiredReconcile}});
  await assert.rejects(client.continueTaskPass({...base,reviewId,continuation:'read',automatic:true}),{code:'ASSISTANT_TRANSPORT_INVALID_RESPONSE'});
  corrupt=v=>({...v,pass:{...v.pass,workMode:'task',retiredReconcile}});
  await assert.rejects(client.continueTaskPass({...base,reviewId,continuation:'read'}),{code:'ASSISTANT_TRANSPORT_INVALID_RESPONSE'});
  corrupt=v=>({...v,schemaVersion:2,questionPath:null});

  const technicalPrelude={kind:'local_skill_diagnostics_v1',workspaceId:randomUUID(),runId:randomUUID(),
    skillId:'telegram-mtproto',releaseId:randomUUID(),projectId:randomUUID()};
  const technical={...base,reviewId,continuation:'read',automatic:true,technicalPrelude};
  await assert.rejects(client.continueTaskPass(technical),/INVALID_RESPONSE/,'a v2 response cannot admit the retained prelude');
  corrupt=v=>({...v,schemaVersion:3,questionPath:null});
  await assert.rejects(client.continueTaskPass({...base,reviewId,continuation:'read',automatic:true}),/INVALID_RESPONSE/);
  assert.equal((await client.continueTaskPass(technical)).schemaVersion,3);
  assert.deepEqual(calls.at(-1).technicalPrelude,technicalPrelude);
  await assert.rejects(client.continueTaskPass({...technical,technicalPrelude:{...technicalPrelude,accountId:randomUUID()}}),/INVALID_INPUT/);

  const locators={workspaceId:randomUUID(),runId:randomUUID(),releaseId:randomUUID(),browserGrantId:randomUUID(),
    questionId:randomUUID(),questionRequestId:randomUUID(),controlReceiptId:randomUUID(),controlId:randomUUID(),controlRequestId:randomUUID()};
  const observation={companyId,taskId,passId,expectedLeaseRevision:3,locators};
  assert.equal(await client.readTaskRetainedFinishEvidence(observation),null);
  assert.deepEqual(calls.at(-1),{companyId,taskId,passId,retainedFinishEvidence:{...locators,expectedLeaseRevision:3}});
  evidence={checkpointId:randomUUID(),draftHead:'a'.repeat(40)};
  const retainedFinish=await client.readTaskRetainedFinishEvidence(observation);
  assert.deepEqual(retainedFinish,{...locators,...evidence});
  evidence={...evidence,checkpointText:'PRIVATE_CANARY'};
  await assert.rejects(client.readTaskRetainedFinishEvidence(observation),/INVALID_RESPONSE/);
  const recovery={...base,reviewId,continuation:'read',automatic:true,retainedFinish};
  await assert.rejects(client.continueTaskPass(recovery),/INVALID_RESPONSE/,'a v3 response cannot substitute for the handoff receipt');
  corrupt=v=>({...v,schemaVersion:4,questionPath:null});
  assert.equal((await client.continueTaskPass(recovery)).schemaVersion,4);
  assert.deepEqual(calls.at(-1).retainedFinish,retainedFinish);
  const beforeRefusal=calls.length;
  await assert.rejects(client.continueTaskPass({...recovery,technicalPrelude}),/INVALID_INPUT/);
  await assert.rejects(client.continueTaskPass({...recovery,retainedFinish:{...retainedFinish,localFilePath:'PRIVATE'}}),/INVALID_INPUT/);
  assert.equal(calls.length,beforeRefusal);
});

test('multi-task intake read-back preserves an exact original partition and rejects mixed or incomplete receipts',async()=>{
  const origin='https://assistant.test',assistantId=randomUUID(),deviceId=randomUUID(),companyId=randomUUID(),sourceId=randomUUID(),intakeId=randomUUID();
  const eventIds=[randomUUID(),randomUUID(),randomUUID()],key=`telegram-conversation/v1.${'a'.repeat(64)}`;
  const routes=eventIds.slice(0,2).map(eventId=>({id:randomUUID(),sourceId,sourceRevision:2,conversationKey:key,
    bindingId:randomUUID(),bindingRevision:0,taskId:randomUUID(),eventIds:[eventId]}));
  const original={schemaVersion:1,kind:'route_existing',id:intakeId,companyId,sourceId,sourceRevision:2,eventId:eventIds[0],eventIds,
    threadId:randomUUID(),state:'routed',taskId:null,receiptId:randomUUID(),readConfirmed:true,routes,ignoredEventIds:[eventIds[2]],
    execution:{modelId:'gpt-6.1-sol',effortLevel:'high',revision:1},leaseExpiresAt:new Date(Date.now()+60000).toISOString()};
  let value=structuredClone(original),calls=0;
  const client=createAssistantDeviceClient({origin,assistantId,deviceId,store:{get:async()=>({assistantId,deviceId,credential:`tda_${'x'.repeat(43)}`,expiresAt:1})},
    http:async(operation,body)=>{calls++;assert.equal(operation,'intakeRead');assert.deepEqual(body,{companyId,sourceId,intakeId});return value;}});
  const retained=await client.readSourceIntake({companyId,sourceId,intakeId});
  assert.equal(retained.taskId,null);assert.equal(retained.route,undefined);assert.deepEqual(retained.routes,routes);
  assert.deepEqual(retained.ignoredEventIds,[eventIds[2]]);
  value={...structuredClone(original),kind:undefined,state:'created',taskId:routes[0].taskId,routes:undefined,
    route:{...routes[0],eventIds:[eventIds[0]]},ignoredEventIds:undefined};
  assert.deepEqual((await client.readSourceIntake({companyId,sourceId,intakeId})).route.eventIds,[eventIds[0]],
    'owner-created singular receipts retain exact membership for native route-ID reconciliation');
  for(const patch of [{ignoredEventIds:[]},{ignoredEventIds:[eventIds[0]]},
    {routes:[routes[0],{...routes[1],eventIds:[randomUUID()]}]},
    {routes:[routes[0],{...routes[1],sourceId:randomUUID()}]},
    {routes:[routes[0],{...routes[1],taskId:routes[0].taskId}]}]){
    value={...structuredClone(original),...patch};await assert.rejects(client.readSourceIntake({companyId,sourceId,intakeId}),/INVALID_RESPONSE/);
  }
  assert.equal(calls,7,'each malformed read has one attempt, no mutation or automatic retry');
});

test('Codex usage crosses only the fixed authenticated device route with a strict independent CAS',async()=>{
  const origin='https://assistant.test',assistantId=randomUUID(),deviceId=randomUUID(),store=memoryStore();
  const credential=`tda_${'x'.repeat(43)}`;await store.put({origin,kind:'device',id:assistantId},{assistantId,deviceId,credential,expiresAt:1});
  let revision=0,calls=0,snapshot=null;
  const http=createAssistantHttp({origin,fetchImpl:async(url,options)=>{
    calls++;assert.equal(url,`${origin}/api/digital-assistants/runtime/codex-usage`);
    assert.equal(options.headers.authorization,`Bearer ${credential}`);
    if(options.method==='POST'){const body=JSON.parse(options.body);assert.equal(body.expectedRevision,revision);revision++;snapshot=body.snapshot;}
    return new Response(JSON.stringify({revision,blocked:snapshot?.state==='blocked',snapshot,checkedAt:snapshot?new Date().toISOString():null}),{headers:{'content-type':'application/json'}});
  }});
  const client=createAssistantDeviceClient({origin,assistantId,deviceId,store,http});
  assert.equal((await client.readCodexUsage()).snapshot,null);
  const input={clientRequestId:randomUUID(),expectedRevision:0,snapshot:{state:'blocked',windows:[]}};
  assert.equal((await client.reportCodexUsage(input)).blocked,true);assert.equal(calls,2);
  await assert.rejects(client.reportCodexUsage({...input,accountId:'PRIVATE'}));assert.equal(calls,2);
});


test('negative reply settlement uses only its fixed device HTTP route and exact closed receipt',async()=>{
 const origin='https://assistant.test',assistantId=randomUUID(),deviceId=randomUUID(),companyId=randomUUID(),sourceId=randomUUID(),intakeId=randomUUID();
 const receiptId=randomUUID(),locator={companyId,sourceId,intakeId},credential=`tda_${'x'.repeat(43)}`;
 const original={schemaVersion:1,id:intakeId,companyId,sourceId,sourceRevision:4,eventId:randomUUID(),threadId:randomUUID(),
  state:'reply_abandoned',taskId:null,receiptId,readConfirmed:true,ownerPrivateRead:true,
  execution:{modelId:'gpt-6.1-sol',effortLevel:'high',revision:1},leaseExpiresAt:new Date(Date.now()-60000).toISOString()};
 let value=original,calls=0;
 const client=createAssistantDeviceClient({origin,assistantId,deviceId,store:{get:async()=>({assistantId,deviceId,credential,expiresAt:1})},
  http:createAssistantHttp({origin,fetchImpl:async(url,options)=>{
   calls++;assert.equal(url,origin+'/api/digital-assistants/runtime/source-skills/intake/reply-not-attempted');
   assert.equal(options.method,'POST');assert.equal(options.headers.authorization,`Bearer ${credential}`);
   assert.deepEqual(JSON.parse(options.body),{intakePass:locator,receiptId});
   return new Response(JSON.stringify(value),{headers:{'content-type':'application/json'}});
  }})});
 const input={intakePass:locator,receiptId};assert.equal((await client.abandonUnattemptedOwnerReply(input)).state,'reply_abandoned');
 for(const patch of [{state:'replied'},{receiptId:randomUUID()},{ownerPrivateRead:false},{readConfirmed:false},{taskId:randomUUID()},{companyId:randomUUID()}]){
  value={...original,...patch};const before=calls;
  await assert.rejects(client.abandonUnattemptedOwnerReply(input),{code:'ASSISTANT_TRANSPORT_INVALID_RESPONSE'});
  assert.equal(calls,before+1,'malformed outcome never retries the request');
 }
 const before=calls;await assert.rejects(client.abandonUnattemptedOwnerReply({...input,replyAttempted:false}));assert.equal(calls,before);
});

test('technical correction uses explicit native capability and strict host-only begin metadata',async()=>{
 const origin='https://assistant.test',assistantId=randomUUID(),deviceId=randomUUID(),companyId=randomUUID(),sourceId=randomUUID(),intakeId=randomUUID();
 const witness={parentIntakeId:randomUUID(),receiptId:randomUUID(),terminalTurnId:randomUUID(),
  previousPrerequisiteKey:'a'.repeat(64),prerequisiteKey:'b'.repeat(64),technicalReplyCorrection:true};
 const input={companyId,sourceId,intakeId,sourceRevision:2,eventId:randomUUID(),threadId:randomUUID(),
  ownerIdentityId:randomUUID(),senderExternalUserId:'123',conversationKey:`telegram-conversation/v1.${'a'.repeat(64)}`,readOnlyRecovery:witness};
 let calls=0,capability=1,change=null;
 const client=createAssistantDeviceClient({origin,assistantId,deviceId,store:{get:async()=>({assistantId,deviceId,credential:`tda_${'x'.repeat(43)}`,expiresAt:1})},
  http:async(operation,body)=>{
   assert.equal(operation,'intakeBegin');calls++;assert.deepEqual(body.readOnlyRecovery,witness);
   return {schemaVersion:1,id:intakeId,companyId,sourceId,sourceRevision:2,eventId:input.eventId,threadId:input.threadId,
    state:'leased',taskId:null,receiptId:null,readConfirmed:false,ownerPrivateRead:false,
    leaseExpiresAt:new Date(Date.now()+60000).toISOString(),execution:{modelId:'gpt-6.1-sol',effortLevel:'high',revision:1},
    readOnlyRecoveryProtocolVersion:1,...(capability===null?{}:{readOnlyReplyCorrectionProtocolVersion:capability}),
    readOnlyRecovery:{...witness,...change,replyOnly:true}};
  }});
 const accepted=await client.beginSourceIntake(input);
 assert.equal(accepted.readOnlyReplyCorrectionProtocolVersion,1);assert.equal(accepted.readOnlyRecovery.technicalReplyCorrection,true);
 capability=null;assert.equal((await client.beginSourceIntake(input)).readOnlyReplyCorrectionProtocolVersion,undefined,'old server is never inferred capable');
 capability=2;await assert.rejects(client.beginSourceIntake(input),/INVALID_RESPONSE/);capability=1;
 change={technicalReplyCorrection:undefined};await assert.rejects(client.beginSourceIntake(input),/INVALID_RESPONSE/);change=null;
 const before=calls;
 for(const patch of [{technicalReplyCorrection:false},{technicalReplyCorrection:'true'},{extra:true},{receiptId:'private prose'}])
  await assert.rejects(client.beginSourceIntake({...input,readOnlyRecovery:{...witness,...patch}}),/INVALID_INPUT/);
 assert.equal(calls,before,'malformed witness refuses before HTTP and never retries a provider');
});

test('cancelled reply-only continuation keeps its separate strict witness and native capability',async()=>{
 const origin='https://assistant.test',assistantId=randomUUID(),deviceId=randomUUID(),companyId=randomUUID(),sourceId=randomUUID(),intakeId=randomUUID();
 const witness={parentIntakeId:randomUUID(),receiptId:randomUUID(),terminalTurnId:randomUUID(),
  previousPrerequisiteKey:'b'.repeat(64),prerequisiteKey:'c'.repeat(64),readOnlyContinuation:true};
 const input={companyId,sourceId,intakeId,sourceRevision:2,eventId:randomUUID(),threadId:randomUUID(),
  ownerIdentityId:randomUUID(),senderExternalUserId:'123',conversationKey:`telegram-conversation/v1.${'a'.repeat(64)}`,readOnlyRecovery:witness};
 let calls=0,capability=1,change=null;
 const client=createAssistantDeviceClient({origin,assistantId,deviceId,store:{get:async()=>({assistantId,deviceId,credential:`tda_${'x'.repeat(43)}`,expiresAt:1})},
  http:async(operation,body)=>{
   assert.equal(operation,'intakeBegin');calls++;assert.deepEqual(body.readOnlyRecovery,witness);
   return {schemaVersion:1,id:intakeId,companyId,sourceId,sourceRevision:2,eventId:input.eventId,threadId:input.threadId,
    state:'leased',taskId:null,receiptId:null,readConfirmed:false,ownerPrivateRead:false,
    leaseExpiresAt:new Date(Date.now()+60000).toISOString(),execution:{modelId:'gpt-6.1-sol',effortLevel:'high',revision:1},
    readOnlyRecoveryProtocolVersion:1,...(capability===null?{}:{readOnlyContinuationProtocolVersion:capability}),
    readOnlyRecovery:{...witness,...change,replyOnly:true}};
  }});
 const accepted=await client.beginSourceIntake(input);
 assert.equal(accepted.readOnlyContinuationProtocolVersion,1);assert.equal(accepted.readOnlyRecovery.readOnlyContinuation,true);
 capability=null;assert.equal((await client.beginSourceIntake(input)).readOnlyContinuationProtocolVersion,undefined);
 capability=2;await assert.rejects(client.beginSourceIntake(input),/INVALID_RESPONSE/);capability=1;
 for(const patch of [{readOnlyContinuation:undefined},{technicalReplyCorrection:true}]){
  change=patch;await assert.rejects(client.beginSourceIntake(input),/INVALID_RESPONSE/);
 }
 change=null;const before=calls;
 for(const patch of [{readOnlyContinuation:false},{readOnlyContinuation:'true'},{technicalReplyCorrection:true},{extra:true}])
  await assert.rejects(client.beginSourceIntake({...input,readOnlyRecovery:{...witness,...patch}}),/INVALID_INPUT/);
 assert.equal(calls,before,'no mixed/forged certificate reaches HTTP');
});

for(const field of ['readOnlyCancelledContextRecoveryProtocolVersion','readOnlyCancelledSourceRecoveryProtocolVersion','answeredSourceRecoveryProtocolVersion','preparedOwnerReplyDeliveryProtocolVersion'])
test(`independent owner capability survives the real device codec (${field})`,async()=>{
 const origin='https://assistant.test',assistantId=randomUUID(),deviceId=randomUUID(),companyId=randomUUID(),sourceId=randomUUID(),intakeId=randomUUID();
 const locator={companyId,sourceId,intakeId},input={...locator,sourceRevision:2,eventId:randomUUID(),threadId:randomUUID(),
  ownerIdentityId:randomUUID(),senderExternalUserId:'123',conversationKey:`telegram-conversation/v1.${'a'.repeat(64)}`};
 const calls=[];let capability=1,legacy=true;
 const client=createAssistantDeviceClient({origin,assistantId,deviceId,
  store:{get:async()=>({assistantId,deviceId,credential:`tda_${'x'.repeat(43)}`,expiresAt:1})},
  http:async(operation,body)=>{
   calls.push(operation);assert.equal(Object.hasOwn(body,field),false,'native capability never becomes an HTTP/model-selected input');
   assert.deepEqual(body,operation==='intakeBegin'?input:locator);
   return {schemaVersion:1,id:intakeId,companyId,sourceId,sourceRevision:2,eventId:input.eventId,threadId:input.threadId,
    state:operation==='intakeCancel'?'cancelled':'leased',taskId:null,receiptId:operation==='intakeCancel'?randomUUID():null,
    readConfirmed:operation==='intakeCancel',ownerPrivateRead:operation==='intakeCancel',
    leaseExpiresAt:new Date(Date.now()+60000).toISOString(),execution:{modelId:'gpt-6.1-sol',effortLevel:'high',revision:1},
    ...(legacy?{readOnlyContinuationProtocolVersion:1}:{}),...(capability===undefined?{}:{[field]:capability})};
  }});
 // Exercise the public methods used by the factory, rather than a coordinator
 // mock that would bypass intakeProjection and hide a dropped response field.
 for(const method of ['beginSourceIntake','readSourceIntake','cancelSourceIntake']){
  const arguments_=method==='beginSourceIntake'?input:locator;
  capability=1;legacy=true;
  const accepted=await client[method](arguments_);
  assert.equal(accepted[field],1);assert.equal(accepted.readOnlyContinuationProtocolVersion,1);
  legacy=false;assert.equal((await client[method](arguments_)).readOnlyContinuationProtocolVersion,undefined,
   'independent cancelled-context support never manufactures the older continuation capability');
  capability=undefined;legacy=true;
  assert.equal((await client[method]({...arguments_,[field]:1}))[field],undefined,
   'a legacy native response stays unsupported even when the caller claims support');
  for(const invalid of [null,0,2,'1',true,{}]){
   capability=invalid;const before=calls.length;
   await assert.rejects(client[method](arguments_),/ASSISTANT_TRANSPORT_INVALID_RESPONSE/);
   assert.equal(calls.length,before+1,'one malformed response never retries an intake operation');
  }
 }
 assert.equal(calls.length,27);
});

test('generation reply correction keeps its separate strict witness and native capability',async()=>{
 const origin='https://assistant.test',assistantId=randomUUID(),deviceId=randomUUID(),companyId=randomUUID(),sourceId=randomUUID(),intakeId=randomUUID();
 const witness={parentIntakeId:randomUUID(),receiptId:randomUUID(),terminalTurnId:randomUUID(),
  previousPrerequisiteKey:'b'.repeat(64),prerequisiteKey:'c'.repeat(64),generationReplyCorrection:true};
 const input={companyId,sourceId,intakeId,sourceRevision:2,eventId:randomUUID(),threadId:randomUUID(),
  ownerIdentityId:randomUUID(),senderExternalUserId:'123',conversationKey:`telegram-conversation/v1.${'a'.repeat(64)}`,readOnlyRecovery:witness};
 let calls=0,capability=1,change=null;
 const client=createAssistantDeviceClient({origin,assistantId,deviceId,store:{get:async()=>({assistantId,deviceId,credential:`tda_${'x'.repeat(43)}`,expiresAt:1})},
  http:async(operation,body)=>{
   assert.equal(operation,'intakeBegin');calls++;assert.deepEqual(body.readOnlyRecovery,witness);
   return {schemaVersion:1,id:intakeId,companyId,sourceId,sourceRevision:2,eventId:input.eventId,threadId:input.threadId,
    state:'leased',taskId:null,receiptId:null,readConfirmed:false,ownerPrivateRead:false,
    leaseExpiresAt:new Date(Date.now()+60000).toISOString(),execution:{modelId:'gpt-6.1-sol',effortLevel:'high',revision:1},
    readOnlyRecoveryProtocolVersion:1,...(capability===null?{}:{readOnlyGenerationCorrectionProtocolVersion:capability}),
    readOnlyRecovery:{...witness,...change,replyOnly:true}};
  }});
 const accepted=await client.beginSourceIntake(input);
 assert.equal(accepted.readOnlyGenerationCorrectionProtocolVersion,1);assert.equal(accepted.readOnlyRecovery.generationReplyCorrection,true);
 capability=null;assert.equal((await client.beginSourceIntake(input)).readOnlyGenerationCorrectionProtocolVersion,undefined);
 capability=2;await assert.rejects(client.beginSourceIntake(input),/INVALID_RESPONSE/);capability=1;
 for(const patch of [{generationReplyCorrection:undefined},{technicalReplyCorrection:true}]){
  change=patch;await assert.rejects(client.beginSourceIntake(input),/INVALID_RESPONSE/);
 }
 change=null;const before=calls;
 for(const patch of [{generationReplyCorrection:false},{generationReplyCorrection:'true'},{technicalReplyCorrection:true},{extra:true}])
  await assert.rejects(client.beginSourceIntake({...input,readOnlyRecovery:{...witness,...patch}}),/INVALID_INPUT/);
 assert.equal(calls,before,'no mixed/forged certificate reaches HTTP');
});

test('computer health exposes only fixed device transport and closed telemetry, never a model command',async()=>{
  const {maintainAssistantHostHealth}=await import('../host-runtime/scripts/trelio-assistant-codex.mjs');
  const origin='https://assistant.test',assistantId=randomUUID(),deviceId=randomUUID(),store=memoryStore(),credential=`tda_${'x'.repeat(43)}`;
  await store.put({origin,kind:'device',id:assistantId},{assistantId,deviceId,credential,expiresAt:1});
  let revision=0,journal=null,posts=0,body;
  const client=createAssistantDeviceClient({origin,assistantId,deviceId,store,http:createAssistantHttp({origin,fetchImpl:async(url,options)=>{
    assert.equal(url,origin+'/api/digital-assistants/runtime/host-health');assert.equal(options.headers.authorization,`Bearer ${credential}`);
    if(options.method==='POST'){posts++;body=JSON.parse(options.body);revision++;}
    return new Response(JSON.stringify({enabled:true,settingsRevision:0,revision}),{headers:{'content-type':'application/json'}});
  }})});
  await maintainAssistantHostHealth({client,platform:'win32',environment:{},readJournal:async()=>journal,writeJournal:async value=>{journal=value;},
    // This is a Windows protocol fixture on every CI OS, not the runner's
    // actual kernel release (Linux legitimately includes nonnumeric suffixes).
    osApi:{cpus:()=>[],freemem:()=>2*1024**3,totalmem:()=>4*1024**3,release:()=> '10.0.26100',uptime:()=>100},
    readNative:async()=>{throw new Error('PRIVATE');}});
  assert.equal(posts,1);assert.equal(body.samples.length,1);
  await assert.rejects(client.reportHostHealth({...body,message:'PRIVATE'}));
  await assert.rejects(client.reportHostHealth({...body,samples:[{...body.samples[0],hostname:'PRIVATE'}]}));
  assert.equal(posts,1,'malformed content never reaches HTTP and reports never retry');
});


test('delegated domain schema is fetched in the same MCP session before any business content or staging',async()=>{
  const f=await workspaceProfileFixture();let contracts=0,effects=0,staging=0;
  const schema={type:'object',properties:{displayName:{type:'string',minLength:1,maxLength:300}},required:['displayName'],additionalProperties:false};
  const client=createAssistantMcpClient({...f.identity,store:f.store,
    withWorkspaceArguments:async({args},send)=>{staging++;return send(args);},
    httpRequest:async input=>{
      const reply=result=>({sessionId:'delegated-schema',message:{jsonrpc:'2.0',id:input.payload?.id,result}});
      if(input.method==='DELETE'||input.payload.method==='notifications/initialized')return reply({});
      if(input.payload.method==='initialize')return reply({protocolVersion:'2025-06-18'});
      if(input.payload.method==='tools/list')return reply({tools:[{name:'execute_assistant_operation',description:'Native wrapper',inputSchema:{type:'object'}}]});
      const {name,arguments:args}=input.payload.params;
      if(name==='get_assistant_operation_contract'){
        contracts++;assert.deepEqual(Object.keys(args),['operation']);
        assert.equal(JSON.stringify(args).includes('PRIVATE_DELEGATION_CANARY'),false);
        return reply({content:[],structuredContent:{schemaVersion:1,operation:args.operation,inputSchema:schema}});
      }
      assert.equal(name,'execute_assistant_operation');effects++;
      assert.deepEqual(args.arguments,{displayName:'PRIVATE_DELEGATION_CANARY'});
      return reply({content:[],structuredContent:{confirmed:true}});
    }});
  const input={operation:'create_contact',arguments:{displayName:'PRIVATE_DELEGATION_CANARY'},clientRequestId:randomUUID(),expectedTaskUpdatedAt:new Date().toISOString()};
  try{
    for(const extra of [{confirmed:true},{clientRequestId:randomUUID()},{runtimeSessionProof:{}},{unexpected:'PRIVATE_DELEGATION_CANARY'}])
      await assert.rejects(client.callTool('execute_assistant_operation',{...input,arguments:{...input.arguments,...extra}}));
    assert.equal(contracts,4);assert.equal(effects,0);assert.equal(staging,0);
    await client.callTool('execute_assistant_operation',input);
    assert.equal(contracts,5);assert.equal(effects,1);assert.equal(staging,1);
  }finally{f.close();}
});


test('production receipt recovery uses only the retained native host pass after a lifecycle action',async()=>{
  const f=await workspaceProfileFixture();const {createProductionAssistantMcp}=await import('../host-runtime/scripts/trelio-assistant-entry.mjs');
  let reads=0;const requestId=randomUUID();
  const proxy=await createProductionAssistantMcp({context:async action=>action({...f.client,identity:f.identity},f.host,f.store),
    withProfile:async()=>assert.fail('a historical structural receipt must not reopen task/crypto authority'),
    httpRequest:async input=>{
      const reply=result=>({sessionId:'receipt',message:{jsonrpc:'2.0',id:input.payload?.id,result}});
      if(input.method==='DELETE'||input.payload.method==='notifications/initialized')return reply({});
      if(input.payload.method==='initialize')return reply({protocolVersion:'2025-06-18'});
      if(input.payload.method==='tools/list')return reply({tools:[{name:'get_assistant_status',description:'Native receipt',inputSchema:{type:'object'}}]});
      assert.equal(input.payload.params.name,'get_assistant_status');reads++;
      assert.deepEqual(input.payload.params.arguments,{operationReceipt:requestId,taskPass:{companyId:f.pass.companyId,taskId:f.pass.taskId,passId:f.pass.passId}});
      return reply({content:[],structuredContent:{state:'committed',clientRequestId:requestId}});
    }});
  try{const result=await proxy.callTool('get_assistant_status',{operationReceipt:requestId});assert.equal(result.structuredContent.state,'committed');assert.equal(reads,1);}
  finally{f.close();}
});


test('operation contract metadata strips host fields and refuses prose before HTTP',async()=>{
  const {withAssistantEncryptedWorkspaceArguments}=await import('../host-runtime/scripts/trelio-assistant-entry.mjs');let calls=0;
  const invoke=args=>withAssistantEncryptedWorkspaceArguments({name:'get_assistant_operation_contract',args},async value=>{calls++;return value;});
  for(const operation of ['PRIVATE CONTRACT QUERY','Личный запрос','create_workspace;run'])await assert.rejects(invoke({operation}));
  assert.equal(calls,0);
  assert.deepEqual(await invoke({operation:'create_workspace',taskPass:{private:true},runtimeSessionProof:{private:true}}),{operation:'create_workspace'});
  assert.equal(calls,1);
});

test('browser preparation rejects malformed model plans before profile access and offers static schema only',async()=>{
  const {withAssistantEncryptedWorkspaceArguments}=await import('../host-runtime/scripts/trelio-assistant-entry.mjs');
  const {normalizeAssistantPrivateBrowserArguments}=await import('../host-runtime/scripts/trelio-assistant-transport.mjs');
  const plan={schemaVersion:1,operation:'secret_browser_prepare',parameters:{runId:randomUUID(),secretId:randomUUID(),
    steps:[{targetUrl:'https://example.test/PRIVATE_URL_CANARY',fields:[{fieldKey:'password',selector:'#password'}],submitSelector:'#submit'}]}};
  const runIdentity={workspaceId:randomUUID(),runId:plan.parameters.runId};
  const options={withProfile:()=>assert.fail('invalid input opened private profile'),
    withManagedContent:()=>assert.fail('invalid input accessed content'),loadCommon:()=>assert.fail('invalid input accessed Run')};
  for(const changed of [
    {...plan,runIdentity,parameters:{holder:'company',secretId:plan.parameters.secretId}},
    {...plan,runIdentity}, {...plan,parameters:{...plan.parameters,holder:'company'}},
    {...plan,parameters:{...plan.parameters,steps:[]}},
    {...plan,parameters:{...plan.parameters,steps:[{...plan.parameters.steps[0],fields:[]}]}},
    {...plan,parameters:{...plan.parameters,steps:[{...plan.parameters.steps[0],fields:[{fieldKey:'password',selector:'#password',value:'PRIVATE_VALUE_CANARY'}]}]}},
    {...plan,parameters:{...plan.parameters,steps:[{...plan.parameters.steps[0],frames:[{targetUrl:'https://foreign.test/frame'}]}]}},
    {...plan,parameters:{...plan.parameters,encryptedPlan:{signature:'PRIVATE_SIGNATURE_CANARY'}}},
    {...plan,extra:'PRIVATE_ROOT_CANARY'},
  ]){
    const before=structuredClone(changed);
    const result=await withAssistantEncryptedWorkspaceArguments({name:'continue_assistant_workspace_action',args:changed},
      ()=>assert.fail('invalid input dispatched preparation'),options);
    assert.equal(result.isError,true);assert.equal(result.structuredContent.code,'ASSISTANT_MCP_INPUT_INVALID');
    assert.deepEqual(result.structuredContent.recovery,{readOnly:true,nextCall:{tool:'get_assistant_operation_contract',arguments:{operation:'secret_browser_prepare'}}});
    assert.doesNotMatch(JSON.stringify(result),/PRIVATE_|https:|signature|workspaceId/);
    assert.deepEqual(changed,before);
  }
  const normalized=await normalizeAssistantPrivateBrowserArguments(plan);
  assert.equal(normalized.selected.parameters.steps[0].targetOrigin,'https://example.test');
  assert.equal(normalized.first,plan.parameters.steps[0].targetUrl);
});

test('production MCP can read browser schema after input refusal and retains actual encrypted/ACL failures without replay',async()=>{
  const {createProductionAssistantMcp}=await import('../host-runtime/scripts/trelio-assistant-entry.mjs');
  const f=await workspaceProfileFixture();f.client.companies=async()=>[{companyId:f.pass.companyId,encryptionState:'encrypted'}];
  const {resolveAssistantCompanyEncryptionDevice}=await import('../host-runtime/scripts/trelio-assistant-private.mjs');
  // Seed the ordinary protected synthetic device as production pairing does;
  // the tested signer still refuses creating/replacing a missing device.
  await resolveAssistantCompanyEncryptionDevice({identity:f.identity,companyId:f.pass.companyId,store:f.store,
    lockDirectory:path.join(os.tmpdir(),'synthetic-browser-factory-key'),assertCurrent:async()=>{},lock:(_file,action)=>action()});
  let profiles=0,reads=0,contracts=0,failure=null;
  const proxy=await createProductionAssistantMcp({context:action=>action({identity:f.identity},{readActivePass:async()=>({kind:'task'})},f.store),
    withProfile:action=>{profiles++;if(failure)throw failure;return action(f.profile);},
    httpRequest:async input=>{
      const m=input.payload,response=result=>({sessionId:'browser-prepare-factory',message:{jsonrpc:'2.0',id:m?.id,result}});
      if(input.method==='DELETE'||m.method==='notifications/initialized')return response({});
      if(m.method==='initialize')return response({protocolVersion:'2025-06-18'});
      if(m.method==='tools/list')return response({tools:['continue_assistant_workspace_action','get_assistant_operation_contract']
        .map(name=>({name,description:'Synthetic native contract',inputSchema:{type:'object'}}))});
      assert.equal(m.method,'tools/call');
      if(m.params.name==='get_assistant_operation_contract'){
        contracts++;assert.deepEqual(m.params.arguments,{operation:'secret_browser_prepare'});
        return response({content:[],structuredContent:{schemaVersion:1,operation:'secret_browser_prepare',executionTool:'continue_assistant_workspace_action'}});
      }
      reads++;assert.doesNotMatch(JSON.stringify(m),/PRIVATE_URL_CANARY/);
      assert.equal(m.params.arguments.parameters.steps[0].targetOrigin,'https://example.test');
      assert.equal(typeof m.params.arguments.parameters.encryptedPlan.signature,'string');
      return response({isError:true,content:[{type:'text',text:'AGENT_SECRET_ACCESS_DENIED'}],structuredContent:{code:'AGENT_SECRET_ACCESS_DENIED'}});
    }});
  try{
    const plan={schemaVersion:1,operation:'secret_browser_prepare',parameters:{runId:randomUUID(),secretId:randomUUID(),
      steps:[{targetUrl:'https://example.test/PRIVATE_URL_CANARY',fields:[{fieldKey:'password',selector:'#password'}],submitSelector:'#submit'}]}};
    const result=await proxy.callTool('continue_assistant_workspace_action',{...plan,runIdentity:{workspaceId:randomUUID(),runId:plan.parameters.runId},
      parameters:{holder:'company',secretId:plan.parameters.secretId}});
    assert.deepEqual([profiles,reads,contracts],[0,0,0]);
    const next=result.structuredContent.recovery.nextCall;
    assert.equal((await proxy.callTool(next.tool,next.arguments)).structuredContent.executionTool,'continue_assistant_workspace_action');
    assert.deepEqual([profiles,reads,contracts],[0,0,1]);
    const denied=await proxy.callTool('continue_assistant_workspace_action',plan);
    assert.equal(denied.structuredContent.code,'AGENT_SECRET_ACCESS_DENIED');
    assert.equal(denied.structuredContent.recovery,undefined);assert.equal(reads,1);
    failure=new AssistantTransportError('ASSISTANT_ENCRYPTED_CONTENT_INVALID');
    await assert.rejects(proxy.callTool('continue_assistant_workspace_action',plan),{code:failure.code});
    assert.equal(reads,1,'actual crypto/native refusal never becomes a retry');
  }finally{f.close();}
});

test('inventory scope refusals preserve closed error identity without exposing provider text',async()=>{
  const {assistantCompanyContextReadRefusalCode}=await import('../host-runtime/scripts/trelio-assistant-transport.mjs');
  for(const code of ['LOCAL_CONTEXT_ACCESS_DENIED','MCP_PROJECT_METADATA_ACCESS_REQUIRED']){
    assert.equal(assistantCompanyContextReadRefusalCode(Object.assign(Error('PRIVATE_PROVIDER_TEXT'),{code})),
      'ASSISTANT_COMPANY_CONTEXT_'+code);
    assert.equal(assistantCompanyContextReadRefusalCode(Error('PRIVATE '+code)),null);
  }
});

test('metadata-only Secret list corrects only a forbidden Run identity before managed content or native read',async()=>{
  const {assistantSecretListInputCorrection,withAssistantEncryptedWorkspaceArguments}=await import('../host-runtime/scripts/trelio-assistant-entry.mjs');
  const sourceTaskId=randomUUID(),runIdentity={workspaceId:randomUUID(),runId:randomUUID()};
  const metadata={schemaVersion:1,operation:'secret_list',parameters:{holder:'company',sourceTaskId,offset:3,limit:7}};
  const args={...metadata,runIdentity,taskPass:{private:'PASS_CANARY'},runtimeSessionProof:{private:'PROOF_CANARY'}};
  const options={withManagedContent:()=>assert.fail('invalid metadata input opened encryption'),
    withProfile:()=>assert.fail('invalid metadata input opened a Run'),loadCommon:()=>assert.fail('invalid metadata input loaded the bridge')};
  const response=await withAssistantEncryptedWorkspaceArguments({name:'continue_assistant_workspace_action',args},
    ()=>assert.fail('invalid input dispatched a Secret read'),options);
  assert.equal(response.isError,true);
  assert.equal(response.structuredContent.code,'ASSISTANT_MCP_INPUT_INVALID');
  assert.deepEqual(response.structuredContent.recovery,{readOnly:true,nextCall:{tool:'continue_assistant_workspace_action',arguments:metadata}});
  assert.match(response.content[0].text,/No secret read was dispatched/);
  assert.match(response.content[0].text,/needs no owner action/);
  assert.doesNotMatch(JSON.stringify(response),new RegExp([runIdentity.workspaceId,runIdentity.runId,'PASS_CANARY','PROOF_CANARY'].join('|')));
  assert.deepEqual(args.parameters,metadata.parameters,'diagnostic must not mutate the pending input');
  response.structuredContent.recovery.nextCall.arguments.parameters.limit=1;
  assert.equal(args.parameters.limit,7,'the proposed read cannot alias caller state');
  for(const changed of [
    {...args,operation:'secret_browser_prepare'}, {...args,runIdentity:undefined},
    {...args,runIdentity:{...runIdentity,unexpected:'PRIVATE_CANARY'}},
    {...args,runIdentity:{...runIdentity,runId:'PRIVATE_CANARY'}},
    {...args,encryptedContent:{private:'PRIVATE_CANARY'}}, {...args,extra:'PRIVATE_CANARY'},
    {...args,parameters:{...metadata.parameters,query:'PRIVATE_CANARY'}},
    {...args,parameters:{...metadata.parameters,sourceTaskId:'PRIVATE_CANARY'}},
    {...args,parameters:{...metadata.parameters,holder:undefined}},
    {...args,parameters:{...metadata.parameters,limit:51}},
    {...args,parameters:{...metadata.parameters,offset:-1}},
  ])assert.equal(assistantSecretListInputCorrection('continue_assistant_workspace_action',changed),null,
    'unknown or multiply-invalid arguments must retain the ordinary refusal');
  assert.equal(assistantSecretListInputCorrection('get_task',args),null);
  const privateList=assistantSecretListInputCorrection('continue_assistant_workspace_action',{
    schemaVersion:1,operation:'secret_list',parameters:{limit:9},runIdentity});
  assert.deepEqual(privateList.structuredContent.recovery.nextCall.arguments.parameters,{limit:9});
});

test('production MCP Secret input correction preserves fresh dispatch and actual encrypted/native refusals',async()=>{
  const {createProductionAssistantMcp}=await import('../host-runtime/scripts/trelio-assistant-entry.mjs');
  const identity={origin:'https://secret-input-factory.test',assistantId:randomUUID(),deviceId:randomUUID()},store=memoryStore();
  await store.put({origin:identity.origin,kind:'device',id:identity.assistantId},{...identity,credential:`tda_${'f'.repeat(43)}`,expiresAt:1});
  let managed=0,reads=0,refusal=null;const calls=[];
  const proxy=await createProductionAssistantMcp({context:action=>action({identity},{readActivePass:async()=>({kind:'task'})},store),
    withProfile:()=>assert.fail('structural private list cannot open company keys'),
    withManagedContent:async(request,send)=>{
      managed++;if(refusal)throw refusal;
      return send(request.args);
    },httpRequest:async input=>{
      const m=input.payload,response=result=>({sessionId:'synthetic-secret-input',message:{jsonrpc:'2.0',id:m?.id,result}});
      if(input.method==='DELETE'||m.method==='notifications/initialized')return response({});
      if(m.method==='initialize')return response({protocolVersion:'2025-06-18'});
      if(m.method==='tools/list')return response({tools:[{name:'continue_assistant_workspace_action',description:'Synthetic native continuation',inputSchema:{type:'object'}}]});
      assert.equal(m.method,'tools/call');reads++;calls.push(m.params.arguments);
      return response({isError:true,content:[{type:'text',text:'AGENT_SECRET_ACCESS_DENIED'}],structuredContent:{code:'AGENT_SECRET_ACCESS_DENIED'}});
    }});
  const metadata={schemaVersion:1,operation:'secret_list',parameters:{holder:'company',sourceTaskId:randomUUID()}};
  const runIdentity={workspaceId:randomUUID(),runId:randomUUID()};
  for(const selected of [metadata,{schemaVersion:1,operation:'secret_list',parameters:{limit:11}}]){
    const before=[managed,reads],bad=await proxy.callTool('continue_assistant_workspace_action',{...selected,runIdentity});
    assert.deepEqual([managed,reads],before,'argument failure never prepares content or dispatches the original read');
    const next=bad.structuredContent.recovery.nextCall;
    assert.deepEqual(next.arguments,selected);
    const denied=await proxy.callTool(next.tool,next.arguments);
    assert.equal(denied.structuredContent.code,'AGENT_SECRET_ACCESS_DENIED');
    assert.equal(denied.structuredContent.recovery,undefined,'real native denial never becomes an argument correction');
    assert.equal(reads,before[1]+1,'only the explicitly corrected call reads once');
    assert.deepEqual(calls.at(-1),selected);
    assert.equal(managed,before[0]+(selected.parameters.holder==='company'?1:0));
  }
  const before=reads;refusal=Object.assign(new Error('PRIVATE_FAILURE_CANARY'),{code:'ASSISTANT_ENCRYPTED_CONTENT_INVALID'});
  await assert.rejects(proxy.callTool('continue_assistant_workspace_action',metadata),error=>{
    assert.equal(error.code,'ASSISTANT_ENCRYPTED_CONTENT_INVALID');
    assert.equal(error.recovery,undefined);assert.doesNotMatch(error.message,/PRIVATE_FAILURE_CANARY/);return true;
  });
  assert.equal(reads,before,'actual encrypted refusal is not retried or rewritten');
});

test('material target correction cannot be forged by an upstream same-code refusal',async()=>{
  const {withAssistantEncryptedMaterial}=await import('../host-runtime/scripts/trelio-assistant-entry.mjs');
  const f=await workspaceProfileFixture(),args={workspaceId:randomUUID(),workspaceHead:'a'.repeat(40),noChange:false};
  for(const error of [new AssistantTransportError('ASSISTANT_WORKSPACE_MATERIAL_TARGET_REQUIRED'),
    Object.assign(new Error('private upstream prose'),{code:'ASSISTANT_WORKSPACE_MATERIAL_TARGET_REQUIRED'}),
    new AssistantTransportError('ASSISTANT_WORKSPACE_BINDING_CHANGED')]){
    await assert.rejects(withAssistantEncryptedMaterial({args},()=>assert.fail('upstream refusal dispatched completion'),{
      withProfile:action=>action({...f,prepareWorkspaceMaterial:async()=>true}),
      loadCommon:async()=>({inspectAcceptedWorkspace:async()=>{throw error;}}),
    }),observed=>observed===error);
  }
});

test('an owner answer begin preserves the exact historical selector and accepts only the matching new native receipt',async()=>{
  const origin='https://admission.test',assistantId=randomUUID(),deviceId=randomUUID(),store=memoryStore();
  await store.put({origin,kind:'device',id:assistantId},{assistantId,deviceId,credential:`tda_${'x'.repeat(43)}`,expiresAt:1});
  const input={companyId:randomUUID(),taskId:randomUUID(),bindingId:randomUUID(),bindingRevision:2,deliveryId:randomUUID(),threadId:randomUUID()};
  const retiredAnswer={passId:randomUUID(),expectedLeaseRevision:1,writerRetirementReceiptId:randomUUID(),notificationId:randomUUID(),
    review:{workspaceId:randomUUID(),acceptedHead:'a'.repeat(40),pendingOwnerCheck:{questionId:randomUUID(),priorReceiptId:randomUUID(),
      sourceMarkerId:randomUUID(),sourceTurnId:randomUUID()}}};
  const receipt={notificationId:retiredAnswer.notificationId,writerRetirementReceiptId:retiredAnswer.writerRetirementReceiptId};
  const response={...input,passId:randomUUID(),state:'leased',workMode:'task',startState:'created',leaseRevision:0,
    retiredAnswer:receipt,leaseExpiresAt:new Date().toISOString(),execution:{modelId:'gpt-6.1-sol',effortLevel:'high',revision:1}};
  let value=response;
  const client=createAssistantDeviceClient({origin,assistantId,deviceId,store,http:createAssistantHttp({origin,fetchImpl:async(url,options)=>{
    if(url===origin+'/api/digital-assistants/runtime/task-pass/read')
      assert.deepEqual(JSON.parse(options.body),{companyId:input.companyId,taskId:input.taskId,passId:response.passId});
    else {assert.equal(url,origin+'/api/digital-assistants/runtime/task-pass/begin');assert.deepEqual(JSON.parse(options.body),{...input,retiredAnswer});}
    return Response.json(value);
  }})});
  for(const startState of ['created','observe']){
    value={...response,startState};assert.deepEqual((await client.beginTaskPass({...input,retiredAnswer})).retiredAnswer,receipt);
  }
  const lookup={companyId:input.companyId,taskId:input.taskId,passId:response.passId};
  assert.deepEqual((await client.readTaskPass(lookup)).retiredAnswer,receipt);
  for(const invalid of [null,{...receipt,notificationId:'wrong'},{...receipt,notificationId:[receipt.notificationId]},
    {...receipt,writerRetirementReceiptId:[receipt.writerRetirementReceiptId]},{...receipt,alternateId:randomUUID()}]){
    value={...response,retiredAnswer:invalid};await assert.rejects(client.readTaskPass(lookup),/INVALID_RESPONSE/);
  }
  for(const incorrect of [{retiredAnswer:null},{retiredAnswer:{...receipt,notificationId:randomUUID()}},{passId:retiredAnswer.passId},
    {deliveryId:retiredAnswer.review.pendingOwnerCheck.sourceMarkerId},{workMode:'discussion'},{startState:undefined}]){
    value={...response,...incorrect};await assert.rejects(client.beginTaskPass({...input,retiredAnswer}),/INVALID_RESPONSE/);
  }
  await assert.rejects(client.beginTaskPass({...input,deliveryId:retiredAnswer.review.pendingOwnerCheck.sourceMarkerId,retiredAnswer}),/INVALID_INPUT/);
});
