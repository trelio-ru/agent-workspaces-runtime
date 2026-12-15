import assert from 'node:assert/strict';
import test from 'node:test';
import { EventEmitter } from 'node:events';
import { PassThrough, Readable } from 'node:stream';
import { executeAssistantRuntimeRequest, assistantHealthCompatibility, assistantHealthFailure, assistantHealthyBoundary, maintainAssistantHost, requestCurrentAssistantRuntime, reportAssistantMaintenanceFailure, reportAssistantDispatchRecovery } from '../host-runtime/scripts/trelio-assistant-entry.mjs';
import { runAssistantEntry, runAssistantBackground } from '../host-runtime/scripts/trelio-assistant-entry.mjs';
import { maintainAssistantCodexDesktop, validateAssistantCodexUpdate, compareCodexDesktopVersions,
  downloadCodexDesktop, CODEX_UPDATE_INTERVAL, ASSISTANT_CODEX_UPDATE_SCRIPT, runAssistantWindowsCodexUpdate,
  runAssistantWindowsCodexService, maintainAssistantBackgroundRecovery } from '../host-runtime/scripts/trelio-assistant-setup.mjs';
import { runProductionAssistantCodexMaintenance, runProductionAssistantPluginMaintenance, runProductionAssistantBackgroundRecovery, runAssistantBackgroundTick } from '../host-runtime/scripts/trelio-assistant-entry.mjs';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createAssistantHostState } from '../host-runtime/scripts/trelio-assistant-hook.mjs';
import {retainLoadedCodexPluginInstallation,readCodexPluginUpdateInventory,prepareAssistantCodexPluginRollbackHost} from '../host-runtime/scripts/trelio-workspace.mjs';

const versions={pluginVersion:'3.2.3',hostRuntimeVersion:'5.0.0'};

test('a stale catalogue cannot escape the exact Workspace draft recovery boundary',async()=>{
  const draft={workspaceId:randomUUID(),runId:randomUUID()},calls=[];
  const health={revision:1,code:'ready',compatibility:{minimumPluginVersion:'3.0.0',minimumRuntimeVersion:null}};
  const run=(name,args)=>executeAssistantRuntimeRequest({operation:'call',name,arguments:args},{
    context:async action=>action({identity:{},readHealth:async()=>health,reportHealth:async()=>health},{}),
    versions:()=>versions,readDraftRecovery:async()=>draft,
    proxyFor:async()=>({callTool:async(name,args)=>{calls.push({name,args});return {content:[]};}}),
  });
  const complete={workspaceId:draft.workspaceId,acceptedRunId:draft.runId,goalState:'completed',noChange:false};
  for(const [name,args] of [
    ['use_assistant_browser',{}],
    ['create_comment',{}],
    ['prepare_assistant_workspace_run',{workspaceId:draft.workspaceId}],
    ['prepare_assistant_workspace_run',{...draft,relatedWorkspaceIds:[randomUUID()]}],
    ['continue_assistant_workspace_action',{operation:'skill_run',runIdentity:draft}],
    ['continue_assistant_workspace_action',{operation:'finish',runIdentity:draft,parameters:{taskOutcome:'work_completed'}}],
    ['continue_assistant_workspace_action',{operation:'open',parameters:{...draft,runId:randomUUID()}}],
    ['complete_assistant_pass',{...complete,processedSourceReferences:[{}]}],
    ['complete_assistant_pass',{...complete,acceptedRunId:randomUUID()}],
  ])await assert.rejects(run(name,args),{code:'ASSISTANT_CAPABILITY_UNAVAILABLE'});
  assert.equal(calls.length,0,'rejected actions never reach the native client');
  await run('prepare_assistant_workspace_run',draft);
  await run('continue_assistant_workspace_action',{operation:'open',parameters:draft});
  await run('continue_assistant_workspace_action',{operation:'finish',runIdentity:draft,parameters:{taskOutcome:'no_status_change'}});
  await run('complete_assistant_pass',complete);
  assert.deepEqual(calls.map(call=>call.name),['prepare_assistant_workspace_run','continue_assistant_workspace_action',
    'continue_assistant_workspace_action','complete_assistant_pass']);
});

test('an accepted Workspace recovery can confirm only the exact accepted head without opening the Run',async()=>{
  const draft={workspaceId:randomUUID(),runId:randomUUID(),acceptedHead:'a'.repeat(40)},calls=[];
  const health={revision:1,code:'ready',compatibility:{minimumPluginVersion:'3.0.0',minimumRuntimeVersion:null}};
  const run=(name,args)=>executeAssistantRuntimeRequest({operation:'call',name,arguments:args},{
    context:async action=>action({identity:{},readHealth:async()=>health,reportHealth:async()=>health},{}),
    versions:()=>versions,readDraftRecovery:async()=>draft,
    proxyFor:async()=>({callTool:async name=>{calls.push(name);return {content:[]};}}),
  });
  const complete={workspaceId:draft.workspaceId,acceptedRunId:draft.runId,workspaceHead:draft.acceptedHead,goalState:'active',noChange:false};
  for(const [name,args] of [
    ['prepare_assistant_workspace_run',draft],
    ['continue_assistant_workspace_action',{operation:'open',parameters:draft}],
    ['use_assistant_workspace_files',{runIdentity:draft,command:{action:'replace'}}],
    ['complete_assistant_pass',{...complete,workspaceHead:'b'.repeat(40)}],
    ['complete_assistant_pass',{...complete,processedSourceReferences:[{}]}],
    ['complete_assistant_pass',{...complete,goalState:'cancelled'}],
  ])await assert.rejects(run(name,args),{code:'ASSISTANT_CAPABILITY_UNAVAILABLE'});
  assert.deepEqual(calls,[]);
  await run('complete_assistant_pass',complete);
  assert.deepEqual(calls,['complete_assistant_pass']);
});

test('interrupted finish settlement keeps existing files and settled task actions read-only',async()=>{
  const runIdentity={workspaceId:randomUUID(),runId:randomUUID()},calls=[];
  const draft={...runIdentity,finishPending:true};
  const health={revision:1,code:'ready',compatibility:{minimumPluginVersion:'3.0.0',minimumRuntimeVersion:null}};
  const run=(name,args)=>executeAssistantRuntimeRequest({operation:'call',name,arguments:args},{
    context:async action=>action({identity:{},readHealth:async()=>health,reportHealth:async()=>health},{}),
    versions:()=>versions,readDraftRecovery:async()=>draft,
    proxyFor:async()=>({callTool:async name=>{calls.push(name);return {content:[]};}}),
  });
  const complete={workspaceId:draft.workspaceId,acceptedRunId:draft.runId,workspaceHead:'a'.repeat(40),
    goalState:'waiting_owner',noChange:false};
  for(const [name,args] of [
    ['ask_assistant_owner',{}],['update_task_control',{}],['use_assistant_browser',{}],
    ['use_assistant_workspace_files',{runIdentity,command:{action:'replace',path:'WORK.md',text:'edit',expectedSha256:null}}],
    ['continue_assistant_workspace_action',{operation:'checkpoint',runIdentity,parameters:{type:'draft'}}],
    ['complete_assistant_pass',{...complete,workspaceHead:'unknown'}],
    ['complete_assistant_pass',{...complete,processedSourceReferences:[{}]}],
    ['complete_assistant_pass',{...complete,goalState:'cancelled'}],
  ])await assert.rejects(run(name,args),{code:'ASSISTANT_CAPABILITY_UNAVAILABLE'});
  assert.deepEqual(calls,[]);
  await run('continue_assistant_workspace_action',{operation:'status',runIdentity,parameters:{}});
  await run('use_assistant_workspace_files',{runIdentity,command:{action:'read',path:'WORK.md'}});
  await run('complete_assistant_pass',complete);
  assert.deepEqual(calls,['continue_assistant_workspace_action','use_assistant_workspace_files','complete_assistant_pass']);
});

test('the registered supervisor survives failed startup reads without an MCP or a premature business tick',async()=>{
  for(const stage of ['identity','registration']){
    const controller=new AbortController(),identity={assistantId:randomUUID(),deviceId:randomUUID(),origin:'https://trelio.ru'};
    const calls=[];let failed=false,waits=0,closed=0;
    const failOnce=name=>{if(stage===name&&!failed){failed=true;throw Object.assign(new Error('PRIVATE_STARTUP_DETAIL'),
      {code:name==='identity'?'ASSISTANT_PRIVATE_UNAVAILABLE':'ASSISTANT_BACKGROUND_READBACK_FAILED'});}};
    const result=await runAssistantBackground({signal:controller.signal,
      readHost:async()=>{calls.push('identity');failOnce('identity');return {identity,activation:null};},
      verifyRegistration:async()=>{calls.push('registration');failOnce('registration');},
      preservePlugin:()=>({ready:Promise.resolve().then(()=>{calls.push('preservation');}),close:async()=>{closed++;}}),
      recordSupervisor:async()=>{calls.push('supervisor_record');},
      startConsoleIcon:async()=>({close:async()=>{calls.push('icon_closed');}}),
      request:async request=>{calls.push(request.operation);if(request.operation==='background_tick')controller.abort();return {state:'ready'};},
      reportFailure:async()=>{calls.push('report');},maintainUnavailableWorker:async()=>{throw new Error('Startup must not enter GUI/plugin maintenance');},
      wait:async milliseconds=>{assert.equal(milliseconds,300_000);assert(!calls.includes('background_tick'));waits++;},
    });
    assert.equal(result.state,'stopped');assert.equal(waits,1,stage);assert.equal(calls.filter(value=>value==='background_tick').length,1);
    assert(calls.indexOf('report')<calls.indexOf('background_tick'),'business work must remain behind every successful startup gate');
    assert.equal(calls.filter(value=>value==='supervisor_record').length,1);
    assert.equal(closed,1);
  }
});

test('startup read failures retain the OS clock but never adopt a changed identity, bypass registration or start work on abort',async()=>{
  const identity={assistantId:randomUUID(),deviceId:randomUUID(),origin:'https://trelio.ru'};
  for(const ending of ['abort','replacement','rebind']){
    const controller=new AbortController();let reads=0,waits=0,requests=0,preservations=0;
    const result=await runAssistantBackground({signal:controller.signal,
      readHost:async()=>({identity:ending==='rebind'&&reads++?{...identity,deviceId:randomUUID()}:identity,
        activation:ending==='replacement'&&waits?{stage:'pending_owner'}:null}),
      verifyRegistration:async()=>{throw Object.assign(new Error('PRIVATE_NATIVE_DETAIL'),{code:'ASSISTANT_BACKGROUND_READBACK_FAILED'});},
      preservePlugin:()=>{preservations++;throw new Error('Unverified registration must not preserve/execute another shell');},
      request:async()=>{requests++;throw new Error('Unverified registration must not run even maintenance');},
      reportFailure:async()=>{throw new Error('A diagnostic outage must not kill the supervisor');},
      wait:async milliseconds=>{assert.equal(milliseconds,300_000);waits++;if(ending==='abort')controller.abort();if(waits>1)throw new Error('Changed identities must stop');},
    });
    assert.equal(result.state,'stopped');assert.equal(waits,1);assert.equal(requests,0);assert.equal(preservations,0);
  }
});

test('startup retry never repeats code publication, a structural write, or a definitive OS/private refusal',async()=>{
  const identity={assistantId:randomUUID(),deviceId:randomUUID(),origin:'https://trelio.ru'};
  for(const stage of ['registration','identity','preservation','supervisor_record']){
    for(const code of stage==='registration'?['ASSISTANT_BACKGROUND_CONFLICT','ASSISTANT_BACKGROUND_ACCESS_DENIED','ASSISTANT_BACKGROUND_NOT_INSTALLED','ASSISTANT_PRIVATE_UNAVAILABLE','FOREIGN_ERROR']
      :stage==='identity'?['ASSISTANT_PRIVATE_CORRUPT','ASSISTANT_HOST_NOT_CONFIGURED','ASSISTANT_BACKGROUND_READBACK_FAILED']:['ASSISTANT_BACKGROUND_READBACK_FAILED']){
      let calls=0,requests=0,waits=0;
      const failure=()=>{calls++;throw Object.assign(new Error('PRIVATE_UNKNOWN_EFFECT'),{code});};
      await assert.rejects(runAssistantBackground({readHost:async()=>{if(stage==='identity')failure();return {identity,activation:null};},
        verifyRegistration:async()=>{if(stage==='registration')failure();},
        preservePlugin:()=>({ready:Promise.resolve().then(()=>{if(stage==='preservation')failure();}),close:async()=>{}}),
        recordSupervisor:async()=>{if(stage==='supervisor_record')failure();},
        request:async()=>{requests++;},wait:async()=>{waits++;throw new Error('A refusal or unknown write cannot be retried');},
      }),{code});
      assert.equal(calls,1);assert.equal(waits,0);assert.equal(requests,0);
    }
  }
});

test('repeated temporary startup reads retain their clock beyond the finite OS crash count, with zero premature work',async()=>{
  const identity={assistantId:randomUUID(),deviceId:randomUUID(),origin:'https://trelio.ru'},controller=new AbortController();
  let reads=0,waits=0,records=0,ticks=0;
  await runAssistantBackground({signal:controller.signal,readHost:async()=>({identity,activation:null}),
    verifyRegistration:async()=>{if(++reads<=4)throw Object.assign(new Error(),{code:reads%2?'ASSISTANT_BACKGROUND_UNAVAILABLE':'ASSISTANT_BACKGROUND_READBACK_FAILED'});},
    preservePlugin:()=>({ready:Promise.resolve(),close:async()=>{}}),recordSupervisor:async()=>{records++;},startConsoleIcon:async()=>null,
    reportFailure:async()=>{},wait:async milliseconds=>{assert.equal(milliseconds,300_000);assert.equal(ticks,0);assert.equal(records,0);waits++;},
    request:async request=>{if(request.operation==='background_tick'){ticks++;controller.abort();}return {state:'ready'};},
  });
  assert.equal(reads,5);assert.equal(waits,4);assert.equal(records,1);assert.equal(ticks,1);
});

test('an explicit stop while startup gates settle returns normally instead of creating an OS crash-restart result',async()=>{
  const identity={assistantId:randomUUID(),deviceId:randomUUID(),origin:'https://trelio.ru'};
  for(const stage of ['identity','registration','preservation','supervisor_record']){
    const controller=new AbortController();let requests=0,records=0,closed=0;
    const stop=at=>{if(stage===at)controller.abort();};
    const result=await runAssistantBackground({signal:controller.signal,readHost:async()=>{stop('identity');return {identity,activation:null};},
      verifyRegistration:async()=>{stop('registration');},
      preservePlugin:()=>({ready:Promise.resolve().then(()=>stop('preservation')),close:async()=>{closed++;}}),
      recordSupervisor:async()=>{records++;stop('supervisor_record');},
      startConsoleIcon:async()=>{throw new Error('A stopped parent must not touch a console');},request:async()=>{requests++;},
      wait:async()=>{throw new Error('No waiting after explicit stop');},
    });
    assert.deepEqual(result,{schemaVersion:1,state:'stopped'});assert.equal(requests,0);
    assert.equal(records,stage==='supervisor_record'?1:0);assert.equal(closed,['preservation','supervisor_record'].includes(stage)?1:0);
  }
});

