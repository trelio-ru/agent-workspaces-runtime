import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID,randomBytes,generateKeyPairSync} from 'node:crypto';
import {spawn,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {PassThrough} from 'node:stream';

// Native private stores are production-supported on Windows/macOS only.
// Linux retains the independent common HPKE/mirror tests; never call a file
// plaintext substitute a native assistant private-store E2E result.
for(const scenario of [
  {name:'cold',files:3000,stallAttempts:0},
  {name:'task-only-refinement',files:16,stallAttempts:0,taskOnlyRefinement:true,nativeCase:'cold'},
  {name:'slow-exact',files:16,stallAttempts:0,slowExact:true,legacyFetch:true,nativeCase:'cold'},
  {name:'owned-timeout-resume',files:16,stallAttempts:1},
  {name:'second-timeout-hard',files:16,stallAttempts:2},
  {name:'ordinary-refusal-hard',files:16,stallAttempts:0,refuse:true},
  {name:'unknown-http-hard',files:16,stallAttempts:0,refuse:true,unknownCode:true},
  {name:'legacy-slow-warm',files:16,stallAttempts:0,nativeCase:'cold',legacyWarm:true},
])test(`owner company composition [${scenario.name}]`,{
  skip:!['win32','darwin'].includes(process.platform),
},async t=>{
  if(process.env.TRELIO_COMPANY_E2E_CHILD!=='1'){
    // Keep the synthetic HOME comparable to the real production LOCALAPPDATA.
    // Nesting the managed UUID namespace below the runner's long profile TEMP
    // adds an artificial Win32 mkdtemp limit (CreateDirectory reserves space
    // below MAX_PATH). Reuse the runner-owned short root, as the real managed
    // inspection fixture does; this changes no production path/ACL operation.
    const temporaryBase=process.platform==='win32'&&path.isAbsolute(process.env.RUNNER_TEMP??'')
      ?await fs.realpath(process.env.RUNNER_TEMP):os.tmpdir();
    const root=await fs.realpath(await fs.mkdtemp(path.join(temporaryBase,'oc-')));
    const keychain=path.join(root,'fixture.keychain-db');
    const env={...process.env,HOME:root,USERPROFILE:root,APPDATA:root,LOCALAPPDATA:root,CODEX_HOME:path.join(root,'.codex'),
      TRELIO_COMPANY_E2E_CHILD:'1',TRELIO_HOST_RUNTIME_VERSION:'0.0.0',TRELIO_PLUGIN_VERSION:'0.0.0',
      TRELIO_WORKSPACE_TEST_KEYCHAIN_PATH:keychain,TRELIO_WORKSPACE_DISABLE_KEYCHAIN:''};
    // A disposable Keychain is opened by the SAME no-UI Swift helper. The login
    // Keychain and operator entries never participate. The password is a public
    // fixture constant, contains no user secret and is deleted with this root.
    delete env.NODE_TEST_CONTEXT;
    const execute=promisify(execFile);let stage='create_keychain',childInterrupted=false;
    t.after(async()=>{
      // A killed node --test wrapper may leave its test and signed search
      // process running. Their disposable Keychain/HOME must remain available
      // until the actual fixture owner confirms that its native work closed.
      if(childInterrupted && !await fs.stat(path.join(root,'native-closed')).then(()=>true,error=>{
        if(error.code==='ENOENT')return false;
        throw error;
      }))return;
      if(process.platform==='darwin')await execute('/usr/bin/security',['delete-keychain',keychain]).catch(()=>{});
      await fs.rm(root,{recursive:true,force:true});
    });
    try{
      if(process.platform==='darwin'){
        await execute('/usr/bin/security',['create-keychain','-p','synthetic-fixture-only',keychain]);
        stage='unlock_keychain';await execute('/usr/bin/security',['unlock-keychain','-p','synthetic-fixture-only',keychain]);
        // An isolated HOME starts without a compiled Swift helper. Give the
        // real compiler a separate fixture budget on cold hosted Intel runners.
        // The empty-slot read still verifies the disposable Keychain, and the
        // native child uses the original write and read-back deadlines.
        stage='prepare_keychain_helper';
        const bridge=new URL('../host-runtime/scripts/trelio-workspace.mjs',import.meta.url).href;
        const prepared=await execute(process.execPath,['--input-type=module','--eval',
          `import {getMacosPrivateKeychainValue,resolveMacosBridgeKeychainHelper} from ${JSON.stringify(bridge)};
          await resolveMacosBridgeKeychainHelper({timeoutMs:60_000});
          const value=await getMacosPrivateKeychainValue('ru.trelio.test.owner-company-fixture','helper-preflight');
          if(value!==null)process.exitCode=1;`],
        {env:{...env,NODE_TEST_CONTEXT:'child-v8'},timeout:90_000,maxBuffer:64*1024});
        assert.equal(prepared.stdout,'');
      }
      // Fixture generation, actual first-sync and cleanup have separate work;
      // this outer harness is not the original production preparation clock.
      stage='native_child';const result=await execute(process.execPath,['--test','--test-name-pattern',`\\[${scenario.name}\\]`,fileURLToPath(import.meta.url)],{env,timeout:720000,maxBuffer:1024*1024});
      assert.match(result.stdout,/NATIVE_OWNER_COMPANY_CHAIN_EXECUTED/);
      for(const line of result.stdout.split('\n')){
        const record=line.replace(/^# /u,'');
        if(record.startsWith('{"fixture":'))console.log(record);
      }
    }catch(error){
      // Only synthetic fixture diagnostics. Do not emit a child environment,
      // Keychain values, private-state files or captured production output.
      childInterrupted=stage==='native_child' && Boolean(error.killed||error.signal);
      if(childInterrupted){
        // The child's stdout can contain just the TAP header. Its last closed
        // stage is independent of test output buffering and contains no args.
        const observed=await fs.readFile(path.join(root,'native-stage'),'utf8').catch(()=>null);
        throw Error(JSON.stringify({stage,observed,exit:error.code,signal:error.signal??null,killed:error.killed===true}));
      }
      throw Error(String(error.stdout??'').slice(-10000)||JSON.stringify({stage,exit:error.code,signal:error.signal??null,stderrBytes:Buffer.byteLength(error.stderr??''),categories:[...new Set(String(error.stderr??'').match(/ERR_[A-Z_]+|MODULE_NOT_FOUND|SyntaxError|TypeError|Keychain|keychain|denied|interaction/g)??[])]}));
    }
    return;
  }
  const {openNativeCompanyScenario}=await import('./fixtures/assistant-company-context/native-context.mjs');
  const {startCompanyScenarioBackend}=await import('./fixtures/assistant-company-context/backend.mjs');
  const {resolveAssistantCompanyEncryptionDevice}=await import('../host-runtime/scripts/trelio-assistant-private.mjs');
  const {buildRuntimeSessionProof}=await import('../host-runtime/scripts/trelio-runtime-session.mjs');
  const {runAssistantSetupMcp,createForwardingAssistantMcp,createAssistantWorkspaceExecutor,requestCurrentAssistantRuntime}=await import('../host-runtime/scripts/trelio-assistant-entry.mjs');
  const root=await fs.realpath(process.env.HOME);
  const markStage=stage=>fs.writeFile(path.join(root,'native-stage'),stage,{mode:0o600});
  await markStage('fixture_setup');
  const identity={schemaVersion:1,origin:'https://trelio.ru',assistantId:randomUUID(),deviceId:randomUUID()};
  const pass={schemaVersion:1,kind:'source_intake',...identity,companyId:randomUUID(),sourceId:randomUUID(),sourceRevision:1,
    passId:randomUUID(),deliveryId:randomUUID(),eventId:randomUUID(),threadId:randomUUID()};delete pass.origin;
  const key=generateKeyPairSync('ed25519'),credential='tda_'+randomBytes(32).toString('base64url');
  // Fixed native owner session covers cold preparation. Polls never move this
  // expiry or a worker's own 45s/10min clock; terminal-intake checks stay live.
  const state={runtimeSessionId:randomUUID(),expiresAt:new Date(Date.now()+30*60_000).toISOString(),
    privateKeyPkcs8:key.privateKey.export({type:'pkcs8',format:'der'}).toString('base64url'),
    observation:{schemaVersion:1,clientFamily:'codex',modelId:'gpt-6.1-sol',effortLevel:'high',evidenceLevel:'local_observed',source:'codex_hook'}};
  let expireStalledPreparation=()=>{};
  const backend=await startCompanyScenarioBackend({identity,pass,credential,root,fileCount:scenario.files,
    onStalledBuild:build=>expireStalledPreparation(build),
    stallAttempts:scenario.stallAttempts,refuse:scenario.refuse===true,unknownCode:scenario.unknownCode===true,slowExact:scenario.slowExact===true,
    runtimePublicKey:key.publicKey.export({type:'spki',format:'pem'})});
  let nativeClosed=false;
  t.after(async()=>{
    await backend.close();
    if(nativeClosed)await fs.writeFile(path.join(root,'native-closed'),'',{mode:0o600});
  });
  const configuration={schema:'trelio.test.company-context/v1',root,server:backend.url,identity,
    caseName:scenario.nativeCase??scenario.name,...(scenario.legacyWarm?{slowLegacyGenerationRead:true}:{}),
    ...(scenario.name==='owned-timeout-resume'?{slowRecoveredWarmSearch:true}:{})};
  const native=await openNativeCompanyScenario(configuration);
  const configFile=path.join(root,'scenario.json'),loader=path.join(root,'loader.mjs');
  await fs.writeFile(configFile,JSON.stringify(configuration),{mode:0o600});
  const fixtureModule=new URL('./fixtures/assistant-company-context/native-context.mjs',import.meta.url).href;
  const entry=new URL('../host-runtime/scripts/trelio-assistant-entry.mjs',import.meta.url).href;
  await fs.writeFile(loader,`import fs from 'node:fs/promises';import {runAssistantEntry} from ${JSON.stringify(entry)};
    import {openNativeCompanyScenario} from ${JSON.stringify(fixtureModule)};
    const scenario=await openNativeCompanyScenario(JSON.parse(await fs.readFile(${JSON.stringify(configFile)},'utf8')));
    try{await runAssistantEntry(['request'],{executeRequest:scenario.execute});}finally{scenario.close();}`);
  let running,releaseCreationLock=null,heldCreationLock=null;const children=new Set(),input=new PassThrough(),output=new PassThrough(),responses=[];let buffer='';
  try{
    await native.seed({credential,pass,runtime:{schemaVersion:1,passId:pass.passId,threadId:pass.threadId,state}});
    const {resolveWorkspaceBridgeConfigDirectory}=await import('../host-runtime/scripts/trelio-workspace.mjs');
    const {withRuntimeStateLock}=await import('../host-runtime/scripts/trelio-runtime-session.mjs');
    const lockDirectory=path.join(native.host.configurationDirectory??resolveWorkspaceBridgeConfigDirectory(),'digital-assistants','runtime-locks');
    let creationLock;
    const managed=await native.context(()=>resolveAssistantCompanyEncryptionDevice({identity,companyId:pass.companyId,
      store:native.store,lockDirectory,assertCurrent:()=>native.client.readSourceIntake({companyId:pass.companyId,sourceId:pass.sourceId,intakeId:pass.passId}),
      lock:(file,action)=>{creationLock=file;return withRuntimeStateLock(file,action);}}));
    await markStage('build_encrypted_fixture');
    await backend.setManagedDevice(managed);
    await markStage('start_facade');
    const {resolveMirrorPaths}=await import('../host-runtime/scripts/trelio-local-context.mjs');
    const paths=await native.withProfile(async()=>resolveMirrorPaths({origin:identity.origin,companyId:pass.companyId}),
      {encryptedCompanyContext:backend.descriptor('search')});
    const operations=[];let legacyFacade=false;
    const request=async(raw,options)=>{
      if(legacyFacade&&raw.operation==='call'&&raw.name==='search')raw={...raw,prepareCompanySearch:true};
      // Existing v3.27.5 facades forward fetch without a preparation hint and
      // cannot consume ABI3. Exercise that exact old wire, not a fresh facade.
      if(scenario.legacyFetch&&raw.operation==='call'&&raw.name==='fetch'){
        const {prepareCompanySearch:_newHint,...legacy}=raw;raw=legacy;
      }
      // The facade maps a worker refusal to a safe public code. Retain the
      // stage and elapsed time of the test's own invocation, never its args.
      const invocation={operation:raw.operation,started:Date.now()};
      operations.push(invocation);
      try{
        const result=await requestCurrentAssistantRuntime(raw,{...options,environment:process.env,resolveLoader:async()=>loader,
          spawnProcess:(...args)=>{const child=spawn(...args);children.add(child);child.once('close',()=>children.delete(child));return child;}});
        invocation.completionVersion=result?._meta?.['trelio/assistant-company-read']?.schemaVersion??null;
        return result;
      }catch(error){
        invocation.error=/^(ASSISTANT_|TRELIO_)[A-Z0-9_]{1,100}$/u.test(error.code??'')?error.code:'unclassified';
        invocation.aborted=options?.signal?.aborted===true;
        throw error;
      }finally{invocation.elapsedMs=Date.now()-invocation.started;}
    };
    let injectedPreparationTimeouts=0;
    if(scenario.stallAttempts){
      // Recovery origin is THIS parent's exact timer/signal, not a public
      // timeout code emitted by a different short private invocation. Shorten
      // only the planned stalled attempts' original600s timers. Expire each
      // exact callback AFTER its real HTTP body is pending, not after an
      // arbitrary ten seconds of native setup on a loaded runner. Recovered
      // and later warm queries retain their original production clocks.
      const originalSetTimeout=globalThis.setTimeout;
      const faults=[];
      t.mock.method(globalThis,'setTimeout',(callback,delay,...args)=>{
        const timer=originalSetTimeout(callback,delay,...args);
        if(delay===600000&&faults.length<scenario.stallAttempts)faults.push({timer,callback,args,expired:false});
        return timer;
      });
      expireStalledPreparation=async build=>{
        const fault=faults[build-1];
        assert.ok(fault,'a stalled build must have its own original query timer');
        if(fault.expired)return;
        // The scenario asserts reuse of eight COMPLETED encrypted cache
        // entries. Their network responses alone are insufficient: file
        // workers may still be publishing them when the next body stalls.
        // Observe only atomic final filenames in this disposable scope before
        // cancelling, so the fault cannot erase an in-flight cache write.
        const wait=AbortSignal.timeout(30000);
        for(;;){
          wait.throwIfAborted();
          const cached=(await fs.readdir(path.join(paths.root,'search-files-v1'))).filter(name=>/^[a-f0-9]{64}\.json$/u.test(name));
          if(cached.length>=8)break;
          await new Promise(resolve=>setTimeout(resolve,25));
        }
        // Publish an occupied enrollment lock at the exact real locator
        // after the first child opened its key and cached the expected prefix.
        // The resumed child may read the atomically stored identity but cannot
        // join or sweep another enrollment's lock.
        if(scenario.name==='owned-timeout-resume'){
          const acquired=Promise.withResolvers(),release=Promise.withResolvers();
          releaseCreationLock=release.resolve;
          heldCreationLock=native.context(()=>withRuntimeStateLock(creationLock,async()=>{
            acquired.resolve();
            await release.promise;
          }));
          await Promise.race([acquired.promise,heldCreationLock]);
        }
        fault.expired=true;injectedPreparationTimeouts++;
        clearTimeout(fault.timer);
        queueMicrotask(()=>fault.callback(...fault.args));
      };
    }
    // Use the ordinary poll wait. A 2-ms wait here starts a fresh signed
    // admission for almost every pending read of the same encrypted index.
    const directory=path.join(root,'native-context'),workspace=await createAssistantWorkspaceExecutor({configDirectory:directory});
    output.on('data',chunk=>{buffer+=chunk;for(;;){const end=buffer.indexOf('\n');if(end<0)break;responses.push(JSON.parse(buffer.slice(0,end)));buffer=buffer.slice(end+1);}});
    running=runAssistantSetupMcp({input,output,preservePlugin:()=>null,scheduleMaintenance:()=>null,createWorkspace:()=>workspace,
      // Preserve the real facade's shared executor factory, including its
      // retained error accounting and EOF cleanup. Replacing this inner
      // factory would hide that instance from the actual serial MCP owner.
      createMcp:options=>createForwardingAssistantMcp({...options,request,configurationDirectory:directory})});
    let sequence=0;
    const send=async(method,params)=>{
      const id=++sequence;input.write(JSON.stringify({jsonrpc:'2.0',id,method,...(params?{params}:{})})+'\n');
      // Collect the facade's own 45s cancellation too; a fixture collection
      // race must not hide its exact result at that same millisecond. No
      // production signal/private-session/HTTP clock is changed here.
      const limit=Date.now()+75000;while(Date.now()<limit){const value=responses.find(row=>row.id===id);if(value)return value;await new Promise(resolve=>setTimeout(resolve,10));}
      assert.fail('Original serial MCP request did not settle');
    };
    await send('initialize');
    const locator={companyId:pass.companyId,sourceId:pass.sourceId,intakeId:pass.passId};
    const call=(name,args)=>send('tools/call',{name,arguments:{...args,intakePass:locator,runtimeSessionProof:buildRuntimeSessionProof({state,toolName:name})}});
    if(scenario.taskOnlyRefinement){
      // The facade's first list uses the already-active intake and the
      // worker's ordinary native company catalogue. No status call is needed
      // to discover or execute the authorised encrypted task-only read.
      const initialCatalogue=await send('tools/list');
      const definitions=new Map(initialCatalogue.result.tools.map(tool=>[tool.name,tool.description]));
      assert.equal(definitions.get('search'),'Synthetic native company search');
      assert.equal(definitions.get('search_tasks'),'Synthetic native task refinement');
      assert.equal(definitions.get('get_task_activity'),'Synthetic current discussion');
      assert.ok(definitions.has('resolve_assistant_intake'));
      const result=await call('search_tasks',{companySlugs:['synthetic'],queries:['weekend']});
      assert.equal(result.result?.isError,undefined,JSON.stringify(result.result));
      assert.match(JSON.stringify(result.result.structuredContent.tasks),/Synthetic weekend journey/);
      assert.equal(backend.counts.fileReads,0,'task refinement must not download unrelated Workspace ciphertext');
      assert.equal(backend.counts.builds,0,'a task-only query never launches the full company file index');
      await assert.rejects(fs.lstat(paths.pointer),{code:'ENOENT'},'the task-only snapshot is never published as a complete company mirror');
      const comment=await call('search_tasks',{companySlugs:['synthetic'],queries:['CURRENT_SYNTHETIC_PLAN']});
      assert.equal(comment.result.isError,undefined);
      assert.equal(comment.result.structuredContent.tasks.length,1,'current comment-only evidence stays in the native task corpus');
      assert.equal((await call('search_tasks',{companySlugs:['foreign'],queries:['weekend']})).result.isError,true);
      backend.setMode('generation_churn');
      const manifestsBefore=backend.counts.manifests;
      const conflict=await call('search_tasks',{companySlugs:['synthetic'],queries:['weekend']});
      assert.equal(conflict.result.isError,true);
      assert.match(conflict.result.structuredContent.code,/LOCAL_CONTEXT_GENERATION_CHANGED$/);
      assert.equal(backend.counts.manifests-manifestsBefore,6,'three complete native manifest pairs bound task-only snapshot recovery');
      await assert.rejects(fs.lstat(paths.pointer),{code:'ENOENT'});
      backend.setMode('ready');
      backend.setMode('recipient_revoked');
      assert.equal((await call('search_tasks',{companySlugs:['synthetic'],queries:['weekend']})).result.isError,true);
      backend.setMode('ready');backend.setClosed(true);
      assert.equal((await call('search_tasks',{companySlugs:['synthetic'],queries:['weekend']})).result.isError,true);
      backend.assertClean();assert.equal(backend.counts.fileReads,0);assert.equal(backend.counts.mutations,0);
      assert.deepEqual(await native.host.readActivePass(),pass);
      console.log('NATIVE_OWNER_COMPANY_CHAIN_EXECUTED');return;
    }
    let search,terminal;
    const coldStarted=Date.now();
    await markStage('cold_search');
    for(let poll=0;poll<1200;poll++){
      const result=await call('search',{queries:['weekend']});backend.assertClean();
      if(result.result?.isError){terminal=result.result;break;}
      assert.equal(result.error,undefined);assert.equal(result.result?.isError,undefined,
        JSON.stringify(result.result)+' '+await fs.readFile(path.join(root,'fixture-diagnostics.jsonl'),'utf8').catch(()=>''));
      if(result.result?.structuredContent?.state==='preparing'){await new Promise(resolve=>setTimeout(resolve,25));continue;}
      search=result.result;break;
    }
    backend.assertClean();
    assert.equal(injectedPreparationTimeouts,scenario.stallAttempts,'only the intentionally stalled attempts expire their original query timer');
    if(scenario.stallAttempts===2||scenario.refuse){
      assert.ok(terminal,'an ordinary refusal/second owned deadline is terminal, never an empty search');
      const code=terminal.structuredContent.code;
      if(scenario.stallAttempts===2)assert.equal(code,'ASSISTANT_COMPANY_CONTEXT_PREPARATION_TIMED_OUT');
      else assert.equal(code,scenario.unknownCode?'ASSISTANT_COMPANY_CONTEXT_TRELIO_BACKEND_HTTP_403':'ASSISTANT_COMPANY_CONTEXT_ACCESS_DENIED');
      assert.doesNotMatch(code,/INVALID_RESPONSE|SETUP_UNAVAILABLE/u);
      assert.doesNotMatch(JSON.stringify(terminal),/SYNTHETIC_PRIVATE_REFUSAL_CANARY|setupRecovery|statusCode/u);
      const builds=backend.counts.builds;
      for(let repeat=0;repeat<2;repeat++){
        const result=await call('search',{queries:['weekend']});
        assert.equal(result.result.structuredContent.code,code);
      }
      assert.equal(backend.counts.builds,builds,'a retained refusal cannot admit a third/new preparation');
      assert.equal(builds,scenario.stallAttempts||1);
      assert.equal(injectedPreparationTimeouts,scenario.stallAttempts);
      assert.equal(backend.counts.stalledBuilds,scenario.stallAttempts,'each deadline must cancel an actual pending synthetic response');
      await assert.rejects(fs.lstat(paths.pointer),{code:'ENOENT'},'an incomplete/failed generation is never published');
      if(scenario.stallAttempts===2){
        // The actual serial MCP error must provide executable, ordinary read
        // nextCalls. Following them consumes NEW native proofs and selects
        // the current task corpus without starting a third full file index.
        const recovery=terminal.structuredContent.recovery;
        assert.deepEqual(recovery.nextCall,{tool:'get_assistant_status',arguments:{view:'company_context'}});
        assert.deepEqual(recovery.taskSearchNextCall,{tool:'search_tasks',arguments:{companySlugs:['synthetic'],queries:['weekend'],limit:10}});
        assert.doesNotMatch(JSON.stringify(recovery),/runtimeSessionProof|intakePass|taskPass|binding|descriptor/);
        assert.equal((await call(recovery.nextCall.tool,recovery.nextCall.arguments)).result.isError,undefined);
        const filesBeforeRefinement=backend.counts.fileReads;
        const refined=await call(recovery.taskSearchNextCall.tool,recovery.taskSearchNextCall.arguments);
        assert.equal(refined.result?.isError,undefined,JSON.stringify(refined.result));
        assert.match(JSON.stringify(refined.result.structuredContent.tasks),/Synthetic weekend journey/);
        assert.equal(backend.counts.fileReads,filesBeforeRefinement);
        assert.equal(backend.counts.builds,builds,'refinement never acquires a full-index budget');
        await assert.rejects(fs.lstat(paths.pointer),{code:'ENOENT'});
      }else assert.equal(terminal.structuredContent.recovery,undefined,'ordinary/unknown refusals retain their hard boundary');
      console.log('NATIVE_OWNER_COMPANY_CHAIN_EXECUTED');return;
    }
    assert.ok(search,JSON.stringify({reason:'cold_preparation_did_not_complete',
      terminal:terminal?.structuredContent?.code??null,requests:operations.slice(-6),
      fileReads:backend.counts.fileReads,nativeAdmissions:backend.counts.nativeAdmissions,
      diagnostics:await fs.readFile(path.join(root,'fixture-diagnostics.jsonl'),'utf8').catch(()=>null)}));
    assert.ok(operations.some(value=>value.operation==='company_context_search'),JSON.stringify(operations));
    assert.equal((await fs.lstat(paths.pointer)).isFile(),true,'READY requires a complete published generation');
    if(scenario.files===3000)assert.ok(backend.counts.ciphertextBytes>142*1024*1024,'cold input retains representative encrypted volume');
    assert.equal(backend.counts.builds,scenario.stallAttempts+1);
    assert.equal(injectedPreparationTimeouts,scenario.stallAttempts);
    assert.equal(backend.counts.stalledBuilds,scenario.stallAttempts);
    if(heldCreationLock){
      assert.equal((await fs.lstat(creationLock+'.lock')).isDirectory(),true,'the reader cannot remove the enrollment lock');
      releaseCreationLock();
      await heldCreationLock;
    }
    for(let index=0;index<8;index++)assert.equal(backend.fileHits(index),1,'completed exact-head cache survives a bounded failed child');
    console.log(JSON.stringify({fixture:scenario.name,files:scenario.files,elapsedMs:Date.now()-coldStarted,
      nativeAdmissions:backend.counts.nativeAdmissions,ciphertextBytes:backend.counts.ciphertextBytes}));
    assert.match(JSON.stringify(search),/Synthetic weekend journey/);
    // A selected exact read may refresh the SAME large company generation.
    // Its genuine child, not a native 30s MCP callback, owns that read. Each
    // poll independently consumes fresh native proof and never repeats it.
    await markStage('exact_reads');
    let exact;
    for(let poll=0;poll<1200;poll++){
      exact=await call('fetch',{id:`task:synthetic/${backend.projectSlug}/1`});
      if(exact.result?.structuredContent?.state!=='preparing')break;
      assert.equal(exact.result.structuredContent.nextCall.tool,'fetch');
      await new Promise(resolve=>setTimeout(resolve,25));
    }
    assert.notEqual(exact.result?.isError,true,JSON.stringify(exact));
    assert.notEqual(exact.result?.structuredContent?.state,'preparing');
    backend.assertClean();
    assert.match(JSON.stringify(exact),/OLD_SYNTHETIC_DESCRIPTION/);
    let document;
    for(let poll=0;poll<1200;poll++){
      document=await call('fetch',{id:`context:registry:${backend.registryId}`});
      if(document.result?.structuredContent?.state!=='preparing')break;
      assert.equal(document.result.structuredContent.nextCall.tool,'fetch');
      await new Promise(resolve=>setTimeout(resolve,25));
    }
    assert.notEqual(document.result?.isError,true,JSON.stringify(document));
    if(scenario.legacyFetch)assert.equal(backend.counts.fetchManifestReads,0,'old-facade exact sources never refresh a whole-company manifest');
    assert.match(JSON.stringify(document),/SYNTHETIC_EXACT_REGISTRY_ROW/,
      'a context-document fetch uses the SAME owned reader after the selected task');
    if(scenario.legacyFetch){
      for(const mode of ['document_revoked','rules_denied','document_changed','rules_incomplete']){
        backend.setMode(mode);
        const refused=await call('fetch',{id:`context:registry:${backend.registryId}`});
        assert.equal(refused.result?.isError,true,mode);
        assert.doesNotMatch(JSON.stringify(refused),/SYNTHETIC_EXACT_REGISTRY_ROW|Synthetic complete rules/,
          'late ACL/revision/incomplete-authority refusal cannot return cached source text');
      }
      backend.setMode('ready');
    }
    const current=await call('get_task_activity',{companySlug:'synthetic',projectSlug:backend.projectSlug,taskNumber:1});
    backend.assertClean();
    assert.match(JSON.stringify(current),/CURRENT_SYNTHETIC_PLAN/);
    const filesRead=backend.counts.fileReads;
    await markStage('warm_search');
    let second;
    for(let poll=0;poll<1200;poll++){
      second=await call('search',{queries:[`COLD_VOLUME_CANARY_${scenario.files-1}`]});
      assert.notEqual(second.result?.isError,true,JSON.stringify(second.result));
      if(second.result?.structuredContent?.state!=='preparing')break;
      await new Promise(resolve=>setTimeout(resolve,25));
    }
    // nextCall repeats the query, so matching the whole envelope would accept
    // a PREPARING response as a false positive. Require actual material data.
    assert.notEqual(second.result?.structuredContent?.state,'preparing');
    assert.match(JSON.stringify(second.result.structuredContent.results),new RegExp(`COLD_VOLUME_CANARY_${scenario.files-1}`));
    if(scenario.name==='owned-timeout-resume'){
      const diagnostics=(await fs.readFile(path.join(root,'fixture-diagnostics.jsonl'),'utf8')).trim().split('\n').map(line=>JSON.parse(line));
      assert.ok(diagnostics.some(row=>row.operation==='company_context_search'&&row.slowWarmReads===1),
        'the recovered warm query must really outlive the fault-only ten-second budget');
      assert.equal(injectedPreparationTimeouts,1,'ordinary warm search cannot acquire another artificial deadline');
    }
    assert.ok(operations.filter(value=>value.operation==='company_context_validate').length>=2);
    if(scenario.legacyWarm){
      legacyFacade=true;
      let legacy;
      for(let poll=0;poll<1200;poll++){
        legacy=await call('search',{queries:['weekend']});
        assert.notEqual(legacy.result?.isError,true,JSON.stringify(legacy.result));
        if(legacy.result?.structuredContent?.state!=='preparing')break;
        await new Promise(resolve=>setTimeout(resolve,25));
      }
      assert.match(JSON.stringify(legacy.result.structuredContent.results),/Synthetic weekend journey/);
      const diagnostic=(await fs.readFile(path.join(root,'fixture-diagnostics.jsonl'),'utf8')).trim().split('\n').map(line=>JSON.parse(line));
      const legacyRead=diagnostic.filter(value=>value.operation==='company_context_read'&&Number.isInteger(value.generationReads));
      assert.equal(legacyRead.length,1);assert.equal(legacyRead[0].generationReads,1,'one invocation must not decrypt the same complete mirror twice');
      assert.equal(legacyRead[0].scratchInventories,0,'an unchanged native generation cannot rescan the entire file scratchpad');
      legacyFacade=false;
    }
    assert.equal(backend.counts.fileReads,filesRead,'a second question reuses only the COMPLETE accepted-head mirror');
    backend.setMode('recipient_revoked');
    const changed=await call('search',{queries:['weekend']});
    assert.equal(changed.result.isError,true,'a revoked native recipient cannot borrow the complete warm mirror');
    assert.equal(backend.counts.fileReads,filesRead);
    backend.setMode('ready');backend.setClosed(true);
    const closed=await call('fetch',{id:`task:synthetic/${backend.projectSlug}/1`});
    assert.equal(closed.result.isError,true,'a closed original intake cannot borrow the warm mirror');
    backend.assertClean();assert.ok(backend.counts.nativeAdmissions>=3);assert.ok(backend.counts.exact>0);assert.ok(backend.counts.current>0);
    assert.equal(backend.counts.mutations,0);assert.deepEqual(await native.host.readActivePass(),pass);
    console.log('NATIVE_OWNER_COMPANY_CHAIN_EXECUTED');
  }finally{
    releaseCreationLock?.();
    await heldCreationLock?.catch(()=>{ /* retain the original assertion on failure */ });
    input.end();if(running)await running;
    for(const child of children){const closed=new Promise(resolve=>child.once('close',resolve));child.kill();await closed;}
    native.close();
    nativeClosed=true;
  }
});
