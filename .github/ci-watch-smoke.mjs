// node smoke.mjs <runtime-repository> <trusted-codex-executable>
// No desktop sessions, account, API tokens, or real model provider. The only
// persistence available to the child processes is a fresh disposable profile.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';
const moduleAt = file => pathToFileURL(path.join(process.argv[2], 'host-runtime', 'scripts', file)).href;
const {createCodexSubscriptionDelivery, codexSubscriptionTarget} = await import(moduleAt('trelio-subscription-codex.mjs'));
const {buildCodexEnvironment} = await import(moduleAt('trelio-codex-conversation.mjs'));
assert.ok(process.argv[3], 'Use the CLI pinned by the CI job');
const installed = await fs.realpath(path.resolve(process.argv[3]));
const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'isolated-codex-monitor-')));
const home = path.join(root, '.codex'), modelFile = path.join(root, 'models.json');
// Do not inherit the CI environment, Windows account profile or Codex
// marketplace. Keep only the OS command interpreter and system tools.
const env = buildCodexEnvironment({
  HOME:root, USERPROFILE:root, CODEX_HOME:home, APPDATA:path.join(root,'AppData'), LOCALAPPDATA:path.join(root,'Local'),
  TMPDIR:root, TMP:root, TEMP:root, SystemRoot:process.env.SystemRoot, COMSPEC:process.env.ComSpec,
  PATHEXT:process.env.PATHEXT, PATH:process.platform==='win32' ? path.join(process.env.SystemRoot,'System32') : '/usr/bin:/bin',
});
const mark = performance.now(), elapsed = () => Math.round(performance.now()-mark);
const events = [], children = new Map(), prompts = [], responses = [], sampleIds = [], operations = [];
const record = (name, params={}) => {const r = {ms:elapsed(),name,...params};events.push(r);console.log(JSON.stringify(r));};
const server = http.createServer(async (req,res) => {
  try {
    if (req.url !== '/v1/responses' || req.method !== 'POST' || req.headers.authorization) throw Error('Unexpected request');
    const chunks=[]; for await(const chunk of req) chunks.push(chunk);
    const data=JSON.parse(Buffer.concat(chunks));
    const p=data.input.filter(i=>i.role==='user').at(-1);
    const sample=prompts.findIndex(msg=>JSON.stringify(p).includes(msg));
    record('loopback', {sample});
    if (sample < 0) throw Error('Unknown input');
    responses.push(sample);
    const item={id:'msg_'+randomUUID(),type:'message',role:'assistant',status:'completed',
      content:[{type:'output_text',text:'fixture-ack-'+sample, annotations:[]}]};
    const response={id:'resp_'+randomUUID(),status:'completed',output:[item],usage:{input_tokens:1,output_tokens:1,total_tokens:2}};
    res.writeHead(200,{'Content-Type':'text/event-stream'});
    const emit=(type,fields)=>res.write('event: '+type+'\ndata: '+JSON.stringify({type,...fields})+'\n\n');
    emit('response.created',{response:{...response,status:'in_progress',output:[]}});
    emit('response.output_item.added',{output_index:0,item});
    emit('response.output_item.done',{output_index:0,item});
    emit('response.completed',{response}); res.end();
  } catch {record('mock-refused'); res.writeHead(400);res.end();}
});
function observe(exe,args,opts) {
  assert.equal(exe,installed);
  assert.equal(opts.env.HOME,root);assert.equal(opts.env.USERPROFILE,root);assert.equal(opts.env.CODEX_HOME,home);
  const child=spawn(exe,args,opts);
  const finished=new Promise(resolve=>child.once('close',()=>resolve()));
  children.set(child,finished);
  child.once('close',()=>children.delete(child));
  const write=child.stdin.write.bind(child.stdin);
  const trace=new Map();
  child.stdin.write=(line,...rest)=>{
    const {id,method}=JSON.parse(line);
    if(method) {operations.push(method);trace.set(id,method);}
    return write(line,...rest);
  };
  createInterface({input:child.stdout,crlfDelay:Infinity}).on('line',line=>{
    const r=JSON.parse(line);
    if (r.error) record('native-error',{rpc:trace.get(r.id),code:r.error.code});
    if (['turn/started','turn/completed'].includes(r.method)) record(r.method,{status:r.params.turn.status});
    if (r.method==='item/completed' && r.params.item.type==='agentMessage') record('reply',{fixture:/^fixture-ack-\d+$/u.test(r.params.item.text)});
    if (r.result && trace.get(r.id)==='thread/queue/list') record('queue',{count:r.result.data.length});
    if (r.result && trace.get(r.id)==='thread/turns/list') record('history',{items:r.result.data.flatMap(t=>t.items)
      .filter(i=>i.type==='userMessage').map(i=>({hasId:!!i.clientId,matched:sampleIds.indexOf(i.clientId),
        text:prompts.findIndex(p=>i.content?.[0]?.text===p)}))});
  });
  return child;
}
const close = async child=>{
  const done=children.get(child); if(!done)return;
  const timer=setTimeout(()=>child.kill('SIGKILL'),4000);
  child.stdin.end();await done;clearTimeout(timer);
};
async function createThread() {
  const child=observe(installed,['app-server','--listen','stdio://'],{shell:false,env,cwd:root,windowsHide:true,stdio:['pipe','pipe','ignore']});
  try {
    const ended=Promise.withResolvers(), responses=new Map();let id=0;
    // If a Windows pipe closes before the first real turn, reject the seed
    // request instead of waiting indefinitely on an unresolved reader.
    const stopped=Promise.withResolvers();
    const fail=()=>stopped.reject(Error('Isolated seed CLI stopped before completing'));
    child.once('error',fail);child.once('close',fail);child.stdin.once('error',fail);
    const live=operation=>Promise.race([operation,stopped.promise]);
    const write=obj=>child.stdin.write(JSON.stringify(obj)+'\n');
    const request=(method,params)=>live(new Promise((resolve,reject)=>{
      const rid=++id; responses.set(rid,r=>r.error ? reject(Error('RPC '+method+' '+r.error.code)):resolve(r.result));
      write({id:rid,method,params});
    }));
    createInterface({input:child.stdout,crlfDelay:Infinity}).on('line',line=>{
      const r=JSON.parse(line);
      if (r.method==='turn/completed') ended.resolve(r.params.turn.status);
      responses.get(r.id)?.(r);
    });
    await request('initialize',{clientInfo:{name:'trelio_mock_subscription',version:'1'},capabilities:{experimentalApi:true}});
    write({method:'initialized',params:{}});
    const {thread}=await request('thread/start',{cwd:root,ephemeral:false,approvalPolicy:'never',sandbox:'read-only'});
    prompts.push('fixture seed '+randomUUID());
    await request('turn/start',{threadId:thread.id,input:[{type:'text',text:prompts[0]}]});
    assert.equal(await live(ended.promise),'completed');
    return thread.id;
  } finally {await close(child);}
}
const timeout=setTimeout(()=>{record('watchdog');for(const c of children.keys()) c.kill('SIGKILL');},180000);
try {
  for (const dir of [home,env.APPDATA,env.LOCALAPPDATA]) await fs.mkdir(dir);
  record('version',{value:spawnSync(installed,['--version'],{encoding:'utf8',env,cwd:root,windowsHide:true}).stdout?.trim()});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  await fs.writeFile(modelFile,JSON.stringify({models:[{
    slug:'fixture',display_name:'Fixture',default_reasoning_level:'high',supported_reasoning_levels:[{effort:'high',description:'Fixture'}],
    shell_type:'shell_command',visibility:'list',supported_in_api:true,priority:0,support_verbosity:false,
    truncation_policy:{mode:'tokens',limit:10000},model_messages:{instructions_template:'Local test.'},
    experimental_supported_tools:[],supports_search_tool:true,use_responses_lite:true,
  }]}));
  await fs.writeFile(path.join(home,'config.toml'),[
    'model = "fixture"','model_catalog_json = '+JSON.stringify(modelFile),'model_provider = "fixture"',
    'cli_auth_credentials_store = "file"','check_for_update_on_startup = false',
    '[model_providers.fixture]','name = "fixture"','base_url = "http://127.0.0.1:'+server.address().port+'/v1"',
    'wire_api = "responses"','requires_openai_auth = false','supports_websockets = false',
    '[features]','plugins = false','apps = false','mcp_tool_list_changed = false',
    '[analytics]','enabled = false',
  ].join('\n'));
  const target=codexSubscriptionTarget({threadId:await createThread()});
  record('initial-writer-closed');
  const delivery=createCodexSubscriptionDelivery({
    environment:env,spawnProcess:observe,
    // CI exercises the delivery protocol, not Windows Store package discovery.
    resolveExecutable:async()=>installed,
  });
  let fences=0;
  async function add() {
    const id=randomUUID(),text='Проверка входящего '+id;
    sampleIds.push(id);prompts.push(text);
    const queuedId=await delivery.enqueue(target,{id,text},async()=>{fences++;record('beforeAdd');});
    const item={id,text,queuedId};
    const receipt=await delivery.reconcile(target,item);
    assert.deepEqual(receipt,{status:'queued',queuedId});
    record('queue-verified');
    return item;
  }
  // Closing the only writer before delivery is essential: the adapter must
  // wake this same persisted thread without a second seed or manual turn.
  const first=await add();
  assert.deepEqual(responses,[0]);
  const after=await delivery.wake(target,[first]);
  assert.deepEqual(after.consumed,[first.id]);
  const history=await delivery.reconcile(target,first);
  record('first-wake',{history:history.status});
  assert.deepEqual(responses,[0,1]);
  // A partial batch may not start another pending prompt. Once both receipts
  // are supplied, one resume should process exactly two consecutive turns.
  const second=await add(), third=await add();
  assert.deepEqual((await delivery.wake(target,[second])).consumed,[]);
  assert.deepEqual(responses,[0,1]);
  record('foreign-queue-refused');
  const both=await delivery.wake(target,[second,third]);
  assert.deepEqual(both.consumed,[second.id,third.id]);
  assert.deepEqual(responses,[0,1,2,3]);
  assert.equal(operations.filter(op=>op==='thread/queue/add').length,3);
  assert.equal(operations.filter(op=>op==='turn/start').length,1);
  assert.equal(operations.filter(op=>op==='thread/queue/start').length,0);
  assert.equal(events.filter(e=>e.name==='turn/started').length,4);
  assert.equal(operations.filter(op=>op==='thread/resume').length,2);
  assert.equal(events.filter(e=>e.name==='turn/completed'&&e.status==='completed').length,4);
  assert.equal(events.filter(e=>e.name==='reply'&&e.fixture).length,4);
  assert.equal(fences,3);
  assert.equal(history.status,'consumed');
  record('success',{callbacks:3,fences});
} finally {
  clearTimeout(timeout);
  for(const child of children.keys()) await close(child);
  server.closeAllConnections();if(server.listening) await new Promise(resolve=>server.close(resolve));
  await fs.rm(root,{recursive:true,force:true,maxRetries:8,retryDelay:150});
  record('disposed');
}