const backgroundRecoveryFixture=()=>{
  let clock=2_000_000,record=null,fingerprint='a'.repeat(64),starts=0;
  let observation={schemaVersion:1,state:'registered',definitionSha256:'b'.repeat(64),lastRunAt:1_000_000,lastResult:1};
  const identity={assistantId:randomUUID(),deviceId:randomUUID(),origin:'https://trelio.ru'};
  const options={identity,now:()=>clock,get fingerprint(){return fingerprint;},guard:async()=>{},
    inspect:async()=>structuredClone(observation),readState:async()=>structuredClone(record),
    writeState:async(expected,next)=>{assert.deepEqual(expected,record);record=structuredClone(next);},
    start:async snapshot=>{
      // The durable intent must precede the OS effect, including a lost reply.
      assert.equal(record.state,'attempted');assert.equal(snapshot.lastRunAt,observation.lastRunAt);
      starts++;observation={...observation,state:'running',lastRunAt:clock};
      return {schemaVersion:1,state:'requested',instanceId:randomUUID()};
    }};
  return {options,get record(){return record;},get starts(){return starts;},get observation(){return observation;},
    setObservation:value=>{observation={...observation,...value};},advance:ms=>{clock+=ms;},
    failNewRun:()=>{observation={...observation,state:'registered',lastResult:1};},
    newFingerprint:()=>{fingerprint='c'.repeat(64);}};
};

test('automatic background recovery restarts one positively failed registered generation and never runs a second instance',async()=>{
  const f=backgroundRecoveryFixture();
  assert.equal((await maintainAssistantBackgroundRecovery(f.options)).state,'start_requested');
  assert.equal(f.starts,1);assert.equal(f.record.state,'started');
  assert.equal((await maintainAssistantBackgroundRecovery(f.options)).state,'running');
  assert.equal(f.starts,1);
});

test('background recovery does not install, override a normal stop, or interpret scheduler/unknown results as a crash',async()=>{
  for(const value of [{state:'not_installed',definitionSha256:null,lastRunAt:null,lastResult:null},
    {state:'queued'},{lastResult:0},{lastResult:0x41306},{lastResult:0x41301},{lastRunAt:null},{lastRunAt:0}]){
    const f=backgroundRecoveryFixture();f.setObservation(value);
    await maintainAssistantBackgroundRecovery(f.options);assert.equal(f.starts,0);assert.equal(f.record,null);
  }
});

test('unknown native background start remains read-back-only after restart and even a new signed implementation',async()=>{
  const f=backgroundRecoveryFixture();
  const start=async()=>{throw Object.assign(new Error('PRIVATE_NATIVE_DETAIL'),{code:'EPIPE'});};
  assert.equal((await maintainAssistantBackgroundRecovery({...f.options,start})).state,'review_required');
  assert.equal(f.record.state,'uncertain');f.advance(86_400_000);f.newFingerprint();
  assert.equal((await maintainAssistantBackgroundRecovery(f.options)).state,'review_required');
  assert.equal(f.starts,0,'time/version changes cannot replay the unresolved OS start');
  f.setObservation({lastRunAt:3_000_000});
  assert.equal((await maintainAssistantBackgroundRecovery(f.options)).state,'review_required','another observed run does not discharge the unknown request');
});

test('partial OS receipts and lost journal read-back retain a pre-start fence without another native request',async()=>{
  for(const result of [null,{schemaVersion:1,state:'requested'},
    {schemaVersion:1,state:'requested',instanceId:randomUUID(),extra:true}]){
    const f=backgroundRecoveryFixture();let attempts=0;
    assert.equal((await maintainAssistantBackgroundRecovery({...f.options,start:async()=>{attempts++;return result;}})).state,'review_required');
    assert.equal(f.record.state,'uncertain');f.advance(86_400_000);
    assert.equal((await maintainAssistantBackgroundRecovery(f.options)).state,'review_required');assert.equal(attempts,1);assert.equal(f.starts,0);
  }
  const f=backgroundRecoveryFixture();let writes=0;
  await assert.rejects(maintainAssistantBackgroundRecovery({...f.options,writeState:async(expected,next)=>{
    if(++writes===2)throw new Error('PRIVATE_PERSIST_FAILURE');
    return f.options.writeState(expected,next);
  }}));
  assert.equal(f.starts,1);assert.equal(f.record.state,'attempted');
  f.failNewRun();f.advance(86_400_000);
  assert.equal((await maintainAssistantBackgroundRecovery(f.options)).state,'review_required');assert.equal(f.starts,1);
});

test('background recovery paces distinct proven failures, escalates after three attempts and preserves the start fence',async()=>{
  const f=backgroundRecoveryFixture();await maintainAssistantBackgroundRecovery(f.options);
  f.failNewRun();assert.equal((await maintainAssistantBackgroundRecovery(f.options)).state,'backoff');assert.equal(f.starts,1);
  f.advance(60_000);assert.equal((await maintainAssistantBackgroundRecovery(f.options)).state,'start_requested');
  f.failNewRun();f.advance(60_000);assert.equal((await maintainAssistantBackgroundRecovery(f.options)).state,'backoff');
  f.advance(4*60_000);assert.equal((await maintainAssistantBackgroundRecovery(f.options)).state,'start_requested');
  f.failNewRun();f.advance(15*60_000);assert.equal((await maintainAssistantBackgroundRecovery(f.options)).state,'review_required');
  assert.equal(f.starts,3);f.newFingerprint();
  assert.equal((await maintainAssistantBackgroundRecovery(f.options)).state,'start_requested');assert.equal(f.starts,4);
});

test('late pass/identity/registration guards and failed durable intent prevent any automatic OS start',async()=>{
  for(const boundary of ['guard','write']){
    const f=backgroundRecoveryFixture();let checks=0;
    await assert.rejects(maintainAssistantBackgroundRecovery({...f.options,
      guard:async()=>{if(boundary==='guard'&&++checks===3)throw Object.assign(new Error(),{code:'ASSISTANT_PASS_REVIEW_REQUIRED'});},
      writeState:boundary==='write'?async()=>{throw new Error('PRIVATE_STORAGE_DETAIL');}:f.options.writeState}));
    assert.equal(f.starts,0);
  }
});

test('standalone recovery inspects its registered loader without the retired plugin or marketplace',async t=>{
  const {codexAssistantStandaloneShellsDirectory}=await import('../host-runtime/scripts/trelio-workspace.mjs');
  const home=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'assistant-direct-recovery-')));
  t.after(()=>fs.rm(home,{recursive:true,force:true}));
  t.mock.method(os,'homedir',()=>home);
  const environment={LOCALAPPDATA:home,CODEX_HOME:home};
  environment.TRELIO_PLUGIN_ROOT=path.join(codexAssistantStandaloneShellsDirectory(environment),'a'.repeat(64));
  const loader=path.join(environment.TRELIO_PLUGIN_ROOT,'scripts','trelio-host-runtime-loader.mjs');
  await fs.mkdir(path.dirname(loader),{recursive:true});await fs.writeFile(loader,'// inert standalone loader');
  const identity={origin:'https://trelio.ru',assistantId:randomUUID(),deviceId:randomUUID()};
  const supervisor={generation:randomUUID()};
  let reads=0,inspections=0,desktop={phase:'ready'};
  const host={readPluginSupervisor:async()=>supervisor,withSetupLock:fn=>fn(),
    readIdentity:async()=>identity,readActivation:async()=>null,readActivePass:async()=>null,
    readPluginUpdate:async()=>{reads++;return {stage:'ready',targetVersion:'0.1.14',targetTreeSha256:'c'.repeat(64)};},
    readCodexUpdate:async()=>desktop};
  const options={environment,platform:'win32',versions:()=>versions,
    context:fn=>fn({identity,readHealth:async()=>({code:'ready'})},host),
    createHost:async()=>({identity,coordinator:{maintainPluginAtIdleBoundary:fn=>fn(async()=>{})},close:async()=>{}}),
    readInventory:async()=>({state:'disabled'}),
    createRecovery:settings=>({inspect:async()=>{
      assert.equal(await settings.resolveLoader(),loader);inspections++;
      return {schemaVersion:1,state:'running',definitionSha256:'f'.repeat(64),lastRunAt:null,lastResult:null};
    },start:async()=>assert.fail('never restart the running supervisor')}),
  };
  assert.equal((await runProductionAssistantBackgroundRecovery(options)).state,'running');
  // A real Desktop operation still owns the GUI even on a standalone host.
  desktop={phase:'starting'};
  assert.equal((await runProductionAssistantBackgroundRecovery(options)).state,'maintenance_pending');
  assert.equal(reads,0);assert.equal(inspections,1);
});

for(const previousRegistered of [false,true])test(`idle production recovery composes exact verified code and the SAME locks (previous registration=${previousRegistered})`,async t=>{
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'assistant-recovery-composition-'));
  t.after(()=>fs.rm(directory,{recursive:true,force:true}));
  const installedPath=path.join(directory,'0.1.11'),loader=path.join(installedPath,'scripts','trelio-host-runtime-loader.mjs');
  await fs.mkdir(path.dirname(loader),{recursive:true});await fs.writeFile(loader,'// inert verified-loader fixture\n');
  const previousRoot=path.join(directory,'0.1.10'),previousLoader=path.join(previousRoot,'scripts','trelio-host-runtime-loader.mjs');
  await fs.mkdir(path.dirname(previousLoader),{recursive:true});await fs.writeFile(previousLoader,'// inert previous-loader fixture\n');
  const identity={origin:'https://trelio.ru',assistantId:randomUUID(),deviceId:randomUUID()},files=new Map();
  let locked=false,idle=false,closed=0,starts=0,active=null,checks=0,retainedReads=0;
  const host=createAssistantHostState({directory:path.join(directory,'private'),store:{get:async()=>null},primitives:{
    ensurePrivateDirectory:async()=>{},assertPrivatePathKind:async file=>{if(!files.has(file))throw Object.assign(Error(),{code:'ENOENT'});},
    readPrivateJsonFile:async file=>structuredClone(files.get(file)),writePrivateJsonFile:async(file,value)=>files.set(file,structuredClone(value)),
    withSetupLock:async action=>{assert.equal(locked,false);locked=true;try{return await action();}finally{locked=false;}},
  }});
  await host.saveIdentity(identity);await host.recordPluginSupervisor('3.30.11',randomUUID(),identity);
  await host.writePluginUpdate(null,{schemaVersion:1,...Object.fromEntries(['assistantId','deviceId'].map(k=>[k,identity[k]])),
    previousVersion:'0.1.10',previousTreeSha256:'d'.repeat(64),targetVersion:'0.1.11',targetTreeSha256:'e'.repeat(64),
    stage:'retargeting',desktopGeneration:null,restarts:0,failures:0,failedVersion:null});
  host.readActivePass=async()=>active;
  const runtime={identity,coordinator:{maintainPluginAtIdleBoundary:async action=>{
    idle=true;try{return await action(async()=>{assert.equal(idle,true);checks++;});}finally{idle=false;}
  }},close:async()=>{closed++;}};
  const options={platform:'win32',environment:{TRELIO_PLUGIN_ROOT:path.join(directory,'old-facade')},versions:()=>versions,
    context:async action=>action({identity,readHealth:async()=>({code:'ready'}),heartbeat:async()=>({})},host),createHost:async()=>runtime,
    readInventory:async(_receipt,guard)=>{await guard();assert.ok(idle&&locked);return {state:'installed',installedPath,version:'0.1.11',treeSha256:'e'.repeat(64)};},
    retainLoaded:async settings=>{assert.ok(idle&&locked);retainedReads++;assert.equal(settings.loadedPluginDirectory,previousRoot);
      assert.equal(settings.loadedPluginVersion,'0.1.10');return {version:'0.1.10',treeSha256:'d'.repeat(64)};},
    createRecovery:settings=>({inspect:async()=>{await settings.guard();assert.ok(idle&&locked);
      const selected=await settings.resolveLoader();
      if(previousRegistered&&selected===loader)throw Object.assign(new Error(),{code:'ASSISTANT_BACKGROUND_CONFLICT'});
      assert.equal(selected,previousRegistered?previousLoader:loader);
      return {schemaVersion:1,state:'registered',definitionSha256:'f'.repeat(64),lastRunAt:Date.now()-60_000,lastResult:1};},
    start:async()=>{await settings.guard();await settings.verifyContact();assert.ok(idle&&locked);assert.equal((await host.readBackgroundRecovery()).state,'attempted');
      starts++;return {schemaVersion:1,state:'requested',instanceId:randomUUID()};}}),
  };
  assert.equal((await runProductionAssistantBackgroundRecovery(options)).state,'start_requested');
  assert.equal(starts,1);assert.equal(closed,1);assert.ok(checks>=5);assert.equal((await host.readBackgroundRecovery()).state,'started');
  assert.equal(retainedReads,previousRegistered?1:0,'previous code needs its own full saved-tree verification before any native launch');
  assert.equal([...files.keys()].some(file=>/policy\.json$/u.test(file)),false,'registration recovery neither enables plugin updates nor rewrites setup policy');
  active={kind:'source_intake'};
  await assert.rejects(runProductionAssistantBackgroundRecovery(options),{code:'ASSISTANT_HOST_REBIND_REQUIRED'});
  assert.equal(starts,1);assert.equal(closed,2);
  const record=await host.readBackgroundRecovery();
  await assert.rejects(host.writeBackgroundRecovery(null,record),'a stale durable CAS cannot replace the start intent');
  await assert.rejects(host.writeBackgroundRecovery(record,{...record,deviceId:randomUUID()}),{code:'ASSISTANT_HOST_REBIND_REQUIRED'});
  if(previousRegistered){
    active=null;
    await assert.rejects(runProductionAssistantBackgroundRecovery({...options,
      retainLoaded:async()=>({version:'0.1.10',treeSha256:'0'.repeat(64)})}),{code:'ASSISTANT_PLUGIN_UPDATE_FAILED'});
    assert.equal(starts,1,'a familiar old path without its exact saved tree cannot execute');
    const retainedBefore=retainedReads;
    await assert.rejects(runProductionAssistantBackgroundRecovery({...options,createRecovery:()=>({
      inspect:async()=>{throw Object.assign(new Error(),{code:'ASSISTANT_BACKGROUND_UNAVAILABLE'});},
      start:async()=>{throw new Error('Unexpected start');},
    })}),{code:'ASSISTANT_BACKGROUND_UNAVAILABLE'});
    assert.equal(retainedReads,retainedBefore,'an unknown/failed read cannot select a second loader');assert.equal(starts,1);
  }
});

// Compose the actual immutable-code publisher with the production health
// recovery factory. Only remote native observations/storage primitives are
// synthetic; original snapshot bytes, receipt matching and restoration are real.
const pendingBootstrapFixture=async t=>{
  const directory=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'assistant-bootstrap-preservation-')));
  t.after(()=>fs.rm(directory,{recursive:true,force:true}));
  const environment={CODEX_HOME:path.join(directory,'codex')},family=path.join(environment.CODEX_HOME,
    'plugins','cache','trelio-digital-assistants','trelio-digital-assistant');
  const previous=path.join(family,'0.1.9'),current=path.join(family,'0.1.12'),retentionDirectory=path.join(directory,'retention');
  const loader=root=>path.join(root,'scripts','trelio-host-runtime-loader.mjs');
  await fs.mkdir(path.join(previous,'.codex-plugin'),{recursive:true});await fs.mkdir(path.dirname(loader(previous)));
  await fs.writeFile(path.join(previous,'.codex-plugin/plugin.json'),JSON.stringify({name:'trelio-digital-assistant',version:'0.1.9'}));
  await fs.writeFile(loader(previous),'// synthetic original bootstrap; never executed\n');
  await fs.writeFile(path.join(previous,'package-integrity.json'),JSON.stringify({schemaVersion:1,plugin:'trelio-digital-assistant',
    hookComponent:{pluginId:'trelio-digital-assistant-hooks@trelio-digital-assistants',version:'0.1.1',integritySha256:'a'.repeat(64)}}));
  const old=await retainLoadedCodexPluginInstallation({profile:'assistant',loadedPluginDirectory:previous,
    loadedPluginVersion:'0.1.9',retentionDirectory});
  await fs.cp(previous,current,{recursive:true});
  await fs.writeFile(path.join(current,'.codex-plugin/plugin.json'),JSON.stringify({name:'trelio-digital-assistant',version:'0.1.12'}));
  const candidate=await retainLoadedCodexPluginInstallation({profile:'assistant',loadedPluginDirectory:current,
    loadedPluginVersion:'0.1.12',retentionDirectory});
  await fs.rm(previous,{recursive:true});environment.TRELIO_PLUGIN_ROOT=current;
  const market=path.join(directory,'market');await fs.mkdir(path.join(market,'.agents/plugins'),{recursive:true});
  await fs.writeFile(path.join(market,'.agents/plugins/marketplace.json'),JSON.stringify({name:'trelio-digital-assistants',plugins:[
    {name:'trelio-digital-assistant',source:{source:'url',url:'https://github.com/trelio-ru/digital-assistants.git',ref:'plugin-v0.1.12'}}]}));
  const identity={origin:'https://trelio.ru',assistantId:randomUUID(),deviceId:randomUUID()},files=new Map();
  const state={idle:false,locked:false,active:null,inspections:0,restorations:0,reads:0,nativeEnabled:true,heartbeats:0,heartbeat:async()=>{},expectedFiles:null,afterInspect:async()=>{},
    observation:{schemaVersion:1,state:'running',definitionSha256:'f'.repeat(64),lastResult:267009,lastRunAt:Date.now()-60000}};
  const host=createAssistantHostState({directory:path.join(directory,'private'),store:{get:async()=>null},primitives:{
    ensurePrivateDirectory:async()=>{},assertPrivatePathKind:async file=>{if(!files.has(file))throw Object.assign(Error(),{code:'ENOENT'});},
    readPrivateJsonFile:async file=>structuredClone(files.get(file)),writePrivateJsonFile:async(file,value)=>files.set(file,structuredClone(value)),
    withSetupLock:async action=>{assert.equal(state.locked,false);state.locked=true;try{return await action();}finally{state.locked=false;}},
  }});
  await host.saveIdentity(identity);host.readActivePass=async()=>state.active;
  await host.recordPluginSupervisor('3.31.5',randomUUID(),identity);await host.setPluginUpdatesEnabled(true,identity);
  await host.writePluginUpdate(null,{schemaVersion:1,assistantId:identity.assistantId,deviceId:identity.deviceId,
    stage:'rolling_back',previousVersion:'0.1.9',previousTreeSha256:old.treeSha256,
    targetVersion:'0.1.12',targetTreeSha256:candidate.treeSha256,desktopGeneration:'100:1000',restarts:1,failures:3,failedVersion:'0.1.12'});
  const runtime={identity,coordinator:{maintainPluginAtIdleBoundary:async action=>{
    state.idle=true;try{return await action(async()=>assert.equal(state.idle,true));}finally{state.idle=false;}
  }},close:async()=>{}};
  const execFileCommand=async(_command,args)=>{
    assert.ok(state.idle&&state.locked);let value;
    if(args[1]==='marketplace'&&args[2]==='list')value={marketplaces:[{name:'trelio-digital-assistants',root:market,
      marketplaceSource:{sourceType:'git',source:'https://github.com/trelio-ru/digital-assistants.git'}}]};
    else {assert.equal(args[1],'list','code preservation must NEVER invoke native install/remove/start');value={installed:[{
      pluginId:'trelio-digital-assistant@trelio-digital-assistants',version:'0.1.12',installed:true,enabled:state.nativeEnabled}]};}
    return {stdout:JSON.stringify(value),stderr:''};
  };
  const native={profile:'assistant',environment,retentionDirectory,execFileCommand};
  const options={platform:'win32',environment,versions:()=>versions,createHost:async()=>runtime,
    context:async action=>action({identity,readHealth:async()=>({code:'runtime_update_failed'}),heartbeat:async()=>{state.heartbeats++;await state.heartbeat();}},host),
    readInventory:async(record,guard)=>{await guard();state.reads++;return readCodexPluginUpdateInventory({...native,
      receipt:{version:record.targetVersion,treeSha256:record.targetTreeSha256}});},
    prepareBootstrap:async settings=>{state.restorations++;assert.ok(state.idle&&state.locked);
      return prepareAssistantCodexPluginRollbackHost({...native,...settings});},
    createRecovery:settings=>({inspect:async()=>{await settings.guard();assert.ok(state.idle&&state.locked);
      assert.equal(await settings.resolveLoader(),loader(previous),'the absent loader is ONLY a native definition comparator');
      await assert.rejects(fs.lstat(previous),{code:'ENOENT'},'native observation precedes any code publication');
      state.inspections++;await state.afterInspect();return structuredClone(state.observation);},
      start:async()=>assert.fail('a bootstrap read must never start another supervisor')}),
  };
  return {directory,previous,current,old,candidate,loader,state,host,files,runtime,identity,options};
};

test('idle MCP health restores only the running previous parent bootstrap, keeping all original intents and latches',async t=>{
  const f=await pendingBootstrapFixture(t),before=structuredClone(f.files);
  const receipt=await fs.readFile(path.join(f.old.entryDirectory,'metadata.json'));
  const result=await executeAssistantRuntimeRequest({operation:'health'},{
    context:f.options.context,createRuntimeHost:f.options.createHost,
    upgradeRuntime:async()=>{},requestRuntime:async()=>({state:'checked'}),
    backgroundRecovery:settings=>runProductionAssistantBackgroundRecovery({...f.options,...settings}),
  });
  assert.deepEqual(result,{state:'checked'});assert.equal(f.state.inspections,1);assert.equal(f.state.reads,2);assert.equal(f.state.heartbeats,1);
  assert.deepEqual(await fs.readFile(f.loader(f.previous)),await fs.readFile(f.loader(f.old.pluginDirectory)));
  assert.deepEqual(f.files,before,'no update/recovery/pass/owner/health receipt may be rewritten');
  assert.deepEqual(await fs.readFile(path.join(f.old.entryDirectory,'metadata.json')),receipt);
  assert.equal(await f.host.readBackgroundRecovery(),null);
  assert.equal((await runProductionAssistantBackgroundRecovery(f.options)).state,'maintenance_pending');
  assert.equal(f.state.inspections,1,'a present bootstrap must not repeat native observation/publication');
});

for(const condition of ['not_running','disabled','wrong_facade','missing_receipt','corrupt_snapshot','active_pass',
  'late_identity','late_cancellation','late_candidate_change','late_retention_guard','native_conflict','partial_previous','installing','native_disabled','queued_parent','late_device_denial','late_policy_off','late_journal_change'])
  test(`pending bootstrap preservation refuses ${condition} without GUI, start or journal mutation`,async t=>{
    const f=await pendingBootstrapFixture(t),controller=new AbortController();f.options.signal=controller.signal;
    if(condition==='not_running')f.state.observation.state='registered';
    if(condition==='queued_parent')f.state.observation.state='queued';
    if(condition==='native_disabled')f.state.nativeEnabled=false;
    if(condition==='installing'){const old=await f.host.readPluginUpdate();await f.host.writePluginUpdate(old,{...old,stage:'installing',failedVersion:null});}
    if(condition==='disabled')await f.host.setPluginUpdatesEnabled(false,f.identity);
    if(condition==='wrong_facade')f.options.environment={...f.options.environment,TRELIO_PLUGIN_ROOT:path.join(f.directory,'foreign')};
    if(condition==='missing_receipt'){
      const old=await f.host.readPluginUpdate();await f.host.writePluginUpdate(old,{...old,previousTreeSha256:'0'.repeat(64)});
    }
    if(condition==='corrupt_snapshot')await fs.writeFile(f.loader(f.old.pluginDirectory),'damaged saved bootstrap');
    if(condition==='active_pass')f.state.active={kind:'source_intake'};
    if(condition==='late_device_denial')f.state.heartbeat=async()=>{throw Error('synthetic native contact refusal');};
    if(condition==='late_policy_off')f.state.afterInspect=async()=>{
      await f.host.setPluginUpdatesEnabled(false,f.identity);f.state.expectedFiles=structuredClone(f.files);};
    if(condition==='late_journal_change')f.state.afterInspect=async()=>{
      const old=await f.host.readPluginUpdate();await f.host.writePluginUpdate(old,{...old,restarts:2});
      f.state.expectedFiles=structuredClone(f.files);};
    if(condition==='late_identity')f.state.afterInspect=async()=>{f.runtime.identity={...f.identity,deviceId:randomUUID()};};
    if(condition==='late_retention_guard'){const prepare=f.options.prepareBootstrap;f.options.prepareBootstrap=settings=>prepare({...settings,
      beforeRestore:async()=>{await settings.beforeRestore();f.runtime.identity={...f.identity,deviceId:randomUUID()};}});}
    if(condition==='late_cancellation')f.state.afterInspect=async()=>controller.abort();
    if(condition==='late_candidate_change')f.state.afterInspect=async()=>fs.appendFile(f.loader(f.current),'changed after native observation');
    if(condition==='native_conflict')f.options.createRecovery=()=>({inspect:async()=>{throw Object.assign(Error(),{code:'ASSISTANT_BACKGROUND_CONFLICT'});},
      start:async()=>assert.fail('definition mismatch cannot start a task')});
    if(condition==='partial_previous')await fs.mkdir(f.previous);
    const before=structuredClone(f.files);
    const call=()=>runProductionAssistantBackgroundRecovery(f.options);
    if(['not_running','disabled','wrong_facade','partial_previous','installing','queued_parent'].includes(condition))assert.equal((await call()).state,'maintenance_pending');
    else if(['active_pass','late_identity','late_retention_guard','late_policy_off'].includes(condition))await assert.rejects(call(),{code:'ASSISTANT_HOST_REBIND_REQUIRED'});
    else if(condition==='late_journal_change')await assert.rejects(call(),{code:'ASSISTANT_PLUGIN_UPDATE_STATE_INVALID'});
    else if(condition==='native_conflict')await assert.rejects(call(),{code:'ASSISTANT_BACKGROUND_CONFLICT'});
    else await assert.rejects(call());
    if(condition==='partial_previous')assert.deepEqual(await fs.readdir(f.previous),[],'a partial existing root is never overwritten');
    else await assert.rejects(fs.lstat(f.previous),{code:'ENOENT'});
    assert.deepEqual(f.files,f.state.expectedFiles??before);assert.equal(await f.host.readBackgroundRecovery(),null);
  });

test('fresh idle health invokes automatic recovery after signed activation without replaying or changing the health ABI',async()=>{
  const effects=[];
  const result=await executeAssistantRuntimeRequest({operation:'health'},{
    context:async action=>action({}, {readActivation:async()=>null,readActivePass:async()=>null}),
    upgradeRuntime:async()=>{effects.push('update');},requestRuntime:async request=>{
      assert.deepEqual(request,{operation:'health_check'});effects.push('fresh_health');return {state:'checked'};
    },backgroundRecovery:async()=>{effects.push('recover');return {state:'start_requested'};},
  });
  assert.deepEqual(effects,['update','fresh_health','recover']);assert.deepEqual(result,{state:'checked'});
});

const desktopUpdateFixture=()=>{
  let state=null,version='26.100.0.0',generation='100:1',clock=CODEX_UPDATE_INTERVAL*2,nextPid=101;
  const effects=[],snapshots=[],identity={assistantId:randomUUID(),deviceId:randomUUID(),origin:'https://trelio.ru'};
  const options={identity,now:()=>clock,guard:async()=>{},
    readState:async()=>structuredClone(state),writeState:async(expected,next)=>{
      assert.deepEqual(expected,state);validateAssistantCodexUpdate(next);snapshots.push(structuredClone(next));state=structuredClone(next);
    },inspect:async()=>({version,architecture:'x64'}),download:async()=>({etag:'"package-v2"',sha256:'a'.repeat(64)}),
    prepare:async()=>({version:'26.101.0.0',architecture:'x64'}),install:async()=>{
      assert.equal(state.phase,'installing');effects.push('install');version='26.101.0.0';
    },desktop:async(operation,previous)=>{
      if(operation==='close'){assert.ok(['closing','registration_closing','service_closing'].includes(state.phase));assert.equal(previous,generation);effects.push('close');generation=null;}
      if(operation==='start'){assert.ok(['verifying','registration_verifying','service_verifying'].includes(state.phase));effects.push('start');generation=`${nextPid++}:2`;}
      return {state:generation?'running':'stopped',generation};
    },probe:async()=>{effects.push('probe');},
  };
  return {options,effects,snapshots,get state(){return state;},advance:()=>{clock+=CODEX_UPDATE_INTERVAL;},elapse:ms=>{clock+=ms;},setVersion:v=>{version=v;},setGeneration:v=>{generation=v;}};
};

test('Desktop updates journal every effect, verify a new native generation and never touch task work',async()=>{
  const f=desktopUpdateFixture();assert.deepEqual(await maintainAssistantCodexDesktop(f.options),{state:'updated',version:'26.101.0.0'});
  assert.deepEqual(f.effects,['close','install','start','probe']);assert.equal(f.state.phase,'ready');
  assert.deepEqual(f.snapshots.map(value=>value.phase),['ready','prepared','closing','installing','starting','verifying','ready']);
  f.effects.length=0;assert.equal((await maintainAssistantCodexDesktop(f.options)).state,'current');assert.deepEqual(f.effects,[]);
  assert.equal(compareCodexDesktopVersions('26.100.0.0','26.99.0.0'),1);
  assert.equal(compareCodexDesktopVersions('26.100.0.0','26.100.0.0'),0);
  for(const value of ['latest','26.100','26.100.0.0-beta','PRIVATE'])assert.throws(()=>compareCodexDesktopVersions(value,'26.100.0.0'));
});

// Reopen the SAME failed installation journal before adding the native service
// adapter. The original installer stays permanently unknown and must never be
// called by service recovery; only an independent full-name registration exists.
const serviceUpdateFixture=async()=>{
  const f=desktopUpdateFixture();let installs=0,running=true,generation='500:10';
  f.options.install=async()=>{installs++;throw Error('lost original installation');};
  await assert.rejects(maintainAssistantCodexDesktop(f.options));
  assert.equal((await maintainAssistantCodexDesktop(f.options)).state,'failed');
  const service=async(operation,previous)=>{
    if(operation==='staged'){assert.equal(previous,'26.101.0.0');return {state:'staged',generation:null};}
    if(operation==='stop'){
      assert.equal(f.state.phase,'service_stopping');assert.equal(previous,generation);
      assert.equal((await f.options.desktop('inspect')).state,'stopped');
      f.effects.push('service_stop');running=false;
    }
    if(operation==='start'){
      assert.equal(f.state.phase,'service_starting');assert.equal(running,false);
      f.effects.push('service_start');running=true;generation='501:20';
      return {state:'starting',generation:null};
    }
    if(operation==='restore-status')return {state:running?'registered_running':'stopped',generation:null};
    return {state:running?'running':'stopped',generation:running?generation:null};
  };
  const register=async()=>{
    assert.equal(f.state.phase,'service_registering');assert.equal(running,false);
    f.effects.push('register');f.setVersion('26.101.0.0');
  };
  Object.assign(f.options,{service,register});f.effects.length=0;
  return {f,service,register,get installs(){return installs;}};
};

test('a retained AppX failure quiesces its exact service, registers once and restores service/GUI through the same journal',async()=>{
  const fixture=await serviceUpdateFixture();const {f}=fixture;
  assert.equal((await maintainAssistantCodexDesktop(f.options)).state,'activating');
  assert.equal(f.state.phase,'service_closing');assert.equal(f.state.serviceGeneration,'500:10');
  assert.deepEqual(await maintainAssistantCodexDesktop(f.options),{state:'updated',version:'26.101.0.0'});
  assert.deepEqual(f.effects,['probe','close','service_stop','register','service_start','start','probe']);
  assert.deepEqual(f.snapshots.slice(-7).map(x=>x.phase),['service_closing','service_stopping','service_registering',
    'service_restoring','service_starting','service_verifying','ready']);
  assert.equal(f.state.failedVersion,null);assert.equal(fixture.installs,1);
  f.advance();f.options.download=async()=>({unchanged:true,etag:'"package-v2"'});
  const effects=[...f.effects];await maintainAssistantCodexDesktop(f.options);assert.deepEqual(f.effects,effects);
});

test('a current Windows Desktop update journal leaves the idle lease and setup path alone until the next check',async()=>{
  const fixture=desktopUpdateFixture();
  await maintainAssistantCodexDesktop(fixture.options);
  let state={...fixture.state,checkedAt:Date.now()-60_000};
  let leases=0;
  const refusal=Object.assign(new Error('Windows servicing path is temporarily unavailable'),{code:'EACCES'});
  const runtime={coordinator:{maintainPluginAtIdleBoundary:async()=>{leases++;throw refusal;}}};
  const options={platform:'win32',context:async action=>action(null,{
    readCodexUpdatesEnabled:async()=>true,readCodexUpdate:async()=>state,
  })};
  // A transient refusal before a due check cannot describe an update failure.
  // The same native boundary must still be used when the six-hour slot is due.
  assert.deepEqual(await runProductionAssistantCodexMaintenance(runtime,options),{state:'current',failedVersion:null});
  assert.equal(leases,0);
  state={...state,checkedAt:Date.now()-CODEX_UPDATE_INTERVAL};
  await assert.rejects(runProductionAssistantCodexMaintenance(runtime,options),{code:'ASSISTANT_CODEX_UPDATE_FAILED'});
  assert.equal(leases,1);
});

test('production service recovery crosses fresh native guard and the same coordinator/setup journal without replaying install',async()=>{
  const fixture=await serviceUpdateFixture();const {f}=fixture;let lease=false,setup=false,health=0;
  const runtime={identity:f.options.identity,coordinator:{maintainPluginAtIdleBoundary:async action=>{
    lease=true;try{return await action(async()=>assert.equal(lease,true));}finally{lease=false;}
  }}};
  const host={readCodexUpdatesEnabled:async()=>true,readCodexUpdate:f.options.readState,writeCodexUpdate:f.options.writeState,
    readActivation:async()=>null,readActivePass:async()=>null,codexUpdatePackagePath:async()=>'C:\\private\\desktop.msix',
    withSetupLock:async action=>{setup=true;try{return await action();}finally{setup=false;}}};
  const effects=[];const options={platform:'win32',context:async action=>action({identity:runtime.identity,
    readHealth:async()=>{assert.equal(lease,true);assert.equal(setup,true);health++;return {}; }},host),
    nativeUpdate:async(operation,options)=>{
      await options.guard();assert.equal(options.packagePath,'C:\\private\\desktop.msix');
      effects.push(operation);if(operation==='inspect')return f.options.inspect();if(operation==='prepare')return f.options.prepare();
      assert.equal(operation,'register','the original install is not a recovery operation');return f.options.register(options.sha256,options.version);
    },service:async(operation,generation,options)=>{await options.guard();return f.options.service(operation,generation);},
    desktop:async(operation,generation,options)=>{await options.guard();return f.options.desktop(operation,generation);},probe:f.options.probe,
  };
  assert.equal((await runProductionAssistantCodexMaintenance(runtime,options)).state,'activating');
  assert.equal((await runProductionAssistantCodexMaintenance(runtime,options)).state,'updated');
  assert.deepEqual(effects,['inspect','prepare','inspect','register','inspect']);
  assert.equal(fixture.installs,1);assert.ok(health>=10);
});

test('a lost service stop reply only observes its retained generation, including a stop that never completed',async()=>{
  for(const completed of [true,false]){
    const {f,service}=await serviceUpdateFixture();let stops=0;
    f.options.service=async(operation,generation)=>{
      if(operation==='stop'){stops++;if(completed)await service(operation,generation);throw Error('unknown SCM result');}
      return service(operation,generation);
    };
    await maintainAssistantCodexDesktop(f.options);
    await assert.rejects(maintainAssistantCodexDesktop(f.options));assert.equal(f.state.phase,'service_stopping');
    assert.equal((await maintainAssistantCodexDesktop(f.options)).state,completed?'updated':'activating');
    if(!completed){f.elapse(10*60_000);await assert.rejects(maintainAssistantCodexDesktop(f.options));assert.ok(!f.effects.includes('register'));}
    assert.equal(stops,1);
  }
});

test('lost full-name registration is never repeated and an unchanged native version restores the healthy old service/GUI',async()=>{
  for(const completed of [true,false]){
    const {f,register}=await serviceUpdateFixture();let registrations=0;
    f.options.register=async(...args)=>{registrations++;if(completed)await register(...args);throw Error('unknown register result');};
    await maintainAssistantCodexDesktop(f.options);
    await assert.rejects(maintainAssistantCodexDesktop(f.options));assert.equal(f.state.phase,'service_registering');
    assert.equal((await maintainAssistantCodexDesktop(f.options)).state,completed?'updated':'failed');
    assert.equal(registrations,1);assert.ok(f.effects.includes('service_start'));assert.ok(f.effects.includes('start'));
    if(!completed){
      assert.equal(f.state.phase,'service_failed');assert.equal(f.state.failedVersion,'26.101.0.0');
      const effects=[...f.effects];f.advance();f.options.download=async()=>({unchanged:true,etag:'"package-v2"'});
      await maintainAssistantCodexDesktop(f.options);assert.deepEqual(f.effects,effects);
      f.advance();f.options.download=async()=>{throw Error('optional feed outage');};
      assert.equal((await maintainAssistantCodexDesktop(f.options)).state,'current');assert.deepEqual(f.effects,effects);
      assert.equal(f.state.phase,'service_failed');assert.equal(f.state.serviceGeneration,'500:10');
    }
  }
});

test('already restored registered service recovers an old journal when Restart Manager cannot read the image',async()=>{
  const {f,service,register}=await serviceUpdateFixture();
  let registered=false,restorationReadable=false,registrations=0;
  f.options.register=async(...args)=>{
    await register(...args);registered=true;registrations++;
  };
  f.options.service=async(operation,generation)=>{
    if(!registered)return service(operation,generation);
    if(operation==='inspect')throw Object.assign(Error(),{code:'ASSISTANT_BACKGROUND_UNAVAILABLE'});
    assert.equal(operation,'restore-status','the registered running service must not receive another effect');
    return {state:restorationReadable?'registered_running':'pending',generation:null};
  };
  assert.equal((await maintainAssistantCodexDesktop(f.options)).state,'activating');
  assert.equal((await maintainAssistantCodexDesktop(f.options)).state,'activating');
  assert.equal(f.state.phase,'service_restoring');
  assert.deepEqual(f.effects,['probe','close','service_stop','register']);

  // A positive registered-service observation can settle the same old intent
  // after the original wait expired. Time alone grants no new effect.
  f.elapse(11*60_000);restorationReadable=true;
  assert.deepEqual(await maintainAssistantCodexDesktop(f.options),{state:'updated',version:'26.101.0.0'});
  assert.equal(f.state.phase,'ready');assert.equal(registrations,1);
  assert.deepEqual(f.effects,['probe','close','service_stop','register','start','probe']);
});

test('lost service restoration and GUI activation each have their own one-use intent',async()=>{
  for(const lost of ['service','gui'])for(const completed of [true,false]){
    const {f,service}=await serviceUpdateFixture();const desktop=f.options.desktop;let starts=0;
    if(lost==='service')f.options.service=async(operation,generation)=>{
      if(operation==='start'){starts++;if(completed)await service(operation,generation);throw Error('unknown service activation');}
      return service(operation,generation);
    };
    else f.options.desktop=async(operation,generation)=>{
      if(operation==='start'){starts++;if(completed)await desktop(operation,generation);throw Error('unknown GUI activation');}
      return desktop(operation,generation);
    };
    await maintainAssistantCodexDesktop(f.options);await assert.rejects(maintainAssistantCodexDesktop(f.options));
    assert.equal((await maintainAssistantCodexDesktop(f.options)).state,completed?'updated':'activating');
    if(!completed){f.elapse(10*60_000);await assert.rejects(maintainAssistantCodexDesktop(f.options));}
    assert.equal(starts,1);
  }
});

test('a stopped Desktop leaves terminal service recovery idle before rechecking the staged package',async()=>{
  const {f,service}=await serviceUpdateFixture();
  const failed=structuredClone(f.state);
  f.options.desktop=async operation=>{
    assert.equal(operation,'inspect');
    return {state:'stopped',generation:null};
  };
  f.options.service=(operation,generation)=>{
    assert.equal(operation,'recovery-inspect','only inspect the service while the GUI is stopped');
    return service(operation,generation);
  };
  f.options.prepare=async()=>assert.fail('a stopped GUI cannot authorize slow package verification');
  for(let tick=0;tick<2;tick++){
    assert.deepEqual(await maintainAssistantCodexDesktop(f.options),{state:'current',failedVersion:'26.101.0.0'});
    assert.deepEqual(f.state,failed);
    assert.deepEqual(f.effects,[]);
  }
});

test('an unavailable sandbox service observation preserves the failed installer and leaves the scheduler runnable',async()=>{
  const {f}=await serviceUpdateFixture();
  const failed=structuredClone(f.state);
  const calls=[];
  f.options.service=async operation=>{
    assert.equal(operation,'recovery-inspect','a refused service read supplies no service control authority');
    calls.push('inspect_service');
    throw Object.assign(Error(),{code:'ASSISTANT_BACKGROUND_UNAVAILABLE'});
  };
  f.options.prepare=async()=>assert.fail('unknown service state cannot authorize the legacy Desktop restart');
  const result=await runAssistantBackgroundTick({
    pluginMaintenance:async()=>({state:'disabled'}),
    codexMaintenance:()=>maintainAssistantCodexDesktop(f.options),
    createHost:async()=>({coordinator:{
      pollOnce:async()=>{calls.push('poll');},
      workOnce:async()=>{calls.push('dispatch');return null;},
      dispatchStatus:async()=>({state:'idle'}),
    },reportDispatchFailure:async error=>{calls.push(error.code);},close:async()=>{}}),
  });
  assert.equal(result.state,'idle');
  assert.deepEqual(calls,['inspect_service','ASSISTANT_CODEX_UPDATE_FAILED','poll','dispatch']);
  assert.deepEqual(f.state,failed);
  assert.deepEqual(f.effects,[]);
});

test('a denied SCM admission cannot close Codex or consume its staged update',async()=>{
  for(const late of [false,true]){
    const {f,service}=await serviceUpdateFixture();
    const failed=structuredClone(f.state);let reads=0;
    f.options.service=async(operation,generation)=>{
      if(operation==='recovery-inspect'&&++reads===(late?2:1))return {state:'control_denied',generation:null};
      return service(operation,generation);
    };
    assert.deepEqual(await maintainAssistantCodexDesktop(f.options),{state:'current',failedVersion:'26.101.0.0'});
    assert.equal(reads,late?2:1);
    assert.deepEqual(f.state,failed);
    assert.deepEqual(f.effects,late?['probe']:[]);
  }
});

test('an unavailable service read cannot hide a changed guard or release an in-progress recovery',async()=>{
  const unavailable=Object.assign(Error(),{code:'ASSISTANT_BACKGROUND_UNAVAILABLE'});
  const revoked=await serviceUpdateFixture();
  let inspected=false;
  revoked.f.options.guard=async()=>{
    if(inspected)throw Object.assign(Error(),{code:'ASSISTANT_PASS_REVIEW_REQUIRED'});
  };
  revoked.f.options.service=async()=>{inspected=true;throw unavailable;};
  await assert.rejects(maintainAssistantCodexDesktop(revoked.f.options),{code:'ASSISTANT_PASS_REVIEW_REQUIRED'});
  assert.deepEqual(revoked.f.effects,[]);

  const inProgress=await serviceUpdateFixture();
  const {f}=inProgress;
  await maintainAssistantCodexDesktop(f.options);
  assert.equal(f.state.phase,'service_closing');
  f.options.service=async()=>{throw unavailable;};
  await assert.rejects(maintainAssistantCodexDesktop(f.options),{code:'ASSISTANT_BACKGROUND_UNAVAILABLE'});
  assert.equal(f.state.phase,'service_stopping');
  assert.deepEqual(f.effects,['probe','close']);
});

test('a changed Desktop generation during package verification cannot start service recovery',async()=>{
  const {f}=await serviceUpdateFixture();
  const failed=structuredClone(f.state);
  const oldDesktop=await f.options.desktop('inspect');
  let reads=0;
  f.options.desktop=async operation=>{
    assert.equal(operation,'inspect','the newly observed GUI has no close authorization');
    return ++reads===1?oldDesktop:{state:'running',generation:'104:1'};
  };
  assert.deepEqual(await maintainAssistantCodexDesktop(f.options),{state:'current',failedVersion:'26.101.0.0'});
  assert.equal(reads,2);
  assert.deepEqual(f.state,failed);
  assert.deepEqual(f.effects,[]);
});

test('service recovery refuses replaced artifacts, malformed service generations, failed readiness and late busy admission before effects',async()=>{
  for(const refusal of ['artifact','generation','probe','guard']){
    const {f}=await serviceUpdateFixture();
    if(refusal==='artifact')f.options.prepare=async()=>({version:'26.999.0.0',architecture:'x64'});
    if(refusal==='generation')f.options.service=async()=>({state:'running',generation:'private/path'});
    if(refusal==='probe')f.options.probe=async()=>{throw Error('not ready');};
    if(refusal==='guard'){
      let busy=false;f.options.probe=async()=>{busy=true;};f.options.guard=async()=>{if(busy)throw Error('new pass');};
    }
    await assert.rejects(maintainAssistantCodexDesktop(f.options));
    assert.ok(!f.effects.some(effect=>['close','service_stop','register','service_start','start'].includes(effect)));
    assert.equal(f.state.phase,'failed');
  }
});

test('missing native staging preserves the healthy GUI/service and does not starve discovery of a genuinely newer candidate',async()=>{
  const {f,service}=await serviceUpdateFixture();
  f.options.service=async(operation,generation)=>operation==='staged'?{state:'absent',generation:null}:service(operation,generation);
  assert.equal((await maintainAssistantCodexDesktop(f.options)).state,'current');assert.deepEqual(f.effects,[]);
  assert.equal(f.state.phase,'failed');assert.equal(Object.hasOwn(f.state,'serviceGeneration'),false);
  f.advance();let downloads=0;f.options.download=async()=>{downloads++;return {unchanged:true,etag:'"package-v2"'};};
  await maintainAssistantCodexDesktop(f.options);assert.equal(downloads,1);assert.deepEqual(f.effects,[]);
});

test('service receipt validation retains legacy bytes and rejects missing, undefined or malformed receipts for service phases',async()=>{
  const {f}=await serviceUpdateFixture();const legacy=structuredClone(f.state);
  assert.equal(Object.hasOwn(validateAssistantCodexUpdate(legacy),'serviceGeneration'),false);
  for(const serviceGeneration of [undefined,null,'bad','0:1','1:0']){
    assert.throws(()=>validateAssistantCodexUpdate({...legacy,phase:'service_stopping',serviceGeneration}));
  }
  assert.throws(()=>validateAssistantCodexUpdate({...legacy,serviceGeneration:undefined}));
  assert.throws(()=>validateAssistantCodexUpdate({...legacy,phase:'service_stopping',serviceGeneration:'5:10',arbitrary:true}));
});

test('native service adapter checks admission before spawn and exposes only the fixed SCM modes and closed DTO',async()=>{
  let launched=0;const native=async(_input,options)=>{
    launched++;assert.equal(options.nativeCommand.executable,'signed-worker');
    assert.deepEqual(options.nativeCommand.args,['--codex-service-stop','500:10']);
    assert.equal(options.timeoutMs,30_000);return options.project({schemaVersion:1,state:'stopped',generation:null});
  };
  const options={selectWorker:async()=>({executable:'signed-worker'}),runNative:native};
  for(const [operation,generation] of [['foreign',null],['stop',null],['stop','caller-path'],['start','500:10']])
    await assert.rejects(runAssistantWindowsCodexService(operation,generation,options));
  await assert.rejects(runAssistantWindowsCodexService('stop','500:10',{...options,guard:async()=>{throw Error('revoked');}}));
  assert.equal(launched,0);await runAssistantWindowsCodexService('stop','500:10',options);assert.equal(launched,1);
  await runAssistantWindowsCodexService('staged','26.101.0.0',{...options,runNative:async(_p,o)=>{
    assert.deepEqual(o.nativeCommand.args,['--codex-package-staged','26.101.0.0']);
    return o.project({schemaVersion:1,state:'staged',generation:null});
  }});
  for(const result of [{schemaVersion:1,state:'running',generation:'500:10',raw:'private'},
    {schemaVersion:1,state:'running',generation:'private'}, {schemaVersion:1,state:'unavailable',generation:null}])
    await assert.rejects(runAssistantWindowsCodexService('inspect',null,{...options,runNative:async(_p,o)=>o.project(result)}));
  const registered={schemaVersion:1,state:'registered_running',generation:null};
  assert.deepEqual(await runAssistantWindowsCodexService('restore-status',null,{...options,runNative:async(_p,o)=>{
    assert.deepEqual(o.nativeCommand.args,['--codex-service-restore-status']);
    return o.project(registered);
  }}),registered);
  const denied={schemaVersion:1,state:'control_denied',generation:null};
  assert.deepEqual(await runAssistantWindowsCodexService('recovery-inspect',null,{...options,runNative:async(_p,o)=>{
    assert.deepEqual(o.nativeCommand.args,['--codex-service-recovery-inspect']);
    return o.project(denied);
  }}),denied);
  await assert.rejects(runAssistantWindowsCodexService('recovery-inspect','500:10',options));
  await assert.rejects(runAssistantWindowsCodexService('inspect',null,{...options,runNative:async(_p,o)=>o.project(denied)}));
  await assert.rejects(runAssistantWindowsCodexService('recovery-inspect',null,{...options,runNative:async(_p,o)=>
    o.project({...denied,generation:'500:10'})}));
  await assert.rejects(runAssistantWindowsCodexService('restore-status','500:10',options));
  await assert.rejects(runAssistantWindowsCodexService('inspect',null,{...options,runNative:async(_p,o)=>o.project(registered)}));
  await assert.rejects(runAssistantWindowsCodexService('restore-status',null,{...options,runNative:async(_p,o)=>
    o.project({...registered,generation:'500:10'})}));
});

test('lost install reply reconciles only native version and reopens the SAME Desktop, never installs again',async()=>{
  for(const committed of [false,true]){
    const f=desktopUpdateFixture();let installs=0;
    f.options.install=async()=>{installs++;if(committed)f.setVersion('26.101.0.0');throw new Error('PRIVATE native output');};
    await assert.rejects(maintainAssistantCodexDesktop(f.options));assert.equal(f.state.phase,'installing');
    assert.equal((await maintainAssistantCodexDesktop(f.options)).state,committed?'updated':'failed');
    assert.equal(installs,1);f.advance();
    f.options.download=async()=>({unchanged:true,etag:'"package-v2"'});
    assert.equal((await maintainAssistantCodexDesktop(f.options)).state,committed?'current':'activating');assert.equal(installs,1);
    if(!committed)assert.equal(f.state.failedVersion,'26.101.0.0');
  }
});

test('an interrupted or refused normal close never closes another generation or loops activation',async()=>{
  const f=desktopUpdateFixture();let closes=0,starts=0;
  f.options.desktop=async operation=>{
    if(operation==='close'){closes++;throw new Error('refused');}
    if(operation==='start')starts++;
    return {state:'running',generation:closes?'200:2':'100:1'};
  };
  await assert.rejects(maintainAssistantCodexDesktop(f.options));
  assert.equal((await maintainAssistantCodexDesktop(f.options)).state,'activating');
  assert.equal(closes,1);assert.equal(starts,0);assert.ok(!f.effects.includes('install'));
  f.advance();await assert.rejects(maintainAssistantCodexDesktop(f.options),{code:'ASSISTANT_CODEX_UPDATE_FAILED'});
  assert.equal(closes,1);
});

test('lost asynchronous activation is observed without a second start or installation',async()=>{
  const f=desktopUpdateFixture();let starts=0,visible=false;
  const original=f.options.desktop;
  f.options.desktop=async(operation,generation)=>{
    if(operation==='start'){starts++;return {state:'starting',generation:null};}
    if(starts)return {state:visible?'running':'stopped',generation:visible?'101:2':null};
    return original(operation,generation);
  };
  assert.equal((await maintainAssistantCodexDesktop(f.options)).state,'activating');
  assert.equal((await maintainAssistantCodexDesktop(f.options)).state,'activating');assert.equal(starts,1);
  visible=true;assert.equal((await maintainAssistantCodexDesktop(f.options)).state,'updated');
  assert.equal(starts,1);assert.equal(f.effects.filter(value=>value==='install').length,1);
});

test('a deferred Windows registration can recover a failed receipt only from exact version and a fresh native probe',async()=>{
  const f=desktopUpdateFixture();let installs=0;
  f.options.install=async()=>{installs++;throw Error('unknown');};
  await assert.rejects(maintainAssistantCodexDesktop(f.options));
  assert.equal((await maintainAssistantCodexDesktop(f.options)).state,'failed');
  f.setVersion('26.101.0.0');f.setGeneration('102:3');
  assert.equal((await maintainAssistantCodexDesktop(f.options)).state,'updated');
  assert.equal(installs,1);assert.equal(f.state.failedVersion,null);
});

test('a failed deferred registration gets one automatic idle restart, never a second installation',async()=>{
  const f=desktopUpdateFixture();let installs=0;
  f.options.install=async()=>{installs++;throw Error('unknown original install reply');};
  await assert.rejects(maintainAssistantCodexDesktop(f.options));
  assert.equal((await maintainAssistantCodexDesktop(f.options)).state,'failed');
  const native=f.options.desktop;
  f.options.desktop=async(operation,generation)=>{
    const result=await native(operation,generation);
    // Windows completes its previously staged registration on activation. The
    // recovery has no installer callback: exact version read-back earns success.
    if(operation==='start'&&f.state.phase==='registration_verifying')f.setVersion('26.101.0.0');
    return result;
  };
  assert.deepEqual(await maintainAssistantCodexDesktop(f.options),{state:'activating',blockBusiness:true});
  assert.equal(f.state.phase,'registration_closing');
  assert.deepEqual(await maintainAssistantCodexDesktop(f.options),{state:'updated',version:'26.101.0.0'});
  assert.equal(installs,1);assert.equal(f.effects.filter(effect=>effect==='close').length,2);
  assert.equal(f.state.failedVersion,null);
  assert.deepEqual(f.snapshots.slice(-4).map(value=>value.phase),['registration_closing','registration_starting','registration_verifying','ready']);
});

test('an unsuccessful registration restart is durably exhausted until a newer signed candidate',async()=>{
  const f=desktopUpdateFixture();let installs=0;
  f.options.install=async()=>{installs++;throw Error('unknown');};
  await assert.rejects(maintainAssistantCodexDesktop(f.options));
  assert.equal((await maintainAssistantCodexDesktop(f.options)).state,'failed');
  assert.equal((await maintainAssistantCodexDesktop(f.options)).state,'activating');
  assert.equal((await maintainAssistantCodexDesktop(f.options)).state,'activating');
  f.elapse(10*60_000);
  assert.deepEqual(await maintainAssistantCodexDesktop(f.options),{state:'failed',failedVersion:'26.101.0.0'});
  assert.equal(f.state.phase,'registration_failed');
  const effects=[...f.effects];f.advance();f.options.download=async()=>({unchanged:true,etag:'"package-v2"'});
  assert.equal((await maintainAssistantCodexDesktop(f.options)).state,'current');
  assert.deepEqual(f.effects,effects);assert.equal(installs,1);
  f.setVersion('26.101.0.0');f.setGeneration('103:4');
  assert.equal((await maintainAssistantCodexDesktop(f.options)).state,'updated');
  assert.equal(installs,1);assert.equal(f.state.failedVersion,null);
});

test('an exhausted registration recovery still admits a genuinely newer signed update',async()=>{
  const f=desktopUpdateFixture();let installs=0;
  f.options.install=async()=>{installs++;throw Error('unknown');};
  await assert.rejects(maintainAssistantCodexDesktop(f.options));
  assert.equal((await maintainAssistantCodexDesktop(f.options)).state,'failed');
  assert.equal((await maintainAssistantCodexDesktop(f.options)).state,'activating');
  assert.equal((await maintainAssistantCodexDesktop(f.options)).state,'activating');
  f.elapse(10*60_000);assert.equal((await maintainAssistantCodexDesktop(f.options)).state,'failed');
  f.advance();
  f.options.download=async()=>({etag:'"package-v3"',sha256:'b'.repeat(64)});
  f.options.prepare=async()=>({version:'26.102.0.0',architecture:'x64'});
  f.options.install=async()=>{installs++;f.setVersion('26.102.0.0');};
  assert.deepEqual(await maintainAssistantCodexDesktop(f.options),{state:'updated',version:'26.102.0.0'});
  assert.equal(installs,2);assert.equal(f.state.failedVersion,null);
});

test('lost recovery close and activation replies are observed without repeating either effect',async()=>{
  for(const lost of ['close','start']){
    const f=desktopUpdateFixture();let installs=0;
    f.options.install=async()=>{installs++;throw Error('unknown');};
    await assert.rejects(maintainAssistantCodexDesktop(f.options));
    assert.equal((await maintainAssistantCodexDesktop(f.options)).state,'failed');
    const native=f.options.desktop;let recoveryCloses=0,recoveryStarts=0;
    f.options.desktop=async(operation,generation)=>{
      const result=await native(operation,generation);
      if(operation==='close'){recoveryCloses++;if(lost==='close')throw Error('lost close reply');}
      if(operation==='start'){recoveryStarts++;f.setVersion('26.101.0.0');if(lost==='start')throw Error('lost start reply');}
      return result;
    };
    if(lost==='close')await assert.rejects(maintainAssistantCodexDesktop(f.options));
    else assert.equal((await maintainAssistantCodexDesktop(f.options)).state,'activating');
    if(lost==='start')await assert.rejects(maintainAssistantCodexDesktop(f.options));
    assert.equal((await maintainAssistantCodexDesktop(f.options)).state,'updated');
    assert.equal(recoveryCloses,1);assert.equal(recoveryStarts,1);assert.equal(installs,1);
  }
});

test('registration recovery revalidates the retained signature, readiness and final idle fence before closing',async()=>{
  for(const refusal of ['artifact','readiness','idle']){
    const f=desktopUpdateFixture();f.options.install=async()=>{throw Error('unknown');};
    await assert.rejects(maintainAssistantCodexDesktop(f.options));
    assert.equal((await maintainAssistantCodexDesktop(f.options)).state,'failed');
    const effects=[...f.effects];
    if(refusal==='artifact')f.options.prepare=async()=>({version:'26.102.0.0',architecture:'x64'});
    if(refusal==='readiness')f.options.probe=async()=>{throw Error('not ready');};
    if(refusal==='idle'){
      let busy=false;f.options.probe=async()=>{busy=true;};
      f.options.guard=async()=>{if(busy)throw Error('new task after the readiness read');};
    }
    await assert.rejects(maintainAssistantCodexDesktop(f.options));
    assert.deepEqual(f.effects,effects);assert.equal(f.state.phase,'failed');
  }
});

test('a refused registration-recovery close cannot close another generation or repeat the installer',async()=>{
  const f=desktopUpdateFixture();let installs=0,closes=0,starts=0;
  f.options.install=async()=>{installs++;throw Error('unknown');};
  await assert.rejects(maintainAssistantCodexDesktop(f.options));
  assert.equal((await maintainAssistantCodexDesktop(f.options)).state,'failed');
  f.options.desktop=async operation=>{
    if(operation==='close'){closes++;throw Error('refused');}
    if(operation==='start')starts++;
    return {state:'running',generation:closes?'200:3':'101:2'};
  };
  await assert.rejects(maintainAssistantCodexDesktop(f.options));
  assert.equal(f.state.phase,'registration_closing');
  assert.equal((await maintainAssistantCodexDesktop(f.options)).state,'activating');
  f.elapse(10*60_000);
  await assert.rejects(maintainAssistantCodexDesktop(f.options),{code:'ASSISTANT_CODEX_UPDATE_FAILED'});
  assert.equal(closes,1);assert.equal(starts,0);assert.equal(installs,1);
});

test('feed/signature failures, same versions and downgrades preserve the working Desktop',async()=>{
  for(const mode of ['network','signature','same','older']){
    const f=desktopUpdateFixture();
    if(mode==='network')f.options.download=async()=>{throw Error('PRIVATE');};
    else f.options.prepare=async()=>{if(mode==='signature')throw Error('PRIVATE');return {version:mode==='same'?'26.100.0.0':'26.99.0.0',architecture:'x64'};};
    assert.equal((await maintainAssistantCodexDesktop(f.options)).state,'current');assert.deepEqual(f.effects,[]);
  }
});

test('hook review and post-install readiness cannot be inferred or clear native latches',async()=>{
  const f=desktopUpdateFixture();f.options.probe=async()=>{throw Object.assign(Error(),{code:'ASSISTANT_HOOK_REVIEW_REQUIRED'});};
  assert.equal((await maintainAssistantCodexDesktop(f.options)).state,'hook_review');assert.equal(f.state.phase,'verifying');
  assert.equal(f.effects.filter(value=>value==='install').length,1);
  f.options.probe=async()=>{};assert.equal((await maintainAssistantCodexDesktop(f.options)).state,'updated');
  assert.equal(f.effects.filter(value=>value==='close').length,1);
});

test('the final idle fence prevents every update effect when work or setup raced preparation',async()=>{
  const f=desktopUpdateFixture();let changed=false;
  f.options.guard=async()=>{if(changed)throw Object.assign(Error(),{code:'ASSISTANT_PASS_REVIEW_REQUIRED'});};
  f.options.prepare=async()=>{changed=true;return {version:'26.101.0.0',architecture:'x64'};};
  await assert.rejects(maintainAssistantCodexDesktop(f.options),{code:'ASSISTANT_PASS_REVIEW_REQUIRED'});
  assert.deepEqual(f.effects,[]);assert.equal(f.state.phase,'ready');
});

test('Desktop production composition services an existing default-on device through SAME coordinator/setup idle boundary',async()=>{
  const identity={assistantId:randomUUID(),deviceId:randomUUID(),origin:'https://trelio.ru'};
  const files=new Map();
  const policy=createAssistantHostState({directory:path.join(os.tmpdir(),'synthetic-desktop-policy-'+randomUUID()),store:{get:async()=>null},primitives:{
    ensurePrivateDirectory:async()=>{},assertPrivatePathKind:async file=>{if(!files.has(file))throw Object.assign(Error(),{code:'ENOENT'});},
    readPrivateJsonFile:async file=>structuredClone(files.get(file)),writePrivateJsonFile:async(file,value)=>files.set(file,structuredClone(value)),
  }});
  await policy.saveIdentity(identity);
  let reads=0,idle=0,setup=0,inside=false;
  const local={readCodexUpdatesEnabled:()=>policy.readCodexUpdatesEnabled(),readCodexUpdate:async()=>null,
    readActivation:async()=>null,readActivePass:async()=>null,codexUpdatePackagePath:async()=>'C:\\private\\desktop.msix',
    withSetupLock:async action=>{setup++;inside=true;try{return await action();}finally{inside=false;}},writeCodexUpdate:async()=>{}};
  const runtime={identity,coordinator:{maintainPluginAtIdleBoundary:async action=>{idle++;return action(async()=>{});}}};
  const options={platform:'win32',context:async action=>action({identity,readHealth:async()=>({code:'ready'})},local),
    nativeUpdate:async()=>{assert.equal(inside,true);reads++;throw Error('native unavailable');}};
  await assert.rejects(runProductionAssistantCodexMaintenance(runtime,options),{code:'ASSISTANT_CODEX_UPDATE_FAILED'});
  assert.equal(idle,1);assert.equal(setup,1);assert.equal(reads,1);
  assert.equal([...files.keys()].some(file=>path.basename(file)==='codex-policy.json'),false,'no enabling/setup write is required');
  local.readActivePass=async()=>({kind:'task'});reads=0;
  await assert.rejects(runProductionAssistantCodexMaintenance(runtime,options));assert.equal(reads,0,'native operation must recheck current pass');
  await policy.setCodexUpdatesEnabled(false,identity);idle=0;
  assert.equal((await runProductionAssistantCodexMaintenance(runtime,options)).state,'disabled');assert.equal(reads,0);assert.equal(idle,0);
});

test('live device revocation during download blocks preparation and every GUI/install effect',async()=>{
  const identity={assistantId:randomUUID(),deviceId:randomUUID(),origin:'https://trelio.ru'};
  let authorized=true,healthReads=0;const native=[];
  const client={identity,readHealth:async()=>{healthReads++;if(!authorized)throw Object.assign(Error(),{code:'DIGITAL_ASSISTANT_DEVICE_REVOKED'});return {};}};
  const host={readCodexUpdatesEnabled:async()=>true,readCodexUpdate:async()=>null,writeCodexUpdate:async()=>{},
    readActivation:async()=>null,readActivePass:async()=>null,codexUpdatePackagePath:async()=>'C:\\private\\desktop.msix',withSetupLock:async action=>action()};
  const runtime={identity,coordinator:{maintainPluginAtIdleBoundary:async action=>action(async()=>{})}};
  await assert.rejects(runProductionAssistantCodexMaintenance(runtime,{platform:'win32',context:async action=>action(client,host),
    nativeUpdate:async(operation,options)=>{await options.guard();native.push(operation);return {version:'26.100.0.0',architecture:'x64'};},
    download:async()=>{authorized=false;return {etag:'"new"',sha256:'a'.repeat(64)};},
    desktop:async()=>assert.fail('revoked device cannot close or start Desktop'),probe:async()=>assert.fail('revocation is not readiness'),
  }),{code:'ASSISTANT_CODEX_UPDATE_FAILED'});
  assert.deepEqual(native,['inspect']);assert.ok(healthReads>=3,'native liveness is rechecked after the asynchronous preparation');
});

test('an unfinished Desktop journal excludes plugin servicing before the same tick resumes Desktop recovery',async()=>{
  const result=await runProductionAssistantPluginMaintenance({coordinator:{maintainPluginAtIdleBoundary:()=>assert.fail('plugin side effects raced Desktop recovery')}},
    {platform:'win32',context:async action=>action({}, {readPluginUpdatesEnabled:async()=>true,readCodexUpdate:async()=>({phase:'installing'})})});
  assert.equal(result.state,'codex_pending');
  const effects=[];
  const tick=await runAssistantBackgroundTick({pluginMaintenance:async()=>result,
    codexMaintenance:async()=>{effects.push('recover');return {state:'activating',blockBusiness:true};},
    createHost:async()=>({coordinator:{pollOnce:()=>assert.fail('pending update cannot dispatch tasks')},close:async()=>{effects.push('release');}})});
  assert.equal(tick.state,'blocked');assert.deepEqual(effects,['recover','release']);
});

test('a long Desktop update yields before task claim so the next worker keeps its full native deadline',async()=>{
  let clock=0,closed=false;
  const result=await runAssistantBackgroundTick({now:()=>clock,
    pluginMaintenance:async()=>({state:'disabled'}),codexMaintenance:async()=>{clock=151_000;return {state:'updated',version:'26.101.0.0'};},
    createHost:async()=>({coordinator:{pollOnce:()=>assert.fail('long servicing cannot spend a new task deadline'),
      workOnce:()=>assert.fail('no new pass may start in the old worker budget')},close:async()=>{closed=true;}})});
  assert.deepEqual(result,{schemaVersion:1,state:'idle'});assert.equal(closed,true);
});

test('Desktop servicing never bypasses the independent quota pause or stops model-free polling',async()=>{
  const effects=[];
  const result=await runAssistantBackgroundTick({
    pluginMaintenance:async()=>({state:'disabled'}),codexMaintenance:async()=>{effects.push('update');return {state:'updated'};},
    createHost:async()=>({codexUsage:async()=>{effects.push('quota');return {blocked:true};},
      coordinator:{pollOnce:async()=>{effects.push('poll');},workOnce:()=>assert.fail('Desktop update cannot clear quota admission')},close:async()=>{effects.push('close');}})});
  assert.equal(result.reason,'codex_usage_limited');assert.deepEqual(effects,['update','quota','poll','close']);
});

for(const component of ['Desktop','plugin'])test(`a failed ${component} update survives ordinary MCP success until maintenance verifies recovery`,async()=>{
  const f=fixture();f.state={...snapshot(),code:'runtime_update_failed'};
  let repaired=false;
  const response={structuredContent:{taskNumber:9}};
  const options={
    context:async action=>action(f.client,{
      readPluginUpdate:async()=>component==='plugin'&&!repaired?{stage:'ready',failedVersion:'0.1.14'}:null,
      readCodexUpdate:async()=>component==='Desktop'&&!repaired?{phase:'failed',failedVersion:'26.101.0.0'}:null,
    }),
    versions:()=>versions,
    proxyFor:async()=>({listTools:async()=>[],callTool:async()=>response}),
    readDraftRecovery:async()=>null,
  };
  await executeAssistantRuntimeRequest({operation:'list'},options);
  assert.deepEqual(await executeAssistantRuntimeRequest({operation:'call',name:'get_task',arguments:{}},options),response);
  assert.equal((await executeAssistantRuntimeRequest({operation:'health_check'},options)).code,'runtime_update_failed');
  assert.deepEqual(f.reports.map(value=>value.code),Array(3).fill('runtime_update_failed'));
  // A concurrent delivery incident replaces the displayed update error.
  // Its business receipt still cannot establish that the installer recovered.
  f.state={...f.state,code:'dispatch_review_required',latchedCodes:['dispatch_review_required']};
  await options.context(reportAssistantDispatchRecovery);
  assert.equal(f.reports.length,3,'no premature ready notification');
  repaired=true;
  await options.context(reportAssistantDispatchRecovery);
  assert.equal(f.reports.at(-1).clearedReason,'dispatch_review_required');
  assert.equal((await executeAssistantRuntimeRequest({operation:'health_check'},options)).code,'ready');
});

test('Desktop download freezes official code bytes and rejects redirects, truncation and quota excess',async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'codex-update-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const packagePath=path.join(root,'desktop.msix'),bytes=Buffer.alloc(1024,42),requests=[];
  const fetcher=async(url,options)=>{
    requests.push(options.method);assert.equal(url,'https://persistent.oaistatic.com/codex-app-prod/ChatGPT-x64.msix');
    assert.equal(options.redirect,'error');assert.equal(options.credentials,'omit');
    return new Response(options.method==='HEAD'?null:bytes,{headers:{etag:'"same"','content-length':String(bytes.length)}});
  };
  const result=await downloadCodexDesktop({architecture:'x64',packagePath,fetcher});assert.match(result.sha256,/^[a-f0-9]{64}$/u);
  assert.deepEqual(await fs.readFile(packagePath),bytes);
  assert.deepEqual(await downloadCodexDesktop({architecture:'x64',packagePath,fetcher,etag:'"same"'}),{unchanged:true,etag:'"same"'});
  assert.deepEqual(requests,['HEAD','GET','HEAD']);
  let headOnly=0;
  const metadata=await downloadCodexDesktop({architecture:'x64',packagePath,installedVersion:'26.101.0.0',fetcher:async(_url,options)=>{
    assert.equal(options.method,'HEAD');headOnly++;
    return new Response(null,{headers:{etag:'"new-blob"','x-ms-meta-package_identity':'OpenAI.Codex',
      'x-ms-meta-package_version':'26.101.0.0','x-ms-meta-architecture':'x64'}});
  }});
  assert.deepEqual(metadata,{unchanged:true,etag:'"new-blob"'});assert.equal(headOnly,1);
  for(const mode of ['quota','truncated','encoding','changed']){
    await assert.rejects(downloadCodexDesktop({architecture:'x64',packagePath,fetcher:async(_url,options)=>new Response(options.method==='HEAD'?null:bytes,
      {headers:{etag:mode==='changed'&&options.method==='GET'?'"other"':'"same"','content-length':mode==='quota'?String(2**31):'2048',
        ...(mode==='encoding'?{'content-encoding':'gzip'}:{})}})}));
    assert.deepEqual(await fs.readFile(packagePath),bytes,'failed download cannot replace the inspected artifact');
  }
});

test('native Desktop servicing uses fixed OS modules and defers in-use registration without force',async()=>{
  assert.match(ASSISTANT_CODEX_UPDATE_SCRIPT,/Add-AppxPackage -Path.*-DeferRegistrationWhenPackagesAreInUse/);
  assert.doesNotMatch(ASSISTANT_CODEX_UPDATE_SCRIPT,/ForceApplicationShutdown|ForceTargetApplicationShutdown|ForceUpdateFromAnyVersion|AllowUnsigned|RunAs|ExecutionPolicy/);
  assert.match(ASSISTANT_CODEX_UPDATE_SCRIPT,/Get-AuthenticodeSignature/);assert.match(ASSISTANT_CODEX_UPDATE_SCRIPT,/\[IO.FileShare\]::Read/);
  assert.match(ASSISTANT_CODEX_UPDATE_SCRIPT,/identity.Publisher -cne \$installed.Publisher/);
  assert.match(ASSISTANT_CODEX_UPDATE_SCRIPT,/DtdProcessing.*Prohibit/);
  let invoked=0;
  await assert.rejects(runAssistantWindowsCodexUpdate('evil',{runNative:()=>{invoked++;}}));assert.equal(invoked,0);
  await assert.rejects(runAssistantWindowsCodexUpdate('inspect',{guard:async()=>{throw Object.assign(Error(),{code:'DIGITAL_ASSISTANT_DEVICE_REVOKED'});},
    runNative:()=>{invoked++;}}),{code:'DIGITAL_ASSISTANT_DEVICE_REVOKED'});
  assert.equal(invoked,0,'the real native adapter checks liveness before spawning the OS helper');
  const result=await runAssistantWindowsCodexUpdate('inspect',{runNative:async(_input,options)=>options.project({schemaVersion:1,version:'26.100.0.0',architecture:'arm64'})});
  assert.equal(result.architecture,'arm64');
  await assert.rejects(runAssistantWindowsCodexUpdate('inspect',{runNative:async(_input,options)=>options.project({schemaVersion:1,version:'26.100.0.0',architecture:'x64',private:'never'})}));
});

test('Windows parses the complete Desktop helper and executes its real read/refusal boundary without installing',
  {skip:process.platform!=='win32'},async()=>{
    const {runAssistantWindowsBackgroundNative}=await import('../host-runtime/scripts/trelio-assistant-setup.mjs');
    const source=Buffer.from(ASSISTANT_CODEX_UPDATE_SCRIPT,'utf8').toString('base64');
    const script=`[void][Console]::In.ReadToEnd();$source=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${source}'));$tokens=$null;$errors=$null;[void][Management.Automation.Language.Parser]::ParseInput($source,[ref]$tokens,[ref]$errors);if($errors.Count){exit 1};[Console]::Out.Write('{"schemaVersion":1,"version":"26.100.0.0","architecture":"x64"}')`;
    const parsed=await runAssistantWindowsBackgroundNative({operation:'inspect'},{script,project:value=>value});
    assert.equal(parsed.version,'26.100.0.0');
    const observed=await runAssistantWindowsCodexUpdate('inspect');
    assert.ok(observed.state==='not_installed'||/^\d+\.\d+\.\d+\.\d+$/u.test(observed.version));
    // Invalid digest is rejected before opening any candidate/deployment. This
    // test uses the production script, not a mock deployment or a trusted cert.
    await assert.rejects(runAssistantWindowsBackgroundNative({operation:'install',sha256:'invalid',packagePath:'C:\\invalid.msix'},
      {script:ASSISTANT_CODEX_UPDATE_SCRIPT,project:()=>assert.fail('invalid install cannot succeed')}));
  });
const snapshot=()=>({revision:0,generation:0,code:'ready',latchedCodes:[],compatibility:{minimumPluginVersion:'3.2.3',minimumRuntimeVersion:'4.9.0'}});
const fixture=()=>{
  let state=snapshot();const reports=[];
  return {reports,get state(){return state;},set state(value){state={...value,latchedCodes:[...new Set([...(value.latchedCodes??[]),...(['codex_auth_required','hook_review_required','dispatch_review_required','codex_capacity_wait'].includes(value.code)?[value.code]:[])])]};},
    client:{readHealth:async()=>structuredClone(state),reportHealth:async input=>{
      assert.equal(input.expectedRevision,state.revision);assert.match(input.clientRequestId,/^[a-f0-9-]{36}$/u);
      const latched=new Set(state.latchedCodes);if(['codex_auth_required','hook_review_required','dispatch_review_required','codex_capacity_wait'].includes(input.code))latched.add(input.code);
      if(input.clearedReason)latched.delete(input.clearedReason);
      const code=input.code==='ready'?(latched.has('codex_auth_required')?'codex_auth_required':latched.has('hook_review_required')?'hook_review_required':latched.has('dispatch_review_required')?'dispatch_review_required':latched.has('codex_capacity_wait')?'codex_capacity_wait':'ready'):input.code;
      reports.push(input);state={...state,revision:state.revision+1,code,latchedCodes:[...latched]};return state;
    }},
  };
};

test('optional releases do not block; real shared minimum is checked without relying on model errors',()=>{
  assert.equal(assistantHealthCompatibility(snapshot(),versions),null);
  assert.equal(assistantHealthCompatibility({...snapshot(),compatibility:{minimumPluginVersion:'3.2.4',minimumRuntimeVersion:'4.9.0'}},versions),'plugin_update_required');
  assert.equal(assistantHealthCompatibility({...snapshot(),compatibility:{minimumPluginVersion:'3.2.3',minimumRuntimeVersion:'5.0.1'}},versions),'runtime_update_failed');
  assert.throws(()=>assistantHealthCompatibility({...snapshot(),compatibility:{minimumPluginVersion:'garbage'}},versions),/INVALID_RESPONSE/);
  assert.equal(assistantHealthFailure(new Error('Please reinstall plugin PRIVATE')),null,'never infer a cause from prose');
  for(const code of ['__proto__','constructor','toString'])assert.equal(assistantHealthFailure({code}),null,'health identity is a closed own-key map');
});

test('maintenance has no model turn and cannot clear an unrelated auth/trust failure',async()=>{
  const f=fixture();let probes=0;
  const options={client:f.client,versions,probe:async()=>{probes++;}};
  await maintainAssistantHost(options);assert.equal(f.state.code,'ready');
  f.state={...f.state,code:'hook_review_required'};await maintainAssistantHost(options);
  assert.equal(f.state.code,'hook_review_required','metadata success is not hook approval');
  f.state={...f.state,code:'codex_auth_required'};await maintainAssistantHost(options);assert.equal(f.state.code,'codex_auth_required');
  await maintainAssistantHost({...options,failure:'runtime_update_failed'});
  assert.equal(f.state.code,'runtime_update_failed');assert.ok(f.state.latchedCodes.includes('codex_auth_required'));
  await maintainAssistantHost(options);assert.equal(f.state.code,'codex_auth_required','the newer updater error did not erase native login');
  f.state={...snapshot(),revision:f.state.revision,code:'runtime_update_failed'};
  await maintainAssistantHost(options);assert.equal(f.state.code,'ready');
  assert.equal(probes,5,'a failed update never starts the activation probe');
  assert.ok(!JSON.stringify(f.reports).includes('PRIVATE'));
});

test('a retained failed plugin candidate reports automatic servicing failure while the compatible old worker continues',async()=>{
  for(const state of ['current','rolled_back']){
    const f=fixture(),effects=[];
    f.state={...snapshot(),code:'hook_review_required'};
    // This is the actual updater result after its known-good rollback. The
    // failed version must remain latched; neither this report nor polling can
    // reinstall it, clear trust, or turn metadata into business completion.
    const retained={state,version:'0.1.9',failedVersion:'0.1.11'};
    const result=await runAssistantBackgroundTick({
      pluginMaintenance:async()=>structuredClone(retained),
      codexMaintenance:async()=>({state:'disabled'}),
      createHost:async()=>({coordinator:{pollOnce:async()=>effects.push('poll'),
        workOnce:async()=>{effects.push('work');return null;},dispatchStatus:async()=>({state:'ready'})},
        reportDispatchFailure:error=>reportAssistantMaintenanceFailure(error,f.client),
        close:async()=>effects.push('close')})});
    assert.equal(result.state,'idle');
    assert.deepEqual(effects,['poll','work','close']);
    assert.equal(f.state.code,'runtime_update_failed','a candidate failure is not a hard plugin minimum or a manual restart requirement');
    assert.ok(f.state.latchedCodes.includes('hook_review_required'),'servicing cannot approve hooks');
    assert.deepEqual(retained,{state,version:'0.1.9',failedVersion:'0.1.11'});
    assert.ok(!f.reports.some(value=>value.code==='ready'||value.clearedReason));
  }
  assert.equal(assistantHealthFailure({code:'ASSISTANT_PLUGIN_UPDATE_REQUIRED'}),'plugin_update_required');
  assert.equal(assistantHealthFailure({code:'TRELIO_PLUGIN_RESTART_REQUIRED'}),'plugin_restart_required');
});

test('confirmed plugin floor requests owner action even if updater fails; unknown network error never reports recovery',async()=>{
  const f=fixture();f.state={...f.state,compatibility:{minimumPluginVersion:'3.3.0',minimumRuntimeVersion:'4.9.0'}};
  await maintainAssistantHost({client:f.client,versions,failure:'runtime_update_failed',probe:async()=>assert.fail('obsolete plugin must not probe business')});
  assert.equal(f.state.code,'plugin_update_required');
  f.state={...snapshot(),code:'connection_lost'};
  const before=f.reports.length;
  await assert.rejects(maintainAssistantHost({client:f.client,versions,probe:async()=>{throw Object.assign(new Error(),{code:'ASSISTANT_TRANSPORT_UNAVAILABLE'});}}));
  assert.equal(f.reports.length,before);
});

test('current-runtime request uses the exact loader, bounded stdin/UTF-8 output, and never retries the tool',async()=>{
  let calls=0,received;
  const result=await requestCurrentAssistantRuntime({operation:'call',name:'get_task',arguments:{note:'Привет'}},{
    environment:{TRELIO_PLUGIN_ROOT:'/fixture/plugin'},resolveLoader:async()=>'/fixture/plugin/scripts/trelio-host-runtime-loader.mjs',
    spawnProcess:(executable,args,options)=>{
      calls++;assert.equal(executable,process.execPath);assert.deepEqual(args,['/fixture/plugin/scripts/trelio-host-runtime-loader.mjs','bridge','assistant','request']);
      assert.equal(options.shell,false);assert.deepEqual(options.stdio,['pipe','pipe','ignore']);
      const child=new EventEmitter();child.stdin=new PassThrough();child.stdout=new PassThrough();child.kill=()=>{};
      let input='';child.stdin.on('data',chunk=>input+=chunk);child.stdin.on('finish',()=>queueMicrotask(()=>{
        received=JSON.parse(input);const bytes=Buffer.from(JSON.stringify({value:{text:'Привет'}}));
        const split=bytes.indexOf(Buffer.from('П'))+1;child.stdout.write(bytes.subarray(0,split));child.stdout.write(bytes.subarray(split));child.emit('close',0);
      }));return child;
    },
  });
  assert.deepEqual(result,{text:'Привет'});assert.equal(received.arguments.note,'Привет');assert.equal(calls,1);
  await assert.rejects(requestCurrentAssistantRuntime({operation:'call',name:'get_task',arguments:{},command:'PRIVATE'},{resolveLoader:async()=>assert.fail('invalid input touched loader')}),/REQUEST_INVALID/);
});

test('worker preserves one response and never exposes raw exceptions or copies credentials',async()=>{
  const output=new PassThrough();let raw='';output.on('data',chunk=>raw+=chunk);
  await runAssistantEntry(['request'],{input:Readable.from([JSON.stringify({operation:'list'})]),output,
    executeRequest:async()=>{throw new Error('PRIVATE CREDENTIAL');}});
  assert.ok(!raw.includes('PRIVATE'));assert.equal(JSON.parse(raw).failure,'ASSISTANT_SETUP_UNAVAILABLE');
});

test('source setup failures survive the worker and facade without private diagnostics or replay',async()=>{
  for(const code of ['ASSISTANT_SOURCE_SETUP_TELEGRAM_NETWORK_UNAVAILABLE','TRELIO_SKILL_RUNTIME_EXIT_2',
    'ASSISTANT_SOURCE_SETUP_TELEGRAM_PASSWORD_INVALID','ASSISTANT_SOURCE_SETUP_TELEGRAM_CODE_EXPIRED',
    'ASSISTANT_SOURCE_SETUP_TELEGRAM_PHONE_BANNED',
    'TRELIO_SKILL_RUNTIME_OUTPUT_INVALID','TRELIO_SKILL_PYTHON_REQUIRED']){
    const output=new PassThrough();let raw='',executions=0,spawns=0;
    output.on('data',chunk=>raw+=chunk);
    await runAssistantEntry(['request'],{input:Readable.from([JSON.stringify({operation:'list'})]),output,
      executeRequest:async()=>{executions++;throw Object.assign(new Error('PRIVATE_FACTOR'),{code,details:{path:'PRIVATE_PATH'}});}});
    assert.deepEqual(JSON.parse(raw),{failure:code});assert.equal(executions,1);
    await assert.rejects(requestCurrentAssistantRuntime({operation:'list'},{resolveLoader:async()=>'/fixture/loader.mjs',
      spawnProcess:()=>{
        spawns++;const child=new EventEmitter();child.stdin=new PassThrough();child.stdout=new PassThrough();child.kill=()=>{};
        child.stdin.resume();child.stdin.on('finish',()=>queueMicrotask(()=>{child.stdout.write(raw);child.emit('close',0);}));return child;
      }}),error=>error.code===code);
    assert.equal(spawns,1);assert.doesNotMatch(raw,/PRIVATE/);
  }
});

test('the longer private worker wait is reserved for the fixed protected setup tools, never general commands',async()=>{
  let spawns=0;
  const options={timeoutMs:11*60_000,resolveLoader:async()=>'/fixture/loader.mjs',spawnProcess:()=>{
    spawns++;const child=new EventEmitter();child.stdin=new PassThrough();child.stdout=new PassThrough();child.kill=()=>{};
    child.stdin.resume();child.stdin.on('finish',()=>queueMicrotask(()=>{child.stdout.write(JSON.stringify({value:{state:'configuration_saved'}}));child.emit('close',0);}));return child;
  }};
  await assert.rejects(requestCurrentAssistantRuntime({operation:'call',name:'get_task',arguments:{}},options),/REQUEST_INVALID/);
  assert.equal(spawns,0);
  for(const name of ['configure_assistant_email_source','configure_assistant_telegram_source','configure_assistant_max_source']){
    const before=spawns;
    const result=await requestCurrentAssistantRuntime({operation:'call',name,arguments:{}},options);
    assert.equal(result.state,'configuration_saved');assert.equal(spawns,before+1);
    await assert.rejects(requestCurrentAssistantRuntime({operation:'call',name,arguments:{}},
      {...options,timeoutMs:11*60_000+1}),/REQUEST_INVALID/);
    assert.equal(spawns,before+1);
  }
});

test('a failed worker invocation is not retried or replaced with a human profile',async()=>{
  let spawns=0;
  await assert.rejects(requestCurrentAssistantRuntime({operation:'call',name:'get_task',arguments:{}},{
    resolveLoader:async()=>'/fixture/loader.mjs',spawnProcess:()=>{
      spawns++;const child=new EventEmitter();child.stdin=new PassThrough();child.stdout=new PassThrough();child.kill=()=>{};
      child.stdin.resume();child.stdin.on('finish',()=>queueMicrotask(()=>{
        child.stdout.write(JSON.stringify({failure:'ASSISTANT_ACCESS_DENIED'}));child.emit('close',0);
      }));return child;
    },
  }),{code:'ASSISTANT_ACCESS_DENIED'});
  assert.equal(spawns,1);
});

test('a vanished exact loaded shell reports restart through the protected control plane without another loader',async()=>{
  const f=fixture();
  await reportAssistantMaintenanceFailure({code:'TRELIO_PLUGIN_RESTART_REQUIRED',message:'PRIVATE path'},f.client);
  assert.equal(f.state.code,'plugin_restart_required');
  assert.ok(!JSON.stringify(f.reports).includes('PRIVATE'));
  await maintainAssistantHost({client:f.client,versions,probe:async()=>{}});
  assert.equal(f.state.code,'ready','a new worker through the valid loaded shell confirms restart recovery');
  const before=f.reports.length;
  await reportAssistantMaintenanceFailure({code:'UNKNOWN',message:'Please reinstall'},f.client);
  assert.equal(f.reports.length,before);
});

test('only a successful protected read clears hook review; metadata cannot clear native login',()=>{
  const current={code:'plugin_update_required',latchedCodes:['hook_review_required','codex_auth_required']};
  assert.deepEqual(assistantHealthyBoundary(current,{operation:'list'}),{code:'ready'});
  assert.deepEqual(assistantHealthyBoundary(current,{operation:'call',name:'get_assistant_status'}),{code:'ready'});
  assert.deepEqual(assistantHealthyBoundary(current,{operation:'call',name:'prepare_assistant_source_account'}),{code:'ready'});
  assert.deepEqual(assistantHealthyBoundary(current,{operation:'call',name:'configure_assistant_email_source'}),{code:'ready'});
  assert.deepEqual(assistantHealthyBoundary(current,{operation:'call',name:'verify_assistant_email_source'}),{code:'ready'});
  assert.deepEqual(assistantHealthyBoundary(current,{operation:'call',name:'get_task'}),{code:'ready',clearedReason:'hook_review_required'});
});


test('retained dispatch failures report one closed reason and only the committed recovery boundary may clear it',async()=>{
  const f=fixture();
  for(const code of ['ASSISTANT_COORDINATOR_DELIVERY_UNCERTAIN','ASSISTANT_COORDINATOR_DELIVERY_REVIEW_REQUIRED',
    'ASSISTANT_COORDINATOR_PROVISION_REVIEW_REQUIRED','ASSISTANT_COORDINATOR_HOST_REVIEW_REQUIRED',
    'ASSISTANT_INTAKE_PROVISION_REVIEW_REQUIRED','ASSISTANT_INTAKE_REVIEW_REQUIRED'])
    assert.equal(assistantHealthFailure({code,message:'PRIVATE'}),'dispatch_review_required');
  assert.equal(assistantHealthFailure({code:'ASSISTANT_INTAKE_CHANGED'}),null);
  assert.equal(assistantHealthFailure({code:'ASSISTANT_COORDINATOR_SETUP_REQUIRED'}),null);
  await reportAssistantMaintenanceFailure({code:'ASSISTANT_COORDINATOR_DELIVERY_UNCERTAIN',message:'PRIVATE'},f.client);
  assert.equal(f.reports.at(-1).code,'dispatch_review_required');
  const reported=f.reports.length;
  await reportAssistantMaintenanceFailure({code:'ASSISTANT_COORDINATOR_DELIVERY_UNCERTAIN'},f.client);
  assert.equal(f.reports.length,reported,'worker/parent observation of the same fence does not post twice');
  await maintainAssistantHost({client:f.client,versions,probe:async()=>{}});
  assert.equal(f.state.code,'dispatch_review_required','signed metadata/catalogue success never clears retained dispatch review');
  assert.deepEqual(assistantHealthyBoundary(f.state,{operation:'list'}),{code:'ready'});
  assert.deepEqual(assistantHealthyBoundary(f.state,{operation:'call',name:'get_task'}),{code:'ready'});
  await reportAssistantDispatchRecovery(f.client);
  assert.equal(f.reports.at(-1).clearedReason,'dispatch_review_required');
  f.state={...f.state,code:'plugin_update_required',latchedCodes:['dispatch_review_required']};
  const count=f.reports.length;await reportAssistantDispatchRecovery(f.client);
  assert.equal(f.reports.length,count,'a business receipt does not clear a newer unrelated outage');
  await reportAssistantDispatchRecovery({readHealth:async()=>{throw new Error('PRIVATE');}});
  await reportAssistantDispatchRecovery({readHealth:async()=>({code:'dispatch_review_required',revision:1}),
    reportHealth:async()=>{throw new Error('PRIVATE');}});
  assert.ok(!JSON.stringify(f.reports).includes('PRIVATE'));
});

for(const permitted of [false,true])test(`health offers a retained pass only the coordinator-fenced signed update (allowed=${permitted})`,async()=>{
  let updates=0,closed=0,checks=0,boundaries=0;
  const result=await executeAssistantRuntimeRequest({operation:'health'},{
    context:async action=>action({}, {readActivation:async()=>null,readActivePass:async()=>({retained:true})}),
    createRuntimeHost:async()=>({coordinator:{updateRuntimeAtBoundary:async update=>{
      boundaries++;if(permitted)await update();return permitted;
    }},close:async()=>{closed++;}}),
    upgradeRuntime:async options=>{assert.equal(options.timeoutMs,30000);updates++;},
    requestRuntime:async request=>{assert.deepEqual(request,{operation:'health_check'});checks++;return {state:'checked'};},
  });
  assert.deepEqual(result,permitted?{state:'checked'}:{schemaVersion:1,state:'deferred'});
  assert.equal(boundaries,1);assert.equal(closed,1);assert.equal(checks,permitted?1:0);
  assert.equal(updates,permitted?1:0);
});

test('a concurrent task leaves assistant update health and the recovery notice untouched',async()=>{
  const f=fixture(),effects=[];
  f.state={...f.state,code:'runtime_update_failed'};
  const options={
    context:async action=>action(f.client,{readActivation:async()=>null,readActivePass:async()=>({retained:true})}),
    createRuntimeHost:async()=>({coordinator:{updateRuntimeAtBoundary:async()=>{
      effects.push('busy');throw Object.assign(new Error(),{code:'ASSISTANT_COORDINATOR_BUSY'});
    }},close:async()=>{effects.push('close');}}),
    versions:()=>versions,
    upgradeRuntime:async()=>{effects.push('update');},
    requestRuntime:async()=>{effects.push('health_check');},
  };
  assert.deepEqual(await executeAssistantRuntimeRequest({operation:'health'},options),{schemaVersion:1,state:'deferred'});
  assert.deepEqual(effects,['busy','close']);
  assert.equal(f.state.code,'runtime_update_failed');
  assert.deepEqual(f.reports,[]);
});

test('the signed tick returns a paced capacity wait without an old-parent generic dispatch failure',async()=>{
  const reports=[];let closed=0;
  const dispatch={state:'blocked',reasons:['model_capacity'],failure:{code:'ASSISTANT_CODEX_MODEL_CAPACITY',stage:'readback'}};
  const result=await runAssistantBackgroundTick({pluginMaintenance:async()=>({state:'disabled'}),codexMaintenance:async()=>({state:'disabled'}),
    createHost:async()=>({coordinator:{pollOnce:async()=>{},workOnce:async()=>{throw Object.assign(new Error('closed'),{code:'ASSISTANT_COORDINATOR_DELIVERY_UNCERTAIN'});},
      dispatchStatus:async()=>dispatch,modelCapacityRetryDelay:()=>60_000},reportDispatchFailure:async error=>{reports.push(error.code);},close:async()=>{closed++;}})});
  assert.equal(result.nextPollMs,60_000);assert.equal(result.state,'blocked');assert.equal(closed,1);
  assert.deepEqual(reports,['ASSISTANT_CODEX_MODEL_CAPACITY']);assert.ok(!result.dispatch.reasons.includes('delivery_uncertain'));
  const f=fixture();await reportAssistantMaintenanceFailure({code:'ASSISTANT_CODEX_MODEL_CAPACITY'},f.client);
  await reportAssistantMaintenanceFailure({code:'ASSISTANT_CODEX_MODEL_CAPACITY'},f.client);assert.equal(f.reports.length,1);
  await maintainAssistantHost({client:f.client,versions,probe:async()=>{}});
  assert.equal(f.state.code,'codex_capacity_wait');
  await reportAssistantDispatchRecovery(f.client);assert.equal(f.state.code,'ready');assert.equal(f.reports.at(-1).clearedReason,'codex_capacity_wait');
});

test('Windows computer sampler persists bounded minute evidence and never retries an ambiguous report',async()=>{
  const {maintainAssistantHostHealth,validateAssistantHostSnapshot}=await import('../host-runtime/scripts/trelio-assistant-codex.mjs');
  let at=Date.now(),journal=null,revision=0,enabled=true,total=100,idle=20,posts=0,failed=false;
  const bodies=[];
  const dependencies={platform:'win32',supervisorGeneration:randomUUID(),environment:{SystemRoot:'C:\\Windows'},now:()=>at,
    client:{readHostHealth:async()=>({enabled,revision,settingsRevision:0}),reportHostHealth:async body=>{
      posts++;bodies.push(body);revision++;if(failed)throw new Error('transport');return {enabled,revision,settingsRevision:0};}},
    readJournal:async()=>journal,writeJournal:async value=>{journal=structuredClone(value);},
    osApi:{cpus:()=>[{times:{idle,user:total-idle}}],freemem:()=>4*1024**3,totalmem:()=>8*1024**3,release:()=> '10.0.26100',uptime:()=>3600},
    statfs:async root=>{assert.equal(root,'C:\\');return {blocks:100*1024,bavail:20*1024,bsize:1024**2};},
    readNative:async()=>({codex:'running',events:{status:'available',value:{systemCritical:0,applicationCrashes:0}}})};
  await maintainAssistantHostHealth(dependencies);assert.equal(posts,1);assert.equal(bodies[0].samples[0].cpu.status,'error','no first-sample invented CPU');
  for(let minute=1;minute<=5;minute++){at+=60_000;total+=100;idle+=5;await maintainAssistantHostHealth(dependencies);}
  assert.equal(posts,2);assert.equal(bodies[1].samples.length,5);assert.equal(bodies[1].samples[0].cpu.value,95);
  for(const sample of bodies[1].samples)assert.deepEqual(validateAssistantHostSnapshot(sample),sample);
  dependencies.supervisorGeneration=randomUUID();at+=60_000;await maintainAssistantHostHealth(dependencies);
  assert.equal(journal.supervisorRestarts,1,'native supervisor generation survives worker replacement without counting each tick');
  failed=true;at+=300_000;await assert.rejects(maintainAssistantHostHealth(dependencies));assert.equal(posts,3);
  await maintainAssistantHostHealth(dependencies);assert.equal(posts,3,'lost POST result never resends its attempted batch');
  enabled=false;at+=60_000;await maintainAssistantHostHealth(dependencies);assert.equal(journal,null);assert.equal(posts,3);
  await assert.rejects(Promise.resolve().then(()=>validateAssistantHostSnapshot({...bodies[0].samples[0],hostname:'PRIVATE'})));
});

test('sampler failures stay outside business readiness and maintain a minute cadence even behind quota blocks',async()=>{
  const {runAssistantBackgroundTick}=await import('../host-runtime/scripts/trelio-assistant-entry.mjs');
  let samples=0,closed=0,polled=0;
  const createHost=async()=>({hostHealth:async()=>{samples++;return {enabled:true};},codexUsage:async()=>({blocked:true}),
    coordinator:{pollOnce:async()=>{polled++;}},close:async()=>{closed++;}});
  const result=await runAssistantBackgroundTick({createHost,pluginMaintenance:async()=>({state:'disabled'}),codexMaintenance:async()=>({state:'disabled'})});
  assert.equal(samples,1);assert.equal(polled,1);assert.equal(closed,1);assert.equal(result.reason,'codex_usage_limited');assert.equal(result.nextPollMs,60_000);
  const failed=await runAssistantBackgroundTick({createHost:async()=>({...await createHost(),hostHealth:async()=>{throw new Error('no telemetry');}}),
    pluginMaintenance:async()=>({state:'disabled'}),codexMaintenance:async()=>({state:'disabled'})});
  assert.equal(failed.reason,'codex_usage_limited','telemetry never invents or clears a quota block');
});

test('Windows executes the actual bounded telemetry pipe without privileged changes', {skip:process.platform!=='win32'},async()=>{
  const {maintainAssistantHostHealth,validateAssistantHostSnapshot}=await import('../host-runtime/scripts/trelio-assistant-codex.mjs');
  let journal=null,snapshot=null;
  await maintainAssistantHostHealth({readJournal:async()=>journal,writeJournal:async value=>{journal=value;},
    client:{readHostHealth:async()=>({enabled:true,settingsRevision:0,revision:0}),reportHostHealth:async body=>{
      snapshot=body.samples[0];return {enabled:true,settingsRevision:0,revision:1};}}});
  assert.ok(snapshot);validateAssistantHostSnapshot(snapshot);
  assert.equal(snapshot.windows.status,'available');assert.equal(snapshot.memory.status,'available');assert.equal(snapshot.disk.status,'available');
  assert.doesNotMatch(JSON.stringify(snapshot),/hostname|USERPROFILE|commandLine|Message|\\\\Windows/iu);
});


test('an observed critical Windows event flushes before the ordinary five-minute report',async()=>{
  const {maintainAssistantHostHealth}=await import('../host-runtime/scripts/trelio-assistant-codex.mjs');
  let at=Date.now(),journal=null,revision=0,critical=0,posts=0;
  const dependencies={platform:'win32',environment:{},now:()=>at,readJournal:async()=>journal,writeJournal:async value=>{journal=value;},
    osApi:{cpus:()=>[],freemem:()=>2*1024**3,totalmem:()=>4*1024**3,release:()=> '10.0.26100',uptime:()=>100},
    readNative:async()=>({codex:'running',events:{status:'available',value:{systemCritical:critical,applicationCrashes:0}}}),
    client:{readHostHealth:async()=>({enabled:true,settingsRevision:0,revision}),reportHostHealth:async body=>{
      posts++;revision++;assert.equal(body.samples.at(-1).events.value.systemCritical,critical);
      return {enabled:true,settingsRevision:0,revision};}}};
  await maintainAssistantHostHealth(dependencies);assert.equal(posts,1);
  at+=60_000;critical=1;
  await maintainAssistantHostHealth(dependencies);assert.equal(posts,2,'critical evidence does not wait another four minutes');
});

for(const retained of [false,true])test(`maintenance reports only an actual updater failure, not a lost probe (retained=${retained})`,async()=>{
  const f=fixture(),steps=[];
  const lost=Object.assign(new Error('private probe detail'),{code:'ASSISTANT_RUNTIME_REQUEST_EMPTY_RESPONSE'});
  const options={
    context:async action=>action(f.client,{readActivePass:async()=>retained?{}:null}),
    createRuntimeHost:async()=>({coordinator:{updateRuntimeAtBoundary:async update=>{
      await update();return true;
    }},close:async()=>{}}),
    versions:()=>versions,
    upgradeRuntime:async()=>{steps.push('updated');},
    requestRuntime:async()=>{steps.push('probe');throw lost;},
    backgroundRecovery:async()=>assert.fail('an unknown probe cannot prove recovery'),
  };
  const check=overrides=>executeAssistantRuntimeRequest({operation:'health'},{...options,...overrides});
  // A concurrent health writer may have already committed the correct state.
  // Losing its response must neither invent a failure nor clear a real one.
  for(const code of ['ready','runtime_update_failed']){
    f.state={...snapshot(),code};
    assert.deepEqual(await check(),{schemaVersion:1,state:'deferred'});
    assert.deepEqual(f.reports,[]);
    assert.equal(f.state.code,code);
  }
  assert.deepEqual(steps,['updated','probe','updated','probe']);
  await check({upgradeRuntime:async()=>{throw new Error('private update detail');}});
  assert.deepEqual(f.reports.map(r=>r.code),['runtime_update_failed']);
  await check({requestRuntime:async()=>{throw Object.assign(new Error(),{code:'ASSISTANT_CODEX_AUTH_REQUIRED'});}});
  assert.equal(f.state.code,'codex_auth_required');
  assert.ok(!JSON.stringify(f.reports).includes('private'));
});
