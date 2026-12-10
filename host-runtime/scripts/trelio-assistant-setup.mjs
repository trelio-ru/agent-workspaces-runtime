/** Model-visible setup composes the existing protected S256/device client.
 * Only structural receipts leave this boundary; raw verifier/credential stays
 * inside the common OS-backed store and fixed HTTPS transport. */
import { spawn } from 'node:child_process';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { resolveHostRuntimeLoader } from './trelio-host-runtime-recovery.mjs';
import { createAssistantPairingClient, createAssistantDeviceClient } from './trelio-assistant-transport.mjs';
import { validateAssistantActivationAuthorization, validateAssistantCodexUpdate, validateAssistantBackgroundRecoveryRecord, CODEX_DESKTOP_VERSION } from './trelio-assistant-hook.mjs';
import fs from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { ensurePrivateDirectory, assertPrivatePathKind } from './trelio-workspace.mjs';
export { validateAssistantCodexUpdate } from './trelio-assistant-hook.mjs';
export { validateAssistantBackgroundRecoveryRecord } from './trelio-assistant-hook.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
export class AssistantSetupError extends Error {
  constructor(code) { super(code); this.code = code; }
}
const fail = code => { throw new AssistantSetupError(code); };
const id = value => { if (typeof value !== 'string' || !UUID.test(value)) fail('ASSISTANT_SETUP_INVALID_INPUT'); return value.toLowerCase(); };
export const createAssistantSetup = ({ origin, store, http, host, withLock = action => action(),
  backgroundReplacement, now = Date.now }) => {
  if(!host?.readIdentity || !host?.prepareActivation || !host?.commitActivation) fail('ASSISTANT_SETUP_INVALID_INPUT');
  const pairing = createAssistantPairingClient({ origin, store, http, now });
  const key = enrollmentId => ({ origin, kind: 'pairing', id: id(enrollmentId) });
  const identity = record => ({schemaVersion:1,origin,assistantId:id(record.assistantId),deviceId:id(record.deviceId)});
  const same = (left,right) => JSON.stringify(left)===JSON.stringify(right);
  const deviceSlot = assistantId => ({origin,kind:'device',id:assistantId});
  const releasePending = async enrollmentId => {
    // Releasing a pending-only denial grants no device/business authority.
    // Definitive native rejection + exact unchanged protected host + no local
    // pass suffice even when the OLD credential is already broken/revoked.
    // Requiring its heartbeat would permanently trap this repair workflow.
    await host.releaseSetupIntent(enrollmentId);
  };
  const observePairing = async (enrollmentId,action) => {
    try{
      const result=await action();
      if(result.state==='denied')await releasePending(enrollmentId);
      return result;
    }catch(error){
      // Only a definitive native rejection releases a pending-only denial.
      // 409, network failure, local expiry or missing/mismatched old credential
      // cannot establish that the owner did not already approve replacement.
      if(error.code==='ASSISTANT_PAIRING_EXPIRED'&&error.status===410)await releasePending(enrollmentId);
      throw error;
    }
  };
  const guardLocalPass = async enrollmentId => {
    const current=await host.readIdentity();
    if(current!==null){
      if(await host.readActivePass()!==null)fail('ASSISTANT_PASS_REVIEW_REQUIRED');
      await host.prepareSetupIntent(enrollmentId);
    }
  };
  const validSecret = value => value && UUID.test(value.assistantId??'') && UUID.test(value.deviceId??'')
    && /^tda_[A-Za-z0-9_-]{43}$/u.test(value.credential??'') && Number.isSafeInteger(value.expiresAt) && value.expiresAt>0;
  const candidateClient = record => {
    if(!validSecret(record))fail('ASSISTANT_SETUP_RECOVERY_REQUIRED');
    const secret=Object.fromEntries(['assistantId','deviceId','credential','expiresAt'].map(name=>[name,record[name]]));
    // A candidate heartbeat uses its own protected staged value. It never
    // publishes that value into the currently active assistant credential slot.
    const candidateStore={get:async input=>same(input,deviceSlot(record.assistantId))?secret:store.get(input)};
    return createAssistantDeviceClient({...identity(record),store:candidateStore,http});
  };
  const paired = async record => {
    if(record.origin!==origin)fail('ASSISTANT_SETUP_RECOVERY_REQUIRED');
    const next=identity(record),old=await host.readIdentity();
    if(old!==null&&!same(old,next))return {state:'replacement_required',code:'ASSISTANT_HOST_REBIND_REQUIRED',businessReady:false};
    await createAssistantDeviceClient({...next,store,http}).heartbeat();
    if(old===null)await host.saveIdentity(next);
    return {state:'paired',assistantId:next.assistantId,deviceId:next.deviceId,businessReady:false,
      requiredCapabilities:['task_pass_admission','background_service']};
  };
  const waiting = (reason,manual=false,previous=null) => ({state:'replacement_waiting_background',reason,businessReady:false,
    requiredAction:reason==='unresolved_pass'?'reconcile_original_pass':manual?'stop_exact_idle_supervisor_then_finish':'finish_assistant_setup',
    ...(manual&&previous?{backgroundTaskName:'Trelio-DigitalAssistant-'+previous.assistantId,
      instruction:'The old supervisor has been fenced from starting new work and no protected pass is active. If it cannot exit itself, stop only Windows Task Scheduler task Trelio-DigitalAssistant-'+previous.assistantId+'; do not delete identity, credentials, journals or accounts. Then finish the SAME enrollment again.'}:{})});
  const activate = async (enrollmentId,record,mutate) => {
    if(record.origin!==origin||!['candidate','activating'].includes(record.phase)||!validSecret(record))fail('ASSISTANT_SETUP_RECOVERY_REQUIRED');
    const next=identity(record),authorization=validateAssistantActivationAuthorization(record.activation);
    const previous=record.hostIdentity===null?null:{schemaVersion:1,origin,
      assistantId:id(record.hostIdentity?.assistantUserId),deviceId:id(record.hostIdentity?.deviceId)};
    const live=await candidateClient(record).heartbeat();
    // Old generic pairing approval never becomes replacement authority. The
    // live native candidate must still expose this exact NEW owner receipt.
    if(authorization.mode==='replace'&&!same(live.activation,authorization))fail('ASSISTANT_HOST_REBIND_REQUIRED');
    if(!mutate)return {state:'activation_pending',businessReady:false,requiredAction:'finish_assistant_setup'};
    const activation=await host.prepareActivation({enrollmentId,previous,next,authorization});
    if(activation.stage==='quiescing'){
      try{await host.assertActivationQuiescent(activation);}
      catch(error){if(error.code==='ASSISTANT_PASS_REVIEW_REQUIRED')return waiting('unresolved_pass');throw error;}
      const identityAlreadyWritten=same(await host.readIdentity(),next);
      if(identityAlreadyWritten&&record.backgroundSettled!==true)fail('ASSISTANT_SETUP_ACTIVATION_RECOVERY_REQUIRED');
      if(previous!==null&&!identityAlreadyWritten){
        if(!backgroundReplacement)fail('ASSISTANT_BACKGROUND_UNAVAILABLE');
        const observed=await backgroundReplacement.inspect(previous);
        if(observed.state==='running'||observed.state==='queued')return waiting('supervisor_not_idle',true,previous);
        if(observed.state!=='not_installed'){
          if(!record.backgroundSnapshot){
            record={...record,backgroundSnapshot:observed.snapshot};await store.put(key(enrollmentId),record);
          }
          if(!same(record.backgroundSnapshot,observed.snapshot))fail('ASSISTANT_BACKGROUND_CONFLICT');
          if(record.backgroundRemoval==='attempted')return waiting('removal_outcome_unknown');
          record={...record,backgroundRemoval:'attempted'};await store.put(key(enrollmentId),record);
          try{await backgroundReplacement.remove(previous,record.backgroundSnapshot);}
          catch(error){
            if(error.code!=='ASSISTANT_BACKGROUND_BUSY')throw error;
            // The native helper proves this exact refusal precedes DeleteTask
            // (for example logon raced the idle snapshot). Release only this
            // known-no-delete attempt; a later explicit finish must still
            // reread the SAME snapshot. Unknown/access failures stay fenced.
            const {backgroundRemoval,...unattempted}=record;record=unattempted;
            await store.put(key(enrollmentId),record);return waiting('supervisor_not_idle',true,previous);
          }
          if((await backgroundReplacement.inspect(previous)).state!=='not_installed')fail('ASSISTANT_BACKGROUND_READBACK_FAILED');
        }
      }
      if(record.backgroundSettled!==true){record={...record,backgroundSettled:true};await store.put(key(enrollmentId),record);}
      await host.assertActivationQuiescent(activation);
      if(authorization.mode==='replace'&&!same((await candidateClient(record).heartbeat()).activation,authorization))
        fail('ASSISTANT_HOST_REBIND_REQUIRED');
      const active=await store.get(deviceSlot(next.assistantId));
      const secret=Object.fromEntries(['assistantId','deviceId','credential','expiresAt'].map(name=>[name,record[name]]));
      if(!same(active,secret)){
        if(record.activeCredentialWrite==='attempted')fail('ASSISTANT_SETUP_ACTIVATION_RECOVERY_REQUIRED');
        if(active!==null&&(!validSecret(active)||previous===null||active.assistantId!==previous.assistantId||active.deviceId!==previous.deviceId))
          fail('ASSISTANT_HOST_REBIND_REQUIRED');
        // Keep the old protected slot in the SAME enrollment journal until
        // activation read-back. A failed/unknown writer never triggers exchange
        // replay or a second credential write; the next call reads it back.
        record={...record,phase:'activating',activeCredentialWrite:'attempted',previousCredential:active};
        await store.put(key(enrollmentId),record);
        await store.put(deviceSlot(next.assistantId),secret);
      }
      await host.commitActivation(activation);
    }
    const complete={phase:'complete',origin,assistantId:next.assistantId,deviceId:next.deviceId};
    await store.put(key(enrollmentId),complete);
    return paired(complete);
  };
  const statusUnlocked=async(enrollmentId,mutate=false)=>{
    const record=await store.get(key(enrollmentId));
    if(!record)return {state:'not_started'};
    if(record.phase==='complete')return paired(record);
    if(['candidate','activating'].includes(record.phase))return activate(enrollmentId,record,mutate);
    if(record.phase==='exchanging')return {state:'recovery_required'};
    if(['prepared','pending'].includes(record.phase)&&record.recovery&&UUID.test(record.pairingId??'')){
      // A persisted explicit replacement survives the short code/enrollment
      // TTL. Read the candidate's durable native receipt BEFORE refreshing the
      // expirable pairing; this path never invokes a one-use exchange.
      const recovered=await pairing.exchange(enrollmentId);
      if(recovered.state==='candidate')return activate(enrollmentId,await store.get(key(enrollmentId)),mutate);
    }
    if(record.phase==='prepared'){
      const result=await observePairing(enrollmentId,()=>pairing.refresh(enrollmentId));
      return {state:result.state==='denied'?'denied':'waiting_owner',verificationCode:result.verificationCode,expiresAt:result.expiresAt};
    }
    if(record.phase!=='pending'||!Number.isSafeInteger(record.expiresAt)||!/^[A-F0-9]{8}$/u.test(record.verificationCode??''))
      fail('ASSISTANT_SETUP_RECOVERY_REQUIRED');
    const result=await observePairing(enrollmentId,()=>pairing.refresh(enrollmentId));
    return {state:result.state==='denied'?'denied':'waiting_owner',verificationCode:result.verificationCode,expiresAt:result.expiresAt};
  };
  return {
    status:enrollmentId=>withLock(()=>statusUnlocked(id(enrollmentId))),
    begin:(enrollmentId,deviceName)=>withLock(async()=>{
      enrollmentId=id(enrollmentId);
      const record=await store.get(key(enrollmentId));
      if(record?.phase==='complete'||['candidate','activating'].includes(record?.phase))return statusUnlocked(enrollmentId);
      await guardLocalPass(enrollmentId);
      const current=await host.readIdentity();
      const hostIdentity=current===null?null:{assistantUserId:current.assistantId,deviceId:current.deviceId};
      // The only legacy candidate we can locate without scanning private slots
      // is a different device already saved at this host assistant's exact key.
      // Its bearer remains inside the protected transport and authorizes no
      // replacement until a NEW explicit owner decision is persisted natively.
      const saved=current===null?null:await store.get(deviceSlot(current.assistantId));
      const recoveryCandidate=validSecret(saved)&&saved.assistantId===current?.assistantId&&saved.deviceId!==current?.deviceId?saved:null;
      const result=await observePairing(enrollmentId,()=>pairing.begin(enrollmentId,deviceName,{hostIdentity,recoveryCandidate}));
      return {state:result.state==='denied'?'denied':'waiting_owner',verificationCode:result.verificationCode,expiresAt:result.expiresAt};
    }),
    finish:enrollmentId=>withLock(async()=>{
      enrollmentId=id(enrollmentId);const record=await store.get(key(enrollmentId));
      if(record?.phase==='complete'||['candidate','activating'].includes(record?.phase))return statusUnlocked(enrollmentId,true);
      if(!record||!['prepared','pending'].includes(record.phase))fail('ASSISTANT_PAIRING_RECOVERY_REQUIRED');
      await guardLocalPass(enrollmentId);
      if(!record.recovery){
        const observed=await observePairing(enrollmentId,()=>pairing.refresh(enrollmentId));
        if(observed.state==='denied')return {state:'denied'};
      }
      const result=await pairing.exchange(enrollmentId);
      if(result.state==='pending')return {state:'waiting_owner'};
      return statusUnlocked(enrollmentId,true);
    }),
  };
};

/** Per-user Windows Task Scheduler registration for the signed supervisor.
 * This is not a Windows service, automatic logon, Codex restart or readiness
 * assertion. The existing interactive user owns DPAPI, provider sessions and
 * Codex authentication; a different principal must never inherit them.
 */

const operations = new Set(['install', 'status', 'start', 'remove', 'retarget']);

/** Host-only recovery of an already registered supervisor, never onboarding or
 * a business retry. The production composition owns native identity/idle gates. */
export const validateAssistantBackgroundRecoveryObservation = value => {
  if(!value||Object.getPrototypeOf(value)!==Object.prototype
    ||Object.keys(value).sort().join(',')!=='definitionSha256,lastResult,lastRunAt,schemaVersion,state'
    ||value.schemaVersion!==1||!['not_installed','registered','running','queued'].includes(value.state)
    ||(value.state==='not_installed'?[value.definitionSha256,value.lastRunAt,value.lastResult].some(v=>v!==null)
      :!/^[a-f0-9]{64}$/u.test(value.definitionSha256??'')
        ||value.lastRunAt!==null&&(!Number.isSafeInteger(value.lastRunAt)||value.lastRunAt<0)
        ||value.lastResult!==null&&(!Number.isSafeInteger(value.lastResult)||value.lastResult<0||value.lastResult>0xffffffff)))
    fail('ASSISTANT_BACKGROUND_READBACK_FAILED');
  return value;
};

export const maintainAssistantBackgroundRecovery = async ({identity,fingerprint,guard,inspect,readState,writeState,start,now=Date.now}={}) => {
  if(!identity||!UUID.test(identity.assistantId??'')||!UUID.test(identity.deviceId??'')
    ||!/^[a-f0-9]{64}$/u.test(fingerprint??'')||![guard,inspect,readState,writeState,start,now].every(v=>typeof v==='function'))
    fail('ASSISTANT_BACKGROUND_UNAVAILABLE');
  await guard();
  const observed=validateAssistantBackgroundRecoveryObservation(await inspect());
  // A removed/disabled/foreign task is never recreated here. Normal exit and
  // Windows' explicit user-stop result are not failures. Only Node's positive
  // exit 1 admits this recovery; scheduler errors and unknown outcomes do not.
  if(observed.state!=='registered')return {state:observed.state};
  if(observed.lastResult!==1||!observed.lastRunAt)return {state:'not_failed'};
  const currentTime=now();
  if(!Number.isSafeInteger(currentTime)||currentTime<=0||observed.lastRunAt>currentTime)
    fail('ASSISTANT_BACKGROUND_READBACK_FAILED');
  let previous=await readState();
  if(previous!==null){
    previous=validateAssistantBackgroundRecoveryRecord(previous);
    if(previous.assistantId!==identity.assistantId||previous.deviceId!==identity.deviceId)
      fail('ASSISTANT_HOST_REBIND_REQUIRED');
    // The same failed generation cannot earn a second Run(), even after a
    // restart, clock advance or signed update. A lost acknowledgement stays
    // read-back-only: an unrelated later start cannot discharge that intent.
    if(['attempted','uncertain'].includes(previous.state))return {state:'review_required'};
    if(observed.lastRunAt<=previous.lastRunAt)return {state:'pending'};
    const delay=[60_000,300_000,900_000][previous.failures-1];
    if(currentTime<previous.attemptedAt+delay)return {state:'backoff'};
    // Three distinct positive crashes escalate instead of looping forever.
    // A genuinely newer verified implementation may address that cause, but
    // cannot erase the unresolved same-generation fence above.
    if(previous.fingerprint===fingerprint&&previous.failures>=3)return {state:'review_required'};
  }
  const pending=validateAssistantBackgroundRecoveryRecord({schemaVersion:1,assistantId:identity.assistantId,deviceId:identity.deviceId,
    fingerprint,definitionSha256:observed.definitionSha256,lastRunAt:observed.lastRunAt,attemptedAt:currentTime,
    attemptId:randomUUID(),failures:previous?.fingerprint===fingerprint?previous.failures+1:1,state:'attempted',instanceId:null});
  await guard();await writeState(previous,pending);
  // The SAME production coordinator lease/setup lock must still be held.
  // Rebinding, a newly active pass or a changed definition denies before the
  // native helper's final CAS/IgnoreNew boundary. Never undo this intent.
  await guard();
  let result;
  try{result=await start(observed);}catch{
    await guard();await writeState(pending,{...pending,state:'uncertain'});
    return {state:'review_required'};
  }
  await guard();
  if(result?.schemaVersion===1&&result.state==='requested'&&UUID.test(result.instanceId??'')
    &&Object.keys(result).sort().join(',')==='instanceId,schemaVersion,state'){
    await writeState(pending,{...pending,state:'started',instanceId:result.instanceId});
    return {state:'start_requested'};
  }
  if(result?.schemaVersion===1&&result.state==='changed'&&Object.keys(result).sort().join(',')==='schemaVersion,state'){
    await writeState(pending,{...pending,state:'not_started'});return {state:'changed'};
  }
  // Malformed/partial output cannot be interpreted as an absent OS effect.
  await writeState(pending,{...pending,state:'uncertain'});return {state:'review_required'};
};
const codes = new Set(['ASSISTANT_BACKGROUND_UNAVAILABLE', 'ASSISTANT_BACKGROUND_CONFLICT',
  'ASSISTANT_BACKGROUND_BUSY', 'ASSISTANT_BACKGROUND_NOT_INSTALLED', 'ASSISTANT_BACKGROUND_READBACK_FAILED', 'ASSISTANT_BACKGROUND_ACCESS_DENIED']);
const windowsPath = value => typeof value === 'string' && value.length <= 4096
  && /^[a-z]:\\/iu.test(value) && !/[\x00-\x1f\x7f"]/u.test(value);
// Task Scheduler passes an Exec action to CreateProcess, not to cmd.exe. Quote
// with the Windows argv rules, including trailing slashes; never build a shell
// command or interpolate a selected path into PowerShell source.
export const quoteAssistantWindowsArgument = value => '"' + value.replace(/(\\*)"/gu, '$1$1\\"')
  .replace(/(\\+)$/u, '$1$1') + '"';

const assistantWindowsBackgroundPlan=(operation,identity,executable,loader)=>({schemaVersion:1,operation,
  assistantId:identity.assistantId.toLowerCase(),deviceId:identity.deviceId.toLowerCase(),command:executable,
  arguments:`${quoteAssistantWindowsArgument(loader)} bridge assistant background`,workingDirectory:path.win32.dirname(executable)});

/** Constant source only. All variable values travel as bounded UTF-8 JSON on
 * stdin. Task Scheduler/WindowsIdentity here inspect PUBLIC OS registration,
 * never ACL, DPAPI, a credential or the private worker protocol. PowerShell is
 * process-scoped, noninteractive and profile-free; no policy is saved.
 *
 * COM gives exact task definitions and HRESULTs independently of OS display
 * language. A different definition at our deterministic name is a conflict,
 * not permission to overwrite another task using Register -Force.
 */
export const ASSISTANT_WINDOWS_BACKGROUND_SCRIPT = String.raw`
[Console]::Error.WriteLine('TRELIO_TASK_STAGE script')
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$PSModuleAutoLoadingPreference = 'None'
[Console]::Error.WriteLine('TRELIO_TASK_STAGE encoding')
[Console]::InputEncoding = [System.Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
try {
  # Closed diagnostic stages only. The ordinary parent discards stderr; the
  # hosted native fixture may observe these enums to distinguish cold process
  # startup, encoding/module loading, input EOF and Task Scheduler COM timeouts
  # without OS/user data. Command discovery for the first unqualified New-Object
  # took 22-35 seconds on hosted ARM64, while this script entered in <0.3s.
  # Import only the OS utility module by its fixed PSHOME manifest. Do not scan
  # installed/user modules, extend the native deadline or change machine policy.
  [Console]::Error.WriteLine('TRELIO_TASK_STAGE module')
  Microsoft.PowerShell.Core\Import-Module -Name ([System.IO.Path]::Combine($PSHOME, 'Modules\Microsoft.PowerShell.Utility\Microsoft.PowerShell.Utility.psd1')) -ErrorAction Stop
  [Console]::Error.WriteLine('TRELIO_TASK_STAGE input')
  $p = [Console]::In.ReadToEnd() | ConvertFrom-Json
  [Console]::Error.WriteLine('TRELIO_TASK_STAGE identity')
  $sid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
  if ($sid -notmatch '^S-1-(5-21|12-1)-[0-9-]+$') { throw 'ASSISTANT_BACKGROUND_UNAVAILABLE' }
  [Console]::Error.WriteLine('TRELIO_TASK_STAGE scheduler')
  $service = New-Object -ComObject 'Schedule.Service'
  $service.Connect()
  [Console]::Error.WriteLine('TRELIO_TASK_STAGE folder')
  $folder = $service.GetFolder('\')
  $name = 'Trelio-DigitalAssistant-' + $p.assistantId
  $marker = 'Trelio digital assistant background v1 ' + $p.assistantId + '/' + $p.deviceId
  $existing = $null
  function Test-NotFound($failure) {
    $cause = $failure.Exception
    while ($cause.InnerException) { $cause = $cause.InnerException }
    return $cause.HResult -eq -2147024894
  }
  [Console]::Error.WriteLine('TRELIO_TASK_STAGE lookup')
  try { $existing = $folder.GetTask($name) } catch {
    if (!(Test-NotFound $_)) { throw }
  }
  function Resolve-PrincipalSid([string]$value) {
    # Task Scheduler normalizes a submitted SID to an account name on read.
    # Resolve it with the native account API and compare the immutable SID;
    # never accept a display-name/string match or a different domain account.
    try {
      if ($value -match '^S-1-[0-9-]+$') { return ([System.Security.Principal.SecurityIdentifier]::new($value)).Value }
      return ([System.Security.Principal.NTAccount]::new($value)).Translate([System.Security.Principal.SecurityIdentifier]).Value
    } catch { return '' }
  }
  function Test-Definition($task) {
    $d = $task.Definition
    $handoff = $true
    if ($d.Triggers.Count -eq 2) {
      $t = $d.Triggers.Item(2)
      try {
        $startTime = [DateTime]::ParseExact([string]$t.StartBoundary, 's', [Globalization.CultureInfo]::InvariantCulture)
        $endTime = [DateTime]::ParseExact([string]$t.EndBoundary, 's', [Globalization.CultureInfo]::InvariantCulture)
        $handoff = $t.Type -eq 1 -and $t.Id -ceq 'TrelioPluginUpdate' -and [bool]$t.Enabled -and
          ($endTime - $startTime).TotalMinutes -eq 5 -and [string]$t.Repetition.Interval -ceq ''
      } catch { $handoff = $false }
    }
    $checks = @{
      marker = $d.RegistrationInfo.Description -ceq $marker
      principal = (Resolve-PrincipalSid $d.Principal.UserId) -ceq $sid
      logon = $d.Principal.LogonType -eq 3 -and $d.Principal.RunLevel -eq 0
      action_count = $d.Actions.Count -eq 1
      action_type = $d.Actions.Item(1).Type -eq 0
      action_path = $d.Actions.Item(1).Path -ceq $p.command
      action_arguments = $d.Actions.Item(1).Arguments -ceq $p.arguments
      action_cwd = $d.Actions.Item(1).WorkingDirectory -ceq $p.workingDirectory
      trigger_count = $d.Triggers.Count -in @(1,2)
      handoff_trigger = $handoff
      trigger_type = $d.Triggers.Item(1).Type -eq 9
      trigger_user = (Resolve-PrincipalSid $d.Triggers.Item(1).UserId) -ceq $sid
      trigger_enabled = [bool]$d.Triggers.Item(1).Enabled
      trigger_delay = $d.Triggers.Item(1).Delay -ceq 'PT15S'
      enabled = [bool]$d.Settings.Enabled
      instances = $d.Settings.MultipleInstances -eq 2
      duration = $d.Settings.ExecutionTimeLimit -ceq 'PT0S'
      demand = [bool]$d.Settings.AllowDemandStart
      available = [bool]$d.Settings.StartWhenAvailable
      battery_start = !$d.Settings.DisallowStartIfOnBatteries
      battery_stop = !$d.Settings.StopIfGoingOnBatteries
      restarts = $d.Settings.RestartCount -eq 3
      restart_interval = $d.Settings.RestartInterval -ceq 'PT1M'
    }
    $failed = @($checks.Keys | Where-Object { !$checks[$_] })
    # Diagnostic field names only, never an OS value/path/SID/definition. The
    # production parent ignores stderr; the hosted fixture reads this allowlist.
    foreach ($key in $failed) { [Console]::Error.WriteLine('TRELIO_TASK_CHECK ' + $key) }
    return $failed.Count -eq 0
  }
  function Get-DefinitionHash($task) {
    $hasher = [System.Security.Cryptography.SHA256]::Create()
    try { return ([System.BitConverter]::ToString($hasher.ComputeHash([System.Text.Encoding]::UTF8.GetBytes($task.Xml)))).Replace('-', '').ToLowerInvariant() }
    finally { $hasher.Dispose() }
  }
  # Replacement is an internal, owner-approved pairing path, never a normal
  # installer option. An older plugin path may no longer exist; inspect its
  # PUBLIC definition without resolving, reading or executing that path. The
  # exact old identity marker, current SID and ordinary least-privilege policy
  # still have to match. The full XML digest fences every otherwise unprojected
  # field across the later idle deletion.
  $replacement = $p.operation -eq 'replacement_inspect' -or $p.operation -eq 'replacement_remove'
  if ($replacement) {
    function Test-DefinitionForReplacement($task) {
      if ($task.Definition.Actions.Count -ne 1) { return $false }
      $action = $task.Definition.Actions.Item(1)
      $savedCommand = $p.command
      $savedArguments = $p.arguments
      $savedCwd = $p.workingDirectory
      if ($action.Path -notmatch '^[a-zA-Z]:\\(?:[^\r\n\x00"]+\\)?node\.exe$' -or
          $action.Arguments -cnotmatch '^"[a-zA-Z]:\\(?:[^\r\n\x00"]+\\)?trelio-host-runtime-loader\.mjs" bridge assistant background$' -or
          $action.WorkingDirectory -cne [System.IO.Path]::GetDirectoryName($action.Path)) { return $false }
      $p.command = $action.Path
      $p.arguments = $action.Arguments
      $p.workingDirectory = $action.WorkingDirectory
      try { return (Test-Definition $task) }
      finally {
        $p.command = $savedCommand
        $p.arguments = $savedArguments
        $p.workingDirectory = $savedCwd
      }
    }
    if ($existing -and !(Test-DefinitionForReplacement $existing)) { throw 'ASSISTANT_BACKGROUND_CONFLICT' }
    if ($p.operation -eq 'replacement_remove') {
      # A lost delete response can be reconciled as absent. An existing task
      # must match the protected original snapshot, not just a familiar name.
      if ($existing) {
        if (!$p.snapshot -or $p.snapshot.principalSid -cne $sid -or $p.snapshot.definitionSha256 -cne (Get-DefinitionHash $existing)) { throw 'ASSISTANT_BACKGROUND_CONFLICT' }
        if ($existing.State -eq 4 -or $existing.State -eq 2) { throw 'ASSISTANT_BACKGROUND_BUSY' }
        # Reopen immediately before the single mutation: a changed definition
        # or queued/logon instance must never be removed using an old snapshot.
        $existing = $folder.GetTask($name)
        if (!(Test-DefinitionForReplacement $existing)) { throw 'ASSISTANT_BACKGROUND_CONFLICT' }
        if ($p.snapshot.definitionSha256 -cne (Get-DefinitionHash $existing)) { throw 'ASSISTANT_BACKGROUND_CONFLICT' }
        if ($existing.State -eq 4 -or $existing.State -eq 2) { throw 'ASSISTANT_BACKGROUND_BUSY' }
        $folder.DeleteTask($name, 0)
        try { $null = $folder.GetTask($name); throw 'ASSISTANT_BACKGROUND_READBACK_FAILED' } catch { if (!(Test-NotFound $_)) { throw } }
        $existing = $null
      }
    }
    $snapshot = $null
    $state = 'not_installed'
    if ($existing) {
      $snapshot = @{schemaVersion=1;assistantId=$p.assistantId;deviceId=$p.deviceId;principalSid=$sid;definitionSha256=(Get-DefinitionHash $existing)}
      $state = 'registered'
      if ($existing.State -eq 4) { $state = 'running' }
      if ($existing.State -eq 2) { $state = 'queued' }
    }
    [Console]::Out.WriteLine((@{schemaVersion=1;state=$state;snapshot=$snapshot} | ConvertTo-Json -Depth 3 -Compress))
    return
  }
  if ($p.operation -eq 'retarget') {
    if (!$existing) { throw 'ASSISTANT_BACKGROUND_NOT_INSTALLED' }
    # Update only our exact prior definition, never create-or-update or stop a
    # process. A lost positive reply rereads the new action without moving its
    # activation time. The original logon trigger is kept for later reboots.
    $alreadyCurrent = Test-Definition $existing
    $needsTimer = [bool]$p.restartRequested -and ($existing.Definition.Triggers.Count -eq 1 -or
      [DateTime]::ParseExact([string]$existing.Definition.Triggers.Item(2).StartBoundary, 's', [Globalization.CultureInfo]::InvariantCulture) -le [DateTime]::Now)
    $clearTimer = ![bool]$p.restartRequested -and $existing.Definition.Triggers.Count -eq 2
    if (!$alreadyCurrent -or $needsTimer -or $clearTimer) {
      $newArguments = $p.arguments
      if (!$alreadyCurrent -and @($p.previousArguments) -cnotcontains $existing.Definition.Actions.Item(1).Arguments) { throw 'ASSISTANT_BACKGROUND_CONFLICT' }
      $p.arguments = $existing.Definition.Actions.Item(1).Arguments
      try { if (!(Test-Definition $existing)) { throw 'ASSISTANT_BACKGROUND_CONFLICT' } }
      finally { $p.arguments = $newArguments }
      $d = $existing.Definition
      $d.Actions.Item(1).Arguments = $p.arguments
      if ($d.Triggers.Count -eq 2) { $d.Triggers.Remove(2) }
      if ([bool]$p.restartRequested) {
        $trigger = $d.Triggers.Create(1)
        $trigger.Id = 'TrelioPluginUpdate'
        $handoffStart = [DateTime]::Now.AddMinutes(1)
        $trigger.StartBoundary = $handoffStart.ToString('s', [Globalization.CultureInfo]::InvariantCulture)
        $trigger.EndBoundary = $handoffStart.AddMinutes(5).ToString('s', [Globalization.CultureInfo]::InvariantCulture)
        $trigger.Enabled = $true
      }
      # TASK_UPDATE only. IgnoreNew protects a slow old process: this trigger
      # cannot interrupt it or start a second instance while it is still live.
      $null = $folder.RegisterTaskDefinition($name, $d, 4, $sid, $null, 3, $null)
      $existing = $folder.GetTask($name)
      if (!(Test-Definition $existing)) { throw 'ASSISTANT_BACKGROUND_READBACK_FAILED' }
    }
  }
  if ($existing -and !(Test-Definition $existing)) { throw 'ASSISTANT_BACKGROUND_CONFLICT' }
  if ($p.operation -eq 'recovery_inspect' -or $p.operation -eq 'recovery_start') {
    function Get-RecoveryObservation($task) {
      if (!$task) { return @{schemaVersion=1;state='not_installed';definitionSha256=$null;lastRunAt=$null;lastResult=$null} }
      $state = 'registered'
      if ($task.State -eq 4) { $state = 'running' }
      if ($task.State -eq 2) { $state = 'queued' }
      $lastRunAt = $null
      if ($task.LastRunTime.Year -ge 2000) { $lastRunAt = ([DateTimeOffset]::new($task.LastRunTime)).ToUnixTimeMilliseconds() }
      return @{schemaVersion=1;state=$state;definitionSha256=(Get-DefinitionHash $task);lastRunAt=$lastRunAt;lastResult=([int64]$task.LastTaskResult -band 4294967295)}
    }
    if ($p.operation -eq 'recovery_inspect') {
      [Console]::Out.WriteLine(((Get-RecoveryObservation $existing) | ConvertTo-Json -Compress))
      return
    }
    # The protected journal persisted an intent BEFORE this one native call.
    # Reopen the exact task and compare the entire definition AND failed run:
    # a concurrent start, disable, replacement or retarget never earns Run().
    if (!$existing) { throw 'ASSISTANT_BACKGROUND_NOT_INSTALLED' }
    $existing = $folder.GetTask($name)
    if (!(Test-Definition $existing)) { throw 'ASSISTANT_BACKGROUND_CONFLICT' }
    $fresh = Get-RecoveryObservation $existing
    $expected = $p.expected
    if (!$expected -or $fresh.state -cne 'registered' -or $fresh.lastResult -ne 1 -or !$fresh.lastRunAt -or
        $fresh.definitionSha256 -cne $expected.definitionSha256 -or $fresh.lastRunAt -ne $expected.lastRunAt -or
        $expected.state -cne 'registered' -or $expected.lastResult -ne 1) {
      [Console]::Out.WriteLine((@{schemaVersion=1;state='changed'} | ConvertTo-Json -Compress))
      return
    }
    # IgnoreNew remains the OS race guard. Do not install, update, terminate,
    # change triggers/ACLs or infer a business result from an accepted launch.
    $started = $existing.Run($null)
    $instance = ([string]$started.InstanceGuid).Trim('{}').ToLowerInvariant()
    if ($instance -cnotmatch '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$') { throw 'ASSISTANT_BACKGROUND_READBACK_FAILED' }
    [Console]::Out.WriteLine((@{schemaVersion=1;state='requested';instanceId=$instance} | ConvertTo-Json -Compress))
    return
  }
  if ($p.operation -eq 'install' -and !$existing) {
    $d = $service.NewTask(0)
    $d.RegistrationInfo.Description = $marker
    $d.Principal.UserId = $sid
    $d.Principal.LogonType = 3
    $d.Principal.RunLevel = 0
    $d.Settings.Enabled = $true
    $d.Settings.MultipleInstances = 2
    $d.Settings.ExecutionTimeLimit = 'PT0S'
    $d.Settings.AllowDemandStart = $true
    $d.Settings.StartWhenAvailable = $true
    $d.Settings.DisallowStartIfOnBatteries = $false
    $d.Settings.StopIfGoingOnBatteries = $false
    $d.Settings.RestartCount = 3
    $d.Settings.RestartInterval = 'PT1M'
    $trigger = $d.Triggers.Create(9)
    $trigger.UserId = $sid
    $trigger.Delay = 'PT15S'
    $action = $d.Actions.Create(0)
    $action.Path = $p.command
    $action.Arguments = $p.arguments
    $action.WorkingDirectory = $p.workingDirectory
    # TASK_CREATE only: a concurrent creator is never replaced.
    # An elevated installer can otherwise make Administrators the owner and
    # grant this principal read-only access. Its least-privilege supervisor
    # would then be unable to retarget its OWN registration. Give only the
    # current task principal control, retaining native SYSTEM/admin access;
    # this does not elevate the task or grant access to any other task/user.
    $taskSddl = 'D:(A;;GA;;;SY)(A;;GA;;;BA)(A;;GA;;;' + $sid + ')'
    $null = $folder.RegisterTaskDefinition($name, $d, 2, $sid, $null, 3, $taskSddl)
    $existing = $folder.GetTask($name)
    if (!(Test-Definition $existing)) { throw 'ASSISTANT_BACKGROUND_READBACK_FAILED' }
  }
  if ($p.operation -eq 'start') {
    if (!$existing) { throw 'ASSISTANT_BACKGROUND_NOT_INSTALLED' }
    # IgnoreNew is also enforced by Windows if another caller won this race.
    if ($existing.State -ne 4 -and $existing.State -ne 2) { $null = $existing.Run($null) }
    $existing = $folder.GetTask($name)
    if (!(Test-Definition $existing)) { throw 'ASSISTANT_BACKGROUND_READBACK_FAILED' }
  }
  if ($p.operation -eq 'remove' -and $existing) {
    # Never terminate a model turn or lose its uncertain-outcome evidence.
    if ($existing.State -eq 4 -or $existing.State -eq 2) { throw 'ASSISTANT_BACKGROUND_BUSY' }
    $folder.DeleteTask($name, 0)
    try { $null = $folder.GetTask($name); throw 'ASSISTANT_BACKGROUND_READBACK_FAILED' } catch {
      if (!(Test-NotFound $_)) { throw }
    }
    $existing = $null
  }
  if ($p.operation -eq 'install' -and $p.requireOwnTaskWrite) {
    # Explicit maintenance opt-in must not succeed merely because this process
    # has an elevated token. Its later InteractiveToken parent needs its OWN
    # write ACE. Custom deny policies stay fail-closed, never rewritten here.
    if (!$existing) { throw 'ASSISTANT_BACKGROUND_NOT_INSTALLED' }
    $sd = [Security.AccessControl.RawSecurityDescriptor]::new($existing.GetSecurityDescriptor(7))
    $write = @($sd.DiscretionaryAcl | Where-Object { $_.SecurityIdentifier.Value -ceq $sid -and $_.AceQualifier -eq 'AccessAllowed' -and (($_.AccessMask -band 2) -eq 2 -or ($_.AccessMask -band 268435456) -eq 268435456) }).Count -gt 0
    $denied = @($sd.DiscretionaryAcl | Where-Object { $_.AceQualifier -eq 'AccessDenied' }).Count -gt 0
    if (!$write -or $denied) { throw 'ASSISTANT_BACKGROUND_ACCESS_DENIED' }
  }
  $state = 'not_installed'
  if ($existing) { $state = 'registered'; if ($existing.State -eq 4) { $state = 'running' }; if ($existing.State -eq 2) { $state = 'queued' } }
  $result = @{schemaVersion=1; state=$state; installed=[bool]$existing; interactiveUserRequired=$true; startsAtUserLogon=[bool]$existing; businessReady=$false}
  [Console]::Error.WriteLine('TRELIO_TASK_STAGE result')
  [Console]::Out.WriteLine(($result | ConvertTo-Json -Compress))
} catch {
  $cause = $_.Exception
  while ($cause.InnerException) { $cause = $cause.InnerException }
  $code = [string]$_.Exception.Message
  if ($cause.HResult -eq -2147024891) { $code = 'ASSISTANT_BACKGROUND_ACCESS_DENIED' }
  if ($cause.HResult -eq -2147024713) { $code = 'ASSISTANT_BACKGROUND_CONFLICT' }
  if ($code -notin @('ASSISTANT_BACKGROUND_CONFLICT','ASSISTANT_BACKGROUND_BUSY','ASSISTANT_BACKGROUND_NOT_INSTALLED','ASSISTANT_BACKGROUND_READBACK_FAILED','ASSISTANT_BACKGROUND_ACCESS_DENIED')) { $code = 'ASSISTANT_BACKGROUND_UNAVAILABLE' }
  [Console]::Out.WriteLine((@{code=$code} | ConvertTo-Json -Compress))
  exit 1
}
`;

/** No provider/identity/command is supplied by a model. The caller composes
 * this with its completed protected pairing journal and current loaded shell.
 * Runtime-to-runtime injection is internal test composition, not a tool ABI.
 */
export const createAssistantWindowsBackground = ({ readIdentity, verifyContact, readDispatchStatus=null,readMaintenanceStatus=null,setPluginUpdates=null,setCodexUpdates=null,
  prepareDependencies=null,
  platform = process.platform, environment = process.env, executable = process.execPath,
  resolveLoader = resolveHostRuntimeLoader, runNative = runAssistantWindowsBackgroundNative, signal, expectedOrigin='https://trelio.ru', loaderArguments=[], previousLoaders=null,restartRequested=false } = {}) => {
  if (typeof readIdentity !== 'function' || typeof verifyContact !== 'function' || readDispatchStatus!==null&&typeof readDispatchStatus!=='function'
    || !Array.isArray(loaderArguments) || loaderArguments.length>4 || loaderArguments.some(value=>typeof value!=='string'||value.length>4096||/[\x00-\x1f\x7f]/u.test(value))) fail('ASSISTANT_BACKGROUND_UNAVAILABLE');
  return async (operation,options={}) => {
    if(!options||Object.keys(options).some(key=>!['autoUpdatePlugin','autoUpdateCodex'].includes(key))
      ||Object.hasOwn(options,'autoUpdatePlugin')&&(operation!=='install'||typeof options.autoUpdatePlugin!=='boolean'||typeof setPluginUpdates!=='function')
      ||Object.hasOwn(options,'autoUpdateCodex')&&(operation!=='install'||typeof options.autoUpdateCodex!=='boolean'||typeof setCodexUpdates!=='function'))
      fail('ASSISTANT_BACKGROUND_INVALID_INPUT');
    const started = performance.now();
    const remaining = () => {
      const value = 45_000 - (performance.now() - started);
      if (signal?.aborted || value < 10) fail('ASSISTANT_BACKGROUND_UNAVAILABLE');
      return Math.min(40_000, Math.floor(value));
    };
    if (!operations.has(operation)) fail('ASSISTANT_BACKGROUND_INVALID_INPUT');
    if (platform !== 'win32') fail('ASSISTANT_BACKGROUND_PLATFORM_UNSUPPORTED');
    remaining();
    const identity = await readIdentity();
    if (!identity || identity.origin !== expectedOrigin || !UUID.test(identity.assistantId ?? '')
      || !UUID.test(identity.deviceId ?? '')) fail('ASSISTANT_HOST_NOT_CONFIGURED');
    const loader = await resolveLoader({ environment });
    if (!windowsPath(executable) || !windowsPath(loader)) fail('ASSISTANT_BACKGROUND_UNAVAILABLE');
    if(operation==='retarget'&&(!Array.isArray(previousLoaders)||!previousLoaders.length||previousLoaders.length>3
      ||previousLoaders.some(loader=>!windowsPath(loader))||typeof restartRequested!=='boolean'||loaderArguments.length))fail('ASSISTANT_BACKGROUND_INVALID_INPUT');
    const plan=assistantWindowsBackgroundPlan(operation,identity,executable,loader);
    if(loaderArguments.length)plan.arguments=`${[loader,...loaderArguments].map(quoteAssistantWindowsArgument).join(' ')} bridge assistant background`;
    if(operation==='install'&&options.autoUpdatePlugin===true)plan.requireOwnTaskWrite=true;
    if(operation==='retarget'){
      plan.previousArguments=previousLoaders.map(loader=>`${quoteAssistantWindowsArgument(loader)} bridge assistant background`);
      plan.restartRequested=restartRequested;
    }
    if (operation === 'install' || operation === 'start' || operation === 'retarget') await verifyContact();
    // Recheck after the potentially slow network operation. Pairing another
    // device midway cannot install an old identity's scheduled task.
    const current = await readIdentity();
    if (['origin', 'assistantId', 'deviceId'].some(key => current?.[key] !== identity[key])) fail('ASSISTANT_HOST_REBIND_REQUIRED');
    if(operation==='install'&&prepareDependencies){
      await prepareDependencies({signal,identity});remaining();
      const afterDependencies=await readIdentity();
      if(['origin','assistantId','deviceId'].some(key=>afterDependencies?.[key]!==identity[key]))fail('ASSISTANT_HOST_REBIND_REQUIRED');
    }
    const result = await runNative(plan, { environment, timeoutMs: remaining(), signal });
    remaining();
    const projected=projectAssistantBackgroundResult(result);
    if(operation==='install'&&Object.hasOwn(options,'autoUpdatePlugin')){
      await setPluginUpdates(options.autoUpdatePlugin,identity,{ownTaskWriteVerified:options.autoUpdatePlugin===true});remaining();
    }
    if(operation==='install'&&Object.hasOwn(options,'autoUpdateCodex')){
      await setCodexUpdates(options.autoUpdateCodex,identity);remaining();
    }
    if(operation!=='status'||!readDispatchStatus&&!readMaintenanceStatus)return projected;
    // Network diagnostics cannot consume a new 45-second OS-status budget.
    // Keep the original deadline and reserve time for the final identity read.
    const diagnosticSignal=AbortSignal.timeout(Math.max(1,Math.min(10_000,remaining()-1_000)));
    const statusSignal=signal?AbortSignal.any([signal,diagnosticSignal]):diagnosticSignal;
    const dispatch=readDispatchStatus?await readDispatchStatus({signal:statusSignal}):null;
    const pluginMaintenance=readMaintenanceStatus?await readMaintenanceStatus({signal:statusSignal}):null;
    remaining();
    const finalIdentity=await readIdentity();
    if(['origin','assistantId','deviceId'].some(key=>finalIdentity?.[key]!==identity[key]))fail('ASSISTANT_HOST_REBIND_REQUIRED');
    return {...projected,...(dispatch?{dispatch}:{}),...(pluginMaintenance?{pluginMaintenance}:{})};
  };
};

/** A replacement owns only the old scheduled task, not its executable, source
 * files or provider data. This snapshot is kept inside the existing protected
 * pairing journal. It never appears in a model result or chooses a command.
 */
export const validateAssistantBackgroundReplacementSnapshot = (snapshot, previous) => {
  if (snapshot === null) return null;
  const keys = ['schemaVersion', 'assistantId', 'deviceId', 'principalSid', 'definitionSha256'];
  if (!snapshot || Object.getPrototypeOf(snapshot) !== Object.prototype
    || Object.keys(snapshot).sort().join(',') !== keys.sort().join(',') || snapshot.schemaVersion !== 1
    || !UUID.test(previous?.assistantId ?? '') || !UUID.test(previous?.deviceId ?? '')
    || snapshot.assistantId !== previous.assistantId.toLowerCase() || snapshot.deviceId !== previous.deviceId.toLowerCase()
    || !/^S-1-(?:5-21|12-1)-[0-9-]{1,180}$/u.test(snapshot.principalSid ?? '')
    || !/^[a-f0-9]{64}$/u.test(snapshot.definitionSha256 ?? '')) fail('ASSISTANT_BACKGROUND_CONFLICT');
  return Object.freeze(Object.fromEntries(keys.map(key => [key, snapshot[key]])));
};

const projectAssistantBackgroundReplacementResult = (result, previous, removing = false) => {
  if (codes.has(result?.code)) fail(result.code);
  if (!result || Object.getPrototypeOf(result) !== Object.prototype
    || Object.keys(result).sort().join(',') !== 'schemaVersion,snapshot,state' || result.schemaVersion !== 1
    || !UUID.test(previous?.assistantId ?? '') || !UUID.test(previous?.deviceId ?? '')
    || !['not_installed', 'registered', 'running', 'queued'].includes(result.state)
    || (result.state === 'not_installed') !== (result.snapshot === null)
    || removing && result.state !== 'not_installed') fail('ASSISTANT_BACKGROUND_READBACK_FAILED');
  return { schemaVersion: 1, state: result.state, snapshot: validateAssistantBackgroundReplacementSnapshot(result.snapshot, previous) };
};

/** Internal idle-maintenance adapter only. No new CLI/setup tool can select a
 * recovery snapshot or executable. Reuse the exact same native registration
 * validator, public-metadata pipe, non-sliding budget and IgnoreNew policy. */
export const createAssistantWindowsBackgroundRecovery=({readIdentity,verifyContact,guard,
  expectedOrigin='https://trelio.ru',platform=process.platform,environment=process.env,executable=process.execPath,
  resolveLoader=resolveHostRuntimeLoader,runNative=runAssistantWindowsBackgroundNative,signal}={})=>{
  if(![readIdentity,verifyContact,guard].every(v=>typeof v==='function'))fail('ASSISTANT_BACKGROUND_UNAVAILABLE');
  const started=performance.now();
  const remaining=()=>{
    signal?.throwIfAborted();const left=45_000-(performance.now()-started);
    if(left<10)fail('ASSISTANT_BACKGROUND_UNAVAILABLE');return Math.min(40_000,Math.floor(left));
  };
  const run=async(operation,expected)=>{
    if(platform!=='win32')fail('ASSISTANT_BACKGROUND_PLATFORM_UNSUPPORTED');
    remaining();await guard();const identity=await readIdentity();
    if(!identity||identity.origin!==expectedOrigin||!UUID.test(identity.assistantId??'')||!UUID.test(identity.deviceId??''))
      fail('ASSISTANT_HOST_NOT_CONFIGURED');
    const loader=await resolveLoader({environment});
    if(!windowsPath(executable)||!windowsPath(loader))fail('ASSISTANT_BACKGROUND_UNAVAILABLE');
    const plan=assistantWindowsBackgroundPlan(operation,identity,executable,loader);
    if(operation==='recovery_start'){
      plan.expected=validateAssistantBackgroundRecoveryObservation(expected);
      await verifyContact();
    }
    const current=await readIdentity();
    if(['origin','assistantId','deviceId'].some(key=>current?.[key]!==identity[key]))fail('ASSISTANT_HOST_REBIND_REQUIRED');
    await guard();
    const result=await runNative(plan,{environment,timeoutMs:remaining(),signal,project:value=>{
      // Recovery has its own CLOSED technical receipt, not the ordinary
      // setup/businessReady DTO. Project it at the real native pipe boundary;
      // the default setup projector would discard a successful OS Run() as a
      // malformed reply, leaving an unnecessary permanent uncertain fence.
      if(codes.has(value?.code))fail(value.code);
      if(operation==='recovery_inspect')return validateAssistantBackgroundRecoveryObservation(value);
      if(value&&Object.getPrototypeOf(value)===Object.prototype&&value.schemaVersion===1
        &&(value.state==='changed'&&Object.keys(value).sort().join(',')==='schemaVersion,state'
          ||value.state==='requested'&&Object.keys(value).sort().join(',')==='instanceId,schemaVersion,state'
            &&UUID.test(value.instanceId??'')))return value;
      fail('ASSISTANT_BACKGROUND_READBACK_FAILED');
    }});remaining();
    if(result?.code&&codes.has(result.code))fail(result.code);
    return operation==='recovery_inspect'?validateAssistantBackgroundRecoveryObservation(result):result;
  };
  return {inspect:()=>run('recovery_inspect'),start:expected=>run('recovery_start',expected)};
};

/** Trusted pairing composition only: the owner has separately authorized the
 * exact old/new identities before remove is called. Inspect has no mutation;
 * remove never stops a running/queued task, executes a captured path, imports
 * its sessions, or upgrades the ordinary installer's no-overwrite policy.
 * Each operation retains the original Windows 45s/40s budgets and single OS
 * attempt. A lost delete response is reconciled as absent on the next inspect.
 */
export const createAssistantWindowsBackgroundReplacement = ({ readIdentity,
  platform = process.platform, environment = process.env, runNative = runAssistantWindowsBackgroundNative,
  signal, expectedOrigin = 'https://trelio.ru' } = {}) => {
  if (typeof readIdentity !== 'function') fail('ASSISTANT_BACKGROUND_UNAVAILABLE');
  const invoke = async (previous, operation, original = null) => {
    const started = performance.now();
    const remaining = () => {
      const budget = 45_000 - (performance.now() - started);
      if (signal?.aborted || budget < 10) fail('ASSISTANT_BACKGROUND_UNAVAILABLE');
      return Math.min(40_000, Math.floor(budget));
    };
    if (!previous || previous.origin !== expectedOrigin || !UUID.test(previous.assistantId ?? '') || !UUID.test(previous.deviceId ?? ''))
      fail('ASSISTANT_HOST_NOT_CONFIGURED');
    const selected = { origin: expectedOrigin, assistantId: previous.assistantId.toLowerCase(), deviceId: previous.deviceId.toLowerCase() };
    const assertCurrent = async () => {
      remaining();
      const current = await readIdentity();
      if (['origin', 'assistantId', 'deviceId'].some(key => current?.[key] !== selected[key])) fail('ASSISTANT_HOST_REBIND_REQUIRED');
      remaining();
    };
    await assertCurrent();
    const snapshot = validateAssistantBackgroundReplacementSnapshot(original, selected);
    // Windows is the only supported OS registration. Other platforms have no
    // Trelio Task Scheduler registration to adopt, remove or translate.
    if (platform !== 'win32') {
      if (snapshot !== null) fail('ASSISTANT_BACKGROUND_CONFLICT');
      return { schemaVersion: 1, state: 'not_installed', snapshot: null };
    }
    const result = await runNative({ schemaVersion: 1, operation,
      assistantId: selected.assistantId, deviceId: selected.deviceId,
      command: '', arguments: '', workingDirectory: '', snapshot }, { environment, signal, timeoutMs: remaining() });
    await assertCurrent();
    return projectAssistantBackgroundReplacementResult(result, selected, operation === 'replacement_remove');
  };
  return { inspect: previous => invoke(previous, 'replacement_inspect'),
    remove: (previous, snapshot) => invoke(previous, 'replacement_remove', snapshot) };
};

export const projectAssistantBackgroundResult = value => {
  if (codes.has(value?.code)) fail(value.code);
  const keys = ['schemaVersion', 'state', 'installed', 'interactiveUserRequired', 'startsAtUserLogon', 'businessReady'];
  if (!value || Object.keys(value).sort().join(',') !== keys.sort().join(',') || value.schemaVersion !== 1
    || !['not_installed', 'registered', 'running', 'queued'].includes(value.state)
    || value.installed !== (value.state !== 'not_installed') || value.interactiveUserRequired !== true
    || value.startsAtUserLogon !== value.installed || value.businessReady !== false) fail('ASSISTANT_BACKGROUND_READBACK_FAILED');
  return value;
};

/** Public registration metadata is the only input/output. Output/error pipes
 * are bounded and projected, including spawn failures and native diagnostics.
 * No raw stderr, arbitrary exception, environment or OS task definition leaves
 * this boundary, and an ambiguous registration/start is never retried.
 */
export const runAssistantWindowsBackgroundNative = (plan, { environment = process.env,
  spawnProcess = spawn, timeoutMs = 40_000, signal,
  script = ASSISTANT_WINDOWS_BACKGROUND_SCRIPT, project = null, nativeCommand = null } = {}) => new Promise((resolve, reject) => {
  const root = environment.SystemRoot ?? environment.SYSTEMROOT;
  // A large official Desktop MSIX may need minutes for full signature/hash and
  // package registration. Only this exact signed constant helper receives that
  // bound; Task Scheduler, Desktop close and arbitrary scripts keep their 40s
  // ABI. The outer coordinator/setup cancellation still ends the invocation.
  const maximum=script===ASSISTANT_CODEX_UPDATE_SCRIPT?5*60_000:40_000;
  if (!windowsPath(root) || !Number.isInteger(timeoutMs) || timeoutMs < 10 || timeoutMs > maximum) {
    reject(Object.assign(new Error(), { code: 'ASSISTANT_BACKGROUND_UNAVAILABLE' })); return;
  }
  let child, done = false, output = '', bytes = 0;
  const finish = (error, result) => {
    if (done) return; done = true; clearTimeout(timer); signal?.removeEventListener('abort', abort); child?.kill?.();
    error ? reject(Object.assign(new Error(), { code: error })) : resolve(result);
  };
  const abort = () => finish('ASSISTANT_BACKGROUND_UNAVAILABLE');
  const timer = setTimeout(() => finish('ASSISTANT_BACKGROUND_UNAVAILABLE'), timeoutMs);
  if (signal?.aborted) return abort();
  signal?.addEventListener('abort', abort, { once: true });
  try {
    // CreateProcess limits the entire Windows command line to 32,767 UTF-16
    // characters. Encoding the reviewed scheduler helper as UTF-16/base64 can
    // exceed that limit before PowerShell starts. Compress ONLY this host-owned
    // constant code in memory; keep the original JSON stdin/closed projector,
    // deadlines and single launch unchanged. No temp script or model code is
    // introduced. The conservative wire bound leaves room for executable/flags.
    if(typeof script!=='string'||!script.length||script.length>65_536)throw new Error();
    let encoded=Buffer.from(script,'utf16le').toString('base64');
    if(encoded.length>24_000){
      const code=gzipSync(Buffer.from(script,'utf8')).toString('base64');
      const bootstrap=`$s=[IO.MemoryStream]::new([Convert]::FromBase64String('${code}'));$g=[IO.Compression.GZipStream]::new($s,[IO.Compression.CompressionMode]::Decompress);$r=[IO.StreamReader]::new($g,[Text.Encoding]::UTF8);try{& ([scriptblock]::Create($r.ReadToEnd()))}finally{$r.Dispose();$g.Dispose();$s.Dispose()}`;
      encoded=Buffer.from(bootstrap,'utf16le').toString('base64');
    }
    if(encoded.length>24_000)throw new Error();
    // Appx is a native 64-bit OS module. On a 32-bit Node host, Sysnative avoids
    // WOW64 redirection specifically for Desktop servicing; no PATH search or
    // new interpreter fallback changes the other native operations.
    child = spawnProcess(nativeCommand?.executable??path.win32.join(root,
      script===ASSISTANT_CODEX_UPDATE_SCRIPT&&process.arch==='ia32'?'Sysnative':'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
      nativeCommand?.args??['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
      { shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'],
        env: Object.fromEntries(['SystemRoot', 'SYSTEMROOT', 'WINDIR', 'TEMP', 'TMP', 'USERPROFILE', 'LOCALAPPDATA', 'APPDATA']
          .filter(key => typeof environment[key] === 'string').map(key => [key, environment[key]])) });
    child.once('error', () => finish('ASSISTANT_BACKGROUND_UNAVAILABLE'));
    child.stdin.on('error', () => finish('ASSISTANT_BACKGROUND_UNAVAILABLE'));
    child.stdout.on('data', chunk => {
      bytes += chunk.length; if (bytes > 4096) return finish('ASSISTANT_BACKGROUND_READBACK_FAILED');
      // The native envelope is ASCII only. Split UTF-8 sequences cannot hide
      // a path/message because only known ASCII keys/enum values are accepted.
      output += chunk.toString('utf8');
    });
    child.once('close', code => {
      let value; try { value = JSON.parse(output); } catch { return finish('ASSISTANT_BACKGROUND_READBACK_FAILED'); }
      if (code !== 0 && !codes.has(value?.code)) return finish('ASSISTANT_BACKGROUND_UNAVAILABLE');
      // Both operations use the SAME bounded native pipe. The internal
      // replacement receipt deliberately has no public readiness/install fields;
      // it must reach its own strict projector rather than being mistaken for
      // a malformed ordinary registration response. Never pass raw JSON through.
      try { finish(null, project ? project(value) : ['replacement_inspect', 'replacement_remove'].includes(plan.operation)
        ? projectAssistantBackgroundReplacementResult(value, plan, plan.operation === 'replacement_remove')
        : projectAssistantBackgroundResult(value)); } catch (error) { finish(error.code); }
    });
    child.stdin.end(JSON.stringify(plan));
  } catch { finish('ASSISTANT_BACKGROUND_UNAVAILABLE'); }
});

/** Optional presentation for the supervisor's OWN visible classic console.
 * The fixed signed helper derives its direct parent/window internally. Nothing
 * here accepts a HWND, PID, icon, executable, title or model-visible argument.
 * The paired assistant UUID comes only from the supervisor's verified host;
 * the native helper constructs the fixed Task Scheduler relaunch metadata.
 * A missing/shared/hidden/ConPTY console remains unchanged. This never installs
 * or starts a service, obtains private state, or gates business readiness. */
export const startAssistantWindowsConsoleIcon = async ({identity,platform=process.platform,environment=process.env,
  spawnProcess=spawn,selectWorker,timeoutMs=2000}={}) => {
  const noop=state=>Object.freeze({...state,close:async()=>{}});
  if(platform!=='win32')return noop({state:'skipped',reason:'unsupported_platform'});
  const assistantId=id(identity?.assistantId);
  if(!Number.isSafeInteger(timeoutMs)||timeoutMs<1||timeoutMs>2000)return noop({state:'unavailable'});
  const selected=await (selectWorker??(async()=>{
    const {windowsPrivateWorkerOptions}=await import('./trelio-hook-private-session.mjs');return windowsPrivateWorkerOptions();
  }))();
  return new Promise(resolve=>{
    let child,settled=false,closed=false,buffer='';
    let resolveClosed;const ended=new Promise(done=>{resolveClosed=done;});
    const stop=()=>{if(!closed){child?.stdin?.end();}};
    const close=async()=>{
      stop();let timer;
      await Promise.race([ended,new Promise(done=>{timer=setTimeout(()=>{if(!closed)child?.kill();done();},1000);})]);
      clearTimeout(timer);
    };
    const finish=value=>{
      if(settled)return;settled=true;clearTimeout(timer);
      if(value.state!=='applied')stop();
      resolve(Object.freeze({...value,close}));
    };
    const timer=setTimeout(()=>{child?.kill();finish({state:'unavailable'});},timeoutMs);
    try{
      child=spawnProcess(selected.executable,['--assistant-console-icon'],{shell:false,windowsHide:true,
        stdio:['pipe','pipe','ignore'],env:{SystemRoot:environment.SystemRoot??environment.SYSTEMROOT??'C:\\Windows',PATH:''}});
      child.stdin.on('error',()=>{});
      child.once('error',()=>{closed=true;resolveClosed();finish({state:'unavailable'});});
      child.once('close',()=>{closed=true;resolveClosed();finish({state:'unavailable'});});
      child.stdout.on('data',chunk=>{
        buffer+=chunk.toString('utf8');
        if(Buffer.byteLength(buffer)>512){child.kill();finish({state:'unavailable'});return;}
        if(!buffer.endsWith('\n'))return;
        try{
          const value=JSON.parse(buffer),keys=Object.keys(value).sort().join(',');
          if(value.schemaVersion===1&&value.state==='applied'&&value.verified===true&&value.taskbarVerified===true
            &&typeof value.foregroundUnchanged==='boolean'&&keys==='foregroundUnchanged,schemaVersion,state,taskbarVerified,verified')
            return finish({state:'applied',verified:true,taskbarVerified:true,foregroundUnchanged:value.foregroundUnchanged});
          if(value.schemaVersion===1&&value.state==='skipped'&&keys==='reason,schemaVersion,state'
            &&['no_console','console_already_attached','console_attach_failed','not_visible_classic_console','shared_console','parent_identity_unavailable'].includes(value.reason))
            return finish({state:'skipped',reason:value.reason});
        }catch{}
        child.kill();finish({state:'unavailable'});
      });
      // Keep the pipe open after this one bounded structural line: EOF still
      // controls the native icon/property lifetime. No path or command crosses it.
      child.stdin.write(assistantId+'\n');
    }catch{closed=true;resolveClosed();finish({state:'unavailable'});}
  });
};


/** Fixed public-metadata Desktop control on this dedicated Windows user. No
 * arbitrary process/window selector, executable, script or activation URI is
 * accepted from tools. Native Restart Manager requests a normal application exit:
 * closing an Electron window alone may only hide it to the system tray. No TerminateProcess,
 * taskkill, elevation, autologin, UI input, trust edit or ChatGPT login here.
 * A refused/hung close leaves the process alone. Native AppModel selection is
 * rechecked by the host before each operation, independently of this script. */
export const ASSISTANT_WINDOWS_DESKTOP_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$PSModuleAutoLoadingPreference = 'None'
try {
  Microsoft.PowerShell.Core\Import-Module -Name ([System.IO.Path]::Combine($PSHOME, 'Modules\Microsoft.PowerShell.Utility\Microsoft.PowerShell.Utility.psd1')) -ErrorAction Stop
  $p = ConvertFrom-Json ([Console]::In.ReadToEnd())
  if ($p.operation -notin @('inspect','start')) { throw 'invalid' }
  $manifestPath = [System.IO.Path]::Combine([string]$p.packageRoot, 'AppxManifest.xml')
  if (([System.IO.FileInfo]$manifestPath).Length -gt 1048576) { throw 'invalid' }
  $settings = [System.Xml.XmlReaderSettings]::new()
  $settings.DtdProcessing = [System.Xml.DtdProcessing]::Prohibit
  $settings.XmlResolver = $null
  $reader = [System.Xml.XmlReader]::Create($manifestPath, $settings)
  try { $xml = [System.Xml.XmlDocument]::new(); $xml.XmlResolver = $null; $xml.Load($reader) } finally { $reader.Close() }
  if ($xml.Package.Identity.Name -ne 'OpenAI.Codex') { throw 'invalid' }
  # The real package also contains CodexCoreCommandRunner. Select the fixed
  # registered GUI App, never the first application or an auxiliary executable.
  $apps = @($xml.Package.Applications.Application | Where-Object { $_.Id -eq 'App' })
  if ($apps.Count -ne 1 -or [string]$apps[0].Executable -notin @('app/ChatGPT.exe','app/Codex.exe')) { throw 'invalid' }
  $exe = [System.IO.Path]::GetFullPath([System.IO.Path]::Combine([string]$p.packageRoot, [string]$apps[0].Executable))
  $prefix = [System.IO.Path]::GetFullPath([string]$p.packageRoot) + '\'
  if (!$exe.StartsWith($prefix,[System.StringComparison]::OrdinalIgnoreCase) -or ![System.IO.File]::Exists($exe)) { throw 'invalid' }
  $own = [System.Diagnostics.Process]::GetCurrentProcess()
  $found = @()
  foreach ($item in [System.Diagnostics.Process]::GetProcessesByName([System.IO.Path]::GetFileNameWithoutExtension($exe))) {
    if ($item.SessionId -ne $own.SessionId) { continue }
    if ([string]::Equals($item.MainModule.FileName,$exe,[System.StringComparison]::OrdinalIgnoreCase) -and $item.MainWindowHandle -ne [IntPtr]::Zero) { $found += $item }
  }
  if ($found.Count -gt 1) { throw 'ambiguous' }
  if ($p.operation -eq 'inspect') {
    if ($found.Count -eq 0) { [Console]::Out.Write('{"schemaVersion":1,"state":"stopped","generation":null}'); exit 0 }
    $generation = [string]$found[0].Id + ':' + [string]$found[0].StartTime.ToUniversalTime().Ticks
    [Console]::Out.Write((ConvertTo-Json -Compress @{schemaVersion=1;state='running';generation=$generation})); exit 0
  }
  if ($found.Count -ne 0) { throw 'changed' }
  # ShellExecute activates the registered package application, not its protected
  # internal executable and not a URI/path provided by a model or notification.
  $start = [System.Diagnostics.ProcessStartInfo]::new()
  $start.FileName = 'shell:AppsFolder\OpenAI.Codex_2p2nqsd0c76g0!' + [string]$apps[0].Id
  $start.UseShellExecute = $true
  [void][System.Diagnostics.Process]::Start($start)
  [Console]::Out.Write('{"schemaVersion":1,"state":"starting","generation":null}'); exit 0
} catch { [Console]::Out.Write('{"schemaVersion":1,"state":"unavailable","generation":null}'); exit 1 }
`;

export const runAssistantWindowsDesktop = async (operation, generation=null, {environment=process.env,
  signal, readPackagePath, guard=async()=>{}, runNative=runAssistantWindowsBackgroundNative, selectWorker}={}) => {
  if(!['inspect','close','start'].includes(operation) || generation!==null&&!/^[1-9]\d{0,9}:[0-9]{1,20}$/u.test(generation))
    fail('ASSISTANT_PLUGIN_UPDATE_STATE_INVALID');
  if(operation==='close'&&generation===null)fail('ASSISTANT_PLUGIN_UPDATE_STATE_INVALID');
  const read=readPackagePath??(await import('./trelio-codex-conversation.mjs')).readWindowsCodexPackagePath;
  const packageRoot=await read({signal});
  if(!packageRoot)fail('ASSISTANT_PLUGIN_DESKTOP_UNAVAILABLE');
  const worker=operation!=='start'?await (selectWorker??(async()=>{
    const {windowsPrivateWorkerOptions}=await import('./trelio-hook-private-session.mjs');return windowsPrivateWorkerOptions();
  }))():null;
  await guard();
  return runNative({operation,packageRoot,generation},{environment,signal,script:ASSISTANT_WINDOWS_DESKTOP_SCRIPT,
    ...(worker?{nativeCommand:{executable:worker.executable,args:operation==='close'?['--codex-desktop-close',generation]:['--codex-desktop-inspect']}}:{}),
    project:value=>{
      if(!value||Object.keys(value).sort().join(',')!=='generation,schemaVersion,state'||value.schemaVersion!==1
        ||!['running','stopped','starting'].includes(value.state)
        ||(value.state==='running'?!/^[1-9]\d{0,9}:[0-9]{1,20}$/u.test(value.generation??''):value.generation!==null))
        fail('ASSISTANT_PLUGIN_DESKTOP_UNAVAILABLE');
      return value;
    }});
};

/** Fixed SCM adapter for the package's own sandbox service. This separate native
 * mode never expands a Restart Manager shutdown into other processes/services.
 * The host journals each effect and the worker independently pins OS package,
 * service configuration, process handle and generation under ordinary SCM ACLs. */
export const runAssistantWindowsCodexService = async (operation,generation=null,{environment=process.env,
  signal,guard=async()=>{},runNative=runAssistantWindowsBackgroundNative,selectWorker}={})=>{
  const validArgument=operation==='stop'?/^[1-9]\d{0,9}:[1-9]\d{0,19}$/u.test(generation??'')
    :operation==='staged'?CODEX_DESKTOP_VERSION.test(generation??''):generation===null;
  if(!['inspect','stop','start','staged','restore-status','recovery-inspect'].includes(operation)||!validArgument)
    fail('ASSISTANT_CODEX_UPDATE_FAILED');
  const worker=await (selectWorker??(async()=>{
    const {windowsPrivateWorkerOptions}=await import('./trelio-hook-private-session.mjs');return windowsPrivateWorkerOptions();
  }))();
  await guard();
  return runNative({}, {environment,signal,timeoutMs:30_000,
    nativeCommand:{executable:worker.executable,args:operation==='staged'?['--codex-package-staged',generation]
      :[`--codex-service-${operation}`,...(operation==='stop'?[generation]:[])]},
    project:value=>{
      if(!value||Object.keys(value).sort().join(',')!=='generation,schemaVersion,state'||value.schemaVersion!==1
        ||!(operation==='staged'?['staged','absent']:operation==='restore-status'
          ?['registered_running','stopped','absent','pending']:operation==='recovery-inspect'
            ?['running','stopped','absent','control_denied']:['running','stopped','absent','starting']).includes(value.state)
        ||(value.state==='running'?!/^[1-9]\d{0,9}:[1-9]\d{0,19}$/u.test(value.generation??''):value.generation!==null)
        ||operation==='inspect'&&value.state==='starting'||operation==='stop'&&value.state!=='stopped'
        ||operation==='start'&&value.state!=='starting')fail('ASSISTANT_CODEX_UPDATE_FAILED');
      return value;
    }});
};

/** Durable orchestration only. CLI/install/GUI/probe use shared host engines;
 * receipt/journal transitions happen BEFORE the side effect. On restart an
 * unfinished installation is reconciled from native inventory, and a new GUI
 * process is observed rather than closed again. Business receipts and chats
 * are never touched. A native hook-review result waits for the human unchanged. */
export const maintainAssistantPlugin = async ({identity,readState,writeState,inventory,upgrade,desktop,probe,rollback,rollbackHost=null,hooks=null,activateHost=null,bootstrapHost=false,
  desktopUpdateRecovered=false,guard=async()=>{}}) => {
  let state=await readState();
  let startedThisTick=false,optionalDiscovery=false,hostCurrent=false;
  const save=async patch=>{
    await guard();const next={...state,...patch};
    // Dropping only an old technical dependency intent when a NEW main
    // installation begins is not trust migration or mutation replay.
    if(patch.hookComponent===null)delete next.hookComponent;
    if(patch.preInstallDesktopClose===null)delete next.preInstallDesktopClose;
    await writeState(state,next);state=next;
  };
  const recover=async()=>{
    await guard();
    const basis=typeof rollbackHost==='function'?await rollbackHost(state.previousVersion,state.previousTreeSha256):null;
    if(typeof rollbackHost==='function'){
      if(basis!==null&&(basis.version!==state.previousVersion||basis.treeSha256!==state.previousTreeSha256||typeof activateHost!=='function'))
        fail('ASSISTANT_PLUGIN_UPDATE_STATE_INVALID');
      // A live failed-version parent (or its GUI MCP) still preserves its exact
      // cache. First close ONLY the known Desktop generation, durably fence
      // that close, then hand the registered task to the verified old loader.
      // Native plugin installation waits for the NEW parent's ordinary tick.
      if(state.stage==='rolling_back')await save({stage:'rollback_closing',desktopGeneration:null,restarts:0});
      if(state.stage==='rollback_closing'){
        let observed=await desktop('inspect'),closedThisTick=false;
        if(state.restarts===0){
          await save({desktopGeneration:observed.generation,restarts:1});
          if(observed.state==='running'){await guard();await desktop('close',observed.generation);closedThisTick=true;}
          observed=await desktop('inspect');
        }
        if(observed.state==='running'){
          if(observed.generation!==state.desktopGeneration||state.restarts>=2)fail('ASSISTANT_PLUGIN_DESKTOP_UNAVAILABLE');
          if(closedThisTick)return {state:'activating',blockBusiness:true};
          await save({restarts:2});await guard();await desktop('close',observed.generation);
          return {state:'activating',blockBusiness:true};
        }
        if(observed.state!=='stopped')fail('ASSISTANT_PLUGIN_DESKTOP_UNAVAILABLE');
        await save({stage:'rollback_retargeting'});
      }
      if(state.stage!=='rollback_retargeting')fail('ASSISTANT_PLUGIN_UPDATE_STATE_INVALID');
      // Another GUI generation starting after the positive close is not ours
      // to close again. The SAME stop fence survives parent handoff, a lost
      // native install response and every later observation of this phase.
      if((await desktop('inspect')).state!=='stopped')fail('ASSISTANT_PLUGIN_DESKTOP_UNAVAILABLE');
      if(basis!==null){
        const activation=await activateHost(basis);
        if(activation?.state!=='handoff')fail('ASSISTANT_PLUGIN_UPDATE_STATE_INVALID');
        return {state:'host_handoff',blockBusiness:true};
      }
    }
    // The exact previous loader now owns this parent. Keep the candidate
    // failure latched, but finish its original native rollback normally. No
    // task/provider operation or previously uncertain install is replayed.
    const restored=await rollback(state.previousVersion,state.previousTreeSha256);
    if(restored.version!==state.previousVersion||restored.treeSha256!==state.previousTreeSha256)
      fail('ASSISTANT_PLUGIN_UPDATE_FAILED');
    // Keep the failed candidate latched until a NEWER release exists. Restoring
    // main discovery must not reinstall the same broken version every cycle.
    await save({targetVersion:restored.version,targetTreeSha256:restored.treeSha256,
      stage:'installed',desktopGeneration:null,restarts:0,failures:0});
    return restored;
  };
  await guard();
  let current=['rolling_back','rollback_closing','rollback_retargeting'].includes(state?.stage)?await recover():await inventory();
  if(current?.blockBusiness===true)return current;
  if(current.state==='marketplace_absent'){
    // A positive complete native absence is admitted ONLY by the production
    // inventory under this protected installation intent and explicit enabled
    // setting. Recover the prior receipt; never repeat the uncertain target.
    if(state?.stage!=='installing')fail('ASSISTANT_PLUGIN_UPDATE_STATE_INVALID');
    await save({stage:'rolling_back',failedVersion:state.targetVersion,failures:3});
    current=await recover();if(current?.blockBusiness===true)return current;
  }
  if(state?.failedVersion&&state.previousVersion===state.targetVersion&&state.previousTreeSha256===state.targetTreeSha256
    &&current.state==='installed'&&current.version===state.failedVersion
    &&['ready','installed','closing','starting','verifying','failed','retargeting'].includes(state.stage)
    &&!(state.hookComponent&&state.hookComponent.previousVersion!==state.hookComponent.version)){
    // Older code restored main discovery after a confirmed rollback. Desktop
    // can then independently select that SAME failed candidate at startup.
    // This is a newly observed native installation, not replay of the old
    // unknown add. Keep the failed latch and original previous receipt; the
    // corrected rollback pins that source so startup cannot undo it again.
    await save({stage:'rolling_back',targetVersion:current.version,targetTreeSha256:current.treeSha256,failures:3});
    current=await recover();if(current?.blockBusiness===true)return current;
  }
  if(current.state==='disabled')return {state:'disabled',blockBusiness:true};
  if(!state)await save({schemaVersion:1,assistantId:identity.assistantId,deviceId:identity.deviceId,
    previousVersion:current.version,previousTreeSha256:current.treeSha256,targetVersion:current.version,targetTreeSha256:current.treeSha256,
    stage:current.hookComponent?'installed':'ready',desktopGeneration:null,restarts:0,failures:0,failedVersion:null});
  try{
    // Native Codex can materialize a newer official marketplace version while
    // an older, positively installed candidate is still being activated (for
    // example after restoring main discovery during rollback). The production
    // inventory has already verified AND retained this exact new tree. Adopt
    // that observation, never reinstall it or pretend the previous activation
    // succeeded. Keep the original known-good rollback receipt, and require
    // normal GUI, trusted-hook, live-MCP and registered-parent verification.
    // An unresolved install/dependency mutation is deliberately excluded; a
    // changed hook dependency also retains its original no-legacy-rollback
    // fence rather than erasing that receipt under another main candidate.
    if(current.version!==state.targetVersion && current.desiredVersion===current.version
      && state.targetTreeSha256!==null
      && ['installed','closing','starting','verifying','hook_review','retargeting','failed'].includes(state.stage)
      && !(state.hookComponent&&state.hookComponent.previousVersion!==state.hookComponent.version)){
      const {isStableVersionAtLeast}=await import('./trelio-workspace.mjs');
      const newerThan=basis=>isStableVersionAtLeast(current.version,basis)&&!isStableVersionAtLeast(basis,current.version);
      if(newerThan(state.targetVersion) && (!state.failedVersion || newerThan(state.failedVersion)))
        await save({targetVersion:current.version,targetTreeSha256:current.treeSha256,
          stage:'installed',desktopGeneration:null,restarts:0,failures:0,failedVersion:null,hookComponent:null});
    }
    // An explicit native update outside this supervisor also needs activation;
    // a cached ready journal cannot claim the newly installed version is loaded.
    if(state.stage==='ready' && current.version!==state.targetVersion)
      await save({previousVersion:state.targetVersion,previousTreeSha256:state.targetTreeSha256,
        targetVersion:current.version,targetTreeSha256:current.treeSha256,stage:'installed',desktopGeneration:null,restarts:0,failures:0,hookComponent:null});
    if(bootstrapHost&&state.stage==='ready'){
      if(current.treeSha256!==state.targetTreeSha256)fail('ASSISTANT_PLUGIN_UPDATE_FAILED');
      if(typeof activateHost!=='function')fail('ASSISTANT_PLUGIN_UPDATE_STATE_INVALID');
      // Acquire the current parent implementation even when GitHub is offline;
      // future shell-floor recovery must not depend on a legacy old parent.
      await save({stage:'retargeting'});
    }
    if(['ready','hook_review','failed'].includes(state.stage)){
      const awaitingActivation=state.stage!=='ready';
      if(current.treeSha256!==state.targetTreeSha256)fail('ASSISTANT_PLUGIN_UPDATE_FAILED');
      optionalDiscovery=state.stage==='ready';
      // The old Windows installer tried to rename the cache while Desktop
      // still owned its handles. After a confirmed Desktop upgrade, a fully
      // rolled-back legacy candidate can use the corrected ordering once.
      // Unknown installations and candidates already tried this way keep
      // their existing no-replay fence.
      const retryLegacyRollback=desktopUpdateRecovered&&!awaitingActivation&&!state.preInstallDesktopClose
        &&state.failedVersion!==null&&state.targetVersion===state.previousVersion
        &&state.targetTreeSha256===state.previousTreeSha256&&current.hookComponent;
      const result=await upgrade(retryLegacyRollback?current.version:(state.failedVersion??current.version),async (targetVersion,{sameHookComponent=false}={})=>{
        // A legacy retry is solely for this corrected path. A changed
        // companion follows ordinary version admission and native review.
        if(retryLegacyRollback&&targetVersion===state.failedVersion&&!sameHookComponent)
          fail('ASSISTANT_PLUGIN_UPDATE_STATE_INVALID');
        optionalDiscovery=false;
        const app=sameHookComponent?await desktop('inspect'):null;
        await guard();await save({previousVersion:awaitingActivation?state.previousVersion:current.version,
          previousTreeSha256:awaitingActivation?state.previousTreeSha256:current.treeSha256,
          targetVersion,targetTreeSha256:null,stage:'installing',desktopGeneration:app?.generation??null,restarts:0,failures:0,failedVersion:null,hookComponent:null,
          preInstallDesktopClose:app?true:null});
        // Native Codex backs up the old Windows cache by renaming it. That
        // operation fails while a Desktop process still holds a directory
        // handle. Shut down the observed generation after publication and
        // journaling, but before the updater's first marketplace mutation.
        if(!app)return;
        await guard();
        let closed=app;
        if(app.state==='running'){
          try{closed=await desktop('close',app.generation);}
          catch(error){
            // A lost shutdown reply does not authorize another close. A
            // positive stopped read still lets this same install continue.
            closed=await desktop('inspect');
            if(closed.state!=='stopped')throw error;
          }
        }
        if(closed.state!=='stopped')fail('ASSISTANT_PLUGIN_DESKTOP_UNAVAILABLE');
      });
      optionalDiscovery=false;
      if(result.unchanged&&!awaitingActivation)return {state:'current',version:current.version,
        ...(result.publicationPending?{updateDeferred:true}:{}),...(state.failedVersion?{failedVersion:state.failedVersion}:{})};
      if(!result.unchanged)current=await inventory();
    }
    if(state.stage==='installing'){
      if(current.version!==state.targetVersion){
        // A positive unchanged old installation allows the SAME exact rollback
        // read-back, never another attempt to install an uncertain candidate.
        await save({stage:'rolling_back',failedVersion:state.targetVersion});
        if(typeof rollback!=='function')fail('ASSISTANT_PLUGIN_UPDATE_FAILED');
        current=await recover();
        if(current?.blockBusiness===true)return current;
      }else await save({stage:'installed',targetTreeSha256:current.treeSha256});
    }
    if(state.stage==='hook_installing'){
      if(typeof hooks!=='function'||!current.hookComponent
        ||['pluginId','version','integritySha256'].some(key=>current.hookComponent[key]!==state.hookComponent?.[key]))
        fail('ASSISTANT_PLUGIN_UPDATE_STATE_INVALID');
      // Restart/EOF/unknown install result allows ONLY exact native read-back.
      // Absence is not permission for a second add invocation.
      if((await hooks('inspect',current.hookComponent))?.matches!==true)fail('ASSISTANT_PLUGIN_UPDATE_FAILED');
      await save({stage:'installed'});
    }
    if(['installed','closing','starting','verifying','hook_review','retargeting'].includes(state.stage)&&current.hookComponent){
      if(typeof hooks!=='function')fail('ASSISTANT_PLUGIN_UPDATE_STATE_INVALID');
      const result=await hooks('ensure',current.hookComponent,async admission=>{
        await save({stage:'hook_installing',hookComponent:admission});
      });
      // No install intent or native add happened. Keep the same candidate and
      // original failure counters while its separately published ref is absent.
      if(result?.publicationPending===true)return {state:'deferred',blockBusiness:true};
      if(result?.matches!==true)fail('ASSISTANT_PLUGIN_UPDATE_FAILED');
      // An older signed worker may already have activated the main-only
      // package and stopped at missing hooks. Installing its NEW dependency
      // now needs a fresh activation, not an endless hook-review loop.
      if(state.stage==='hook_installing')await save({stage:'installed',desktopGeneration:null,restarts:0});
    }
    if(current.version!==state.targetVersion || current.treeSha256!==state.targetTreeSha256)
      fail('ASSISTANT_PLUGIN_UPDATE_FAILED');
    if(state.stage==='failed')fail('ASSISTANT_PLUGIN_UPDATE_FAILED');
    if(state.stage==='retargeting'){
      if(typeof activateHost!=='function')fail('ASSISTANT_PLUGIN_UPDATE_STATE_INVALID');
      const activation=await activateHost(current);
      if(activation?.state==='handoff')return {state:'host_handoff',blockBusiness:true};
      if(activation?.state!=='current')fail('ASSISTANT_PLUGIN_UPDATE_STATE_INVALID');
      // The next registered supervisor now uses the new loader. Recheck the
      // GUI/hooks/MCP after that boundary; it may have crossed a Windows reboot.
      hostCurrent=true;await save({stage:'verifying',desktopGeneration:null,restarts:0});
    }
    if(state.stage==='installed'){
      const before=await desktop('inspect');
      await save({stage:before.state==='running'?'closing':'starting',desktopGeneration:before.generation,restarts:1});
      if(before.state==='running'){await guard();await desktop('close',before.generation);}
    }
    if(state.stage==='closing'){
      const observed=await desktop('inspect');
      if(observed.state==='running'&&observed.generation===state.desktopGeneration){
        // Retry only the idempotent graceful-close message to the SAME known
        // still-running process, once, under a fresh idle fence. Never kill it.
        if(state.restarts>=2)fail('ASSISTANT_PLUGIN_DESKTOP_UNAVAILABLE');
        await save({restarts:2});await guard();await desktop('close',observed.generation);
        return {state:'activating',blockBusiness:true};
      }
      await save({stage:observed.state==='stopped'?'starting':'verifying'});
    }
    if(state.stage==='starting'){
      const observed=await desktop('inspect');
      if(observed.state==='stopped'){
        await save({stage:'verifying'});await guard();await desktop('start');startedThisTick=true;
      }else await save({stage:'verifying'});
    }
    if(['verifying','hook_review'].includes(state.stage)){
      const observed=await desktop('inspect');
      // Shell activation acknowledges a request before Windows necessarily
      // creates the GUI. A still-stopped immediate read is not evidence that
      // this request failed. Let the next tick observe it before the one
      // bounded recovery attempt; never activate the package twice in a tick.
      if(observed.state==='stopped'&&startedThisTick)return {state:'activating',blockBusiness:true};
      if(observed.state==='stopped'&&state.restarts<2){
        await save({restarts:2});await guard();await desktop('start');return {state:'activating',blockBusiness:true};
      }
      if(observed.state!=='running'||observed.generation===state.desktopGeneration)
        fail('ASSISTANT_PLUGIN_DESKTOP_UNAVAILABLE');
      try{await probe(current);}
      catch(error){
        if(error.code==='ASSISTANT_HOOK_REVIEW_REQUIRED'){
          await save({stage:'hook_review',failures:0});return {state:'hook_review',blockBusiness:true};
        }
        throw error;
      }
      if(typeof activateHost==='function'&&!hostCurrent){
        await save({stage:'retargeting',desktopGeneration:observed.generation,failures:0});
        const activation=await activateHost(current);
        if(activation?.state==='handoff')return {state:'host_handoff',blockBusiness:true};
        if(activation?.state!=='current')fail('ASSISTANT_PLUGIN_UPDATE_STATE_INVALID');
      }
      await save({stage:'ready',desktopGeneration:observed.generation,failures:0});
      return {state:state.failedVersion?'rolled_back':'updated',version:current.version};
    }
    fail('ASSISTANT_PLUGIN_UPDATE_STATE_INVALID');
  }catch(error){
    // A changed identity/pass or an aborted lease cannot authorize repair of
    // another device. Native permission/unknown I/O is never an idle snapshot.
    await guard();
    // Before the durable install intent, only marketplace discovery happened.
    // The exact verified current plugin remains usable during a Git/network
    // outage. Checking for a compatible optional update must not stop work.
    if(state.stage==='ready'&&optionalDiscovery)return {state:'current',version:current.version,updateDeferred:true};
    if(['hook_review','failed','rolling_back','rollback_closing','rollback_retargeting'].includes(state.stage))throw error;
    if(state.failures<2){await save({failures:state.failures+1});return {state:'retrying',blockBusiness:true};}
    const changedHookComponent=state.hookComponent&&state.hookComponent.previousVersion!==state.hookComponent.version;
    // A legacy combined plugin and a newly trusted companion must never run
    // together after rollback. A dependency-changing transition therefore
    // stays fenced on failure; do not manufacture a mixed rollback baseline.
    if(!changedHookComponent&&typeof rollback==='function' && state.previousVersion!==state.targetVersion){
      await save({stage:'rolling_back',failedVersion:state.targetVersion,failures:3});
      const recovered=await recover();return recovered?.blockBusiness===true?recovered:{state:'retrying',blockBusiness:true};
    }
    await save({stage:'failed',failures:3,failedVersion:state.failedVersion??state.targetVersion});throw error;
  }
};

/** Model-free servicing of the dedicated Windows Desktop, never a CLI updater.
 * The coordinator owns the idle lease and the host owns the setup mutex. This
 * module cannot choose a user, release URL, executable, credential or task. */

const codexUpdateFail = () => { throw Object.assign(new Error(), { code:'ASSISTANT_CODEX_UPDATE_FAILED' }); };
const VERSION = CODEX_DESKTOP_VERSION;
const SHA = /^[a-f0-9]{64}$/u;
const QUOTA = 1024*1024*1024;
export const CODEX_UPDATE_INTERVAL = 6*60*60_000;
// These architecture-specific URLs are published by OpenAI's Windows deployment
// documentation. No notification, task, model input or redirect chooses a feed.
export const CODEX_DESKTOP_DOWNLOADS = Object.freeze({
  x64:'https://persistent.oaistatic.com/codex-app-prod/ChatGPT-x64.msix',
  arm64:'https://persistent.oaistatic.com/codex-app-prod/ChatGPT-arm64.msix',
});
export const compareCodexDesktopVersions = (left,right) => {
  if(!VERSION.test(left??'')||!VERSION.test(right??''))codexUpdateFail();
  const a=left.split('.').map(Number),b=right.split('.').map(Number);
  return a.reduce((result,value,index)=>result||Math.sign(value-b[index]),0);
};


/** Only code is downloaded. Keep it in the host's owner-private directory,
 * bound memory/disk, reject redirects/compression and publish only complete
 * bytes. A partial transfer cannot replace the previous inspected artifact. */
export const downloadCodexDesktop = async ({architecture,packagePath,etag=null,installedVersion=null,fetcher=fetch,signal}) => {
  const url=CODEX_DESKTOP_DOWNLOADS[architecture];
  if(!Object.hasOwn(CODEX_DESKTOP_DOWNLOADS,architecture)||!path.isAbsolute(packagePath??''))codexUpdateFail();
  const request=method=>fetcher(url,{method,redirect:'error',credentials:'omit',signal,headers:{'Accept-Encoding':'identity'}});
  const head=await request('HEAD');
  if(!head.ok||head.headers.get('content-encoding'))codexUpdateFail();
  const nextEtag=head.headers.get('etag');
  if(nextEtag!==null&&!/^[\x20-\x7e]{1,256}$/u.test(nextEtag))codexUpdateFail();
  if(etag!==null&&nextEtag===etag)return {unchanged:true,etag};
  // The official blob currently approaches 1 GiB. Its public version hint may
  // suppress an unnecessary download, but can NEVER authorize deployment: a
  // newer hint still requires the complete signed MSIX/manifest/native checks.
  const hint=head.headers.get('x-ms-meta-package_version');
  if(VERSION.test(installedVersion??'')&&VERSION.test(hint??'')
    &&head.headers.get('x-ms-meta-package_identity')==='OpenAI.Codex'
    &&head.headers.get('x-ms-meta-architecture')===architecture
    &&compareCodexDesktopVersions(hint,installedVersion)<=0)return {unchanged:true,etag:nextEtag};
  const response=await request('GET');
  if(!response.ok||!response.body||response.headers.get('content-encoding'))codexUpdateFail();
  const length=Number(response.headers.get('content-length'));
  if(!Number.isSafeInteger(length)||length<1024||length>QUOTA)codexUpdateFail();
  const receivedEtag=response.headers.get('etag');
  if(nextEtag!==null&&receivedEtag!==nextEtag)codexUpdateFail();
  await ensurePrivateDirectory(path.dirname(packagePath));
  const partial=packagePath+'.partial';
  for(const candidate of [packagePath,partial]){
    try{await assertPrivatePathKind(candidate,'file');}catch(error){if(error.code!=='ENOENT')throw error;}
  }
  // This is an uncommitted code download, under the single idle/setup lock.
  // An interrupted installer never enters this path; its journal permits only
  // native read-back, so deleting an old partial cannot replay deployment.
  await fs.unlink(partial).catch(error=>{if(error.code!=='ENOENT')throw error;});
  const handle=await fs.open(partial,'wx',0o600),hash=createHash('sha256');let total=0;
  try{
    for await(const chunk of response.body){
      signal?.throwIfAborted();total+=chunk.byteLength;if(total>length)codexUpdateFail();
      hash.update(chunk);await handle.writeFile(chunk);
    }
    if(total!==length)codexUpdateFail();await handle.sync();
  }catch(error){await handle.close();await fs.unlink(partial).catch(()=>undefined);throw error;}
  await handle.close();await assertPrivatePathKind(partial,'file');
  await fs.rename(partial,packagePath);await assertPrivatePathKind(packagePath,'file');
  return {unchanged:false,etag:nextEtag,sha256:hash.digest('hex')};
};

/** Fixed OS-module helper, carried by the signed runtime. The entire MSIX is
 * authenticated BEFORE Desktop is closed; Windows revalidates at deployment.
 * Hold a read-only, no-write/no-delete file handle across hash/signature/read/
 * deployment to prevent a package swap between inspection and installation.
 * There are deliberately no force, unsigned, downgrade, elevation or user-wide
 * provisioning options. In-use packages defer registration instead of killing
 * a process, even if an external application raced the final idle check. */
export const ASSISTANT_CODEX_UPDATE_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$PSModuleAutoLoadingPreference = 'None'
try {
  Microsoft.PowerShell.Core\Import-Module -Name ([IO.Path]::Combine($PSHOME,'Modules\Microsoft.PowerShell.Utility\Microsoft.PowerShell.Utility.psd1')) -ErrorAction Stop
  Microsoft.PowerShell.Core\Import-Module -Name ([IO.Path]::Combine($PSHOME,'Modules\Appx\Appx.psd1')) -ErrorAction Stop
  $p = ConvertFrom-Json ([Console]::In.ReadToEnd())
  if ($p.operation -notin @('inspect','prepare','install','register')) { throw 'invalid' }
  $packages = @(Appx\Get-AppxPackage -Name 'OpenAI.Codex' -ErrorAction Stop)
  if ($p.operation -eq 'inspect' -and $packages.Count -eq 0) {
    [Console]::Out.Write('{"schemaVersion":1,"state":"not_installed"}'); exit 0
  }
  if ($packages.Count -ne 1 -or $packages[0].PackageFamilyName -cne 'OpenAI.Codex_2p2nqsd0c76g0') { throw 'identity' }
  $installed = $packages[0]
  $architecture = ([string]$installed.Architecture).ToLowerInvariant()
  if ($architecture -notin @('x64','arm64')) { throw 'architecture' }
  if ($p.operation -eq 'inspect') {
    [Console]::Out.Write((ConvertTo-Json -Compress @{schemaVersion=1;version=[string]$installed.Version;architecture=$architecture})); exit 0
  }
  if ($p.sha256 -cnotmatch '^[a-f0-9]{64}$' -or ![IO.Path]::IsPathRooted([string]$p.packagePath)) { throw 'invalid' }
  Microsoft.PowerShell.Core\Import-Module -Name ([IO.Path]::Combine($PSHOME,'Modules\Microsoft.PowerShell.Security\Microsoft.PowerShell.Security.psd1')) -ErrorAction Stop
  $file = [IO.File]::Open([string]$p.packagePath,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read)
  try {
    $hash = [Security.Cryptography.SHA256]::Create()
    try { $digest = ([BitConverter]::ToString($hash.ComputeHash($file))).Replace('-','').ToLowerInvariant() } finally { $hash.Dispose() }
    if ($digest -cne $p.sha256) { throw 'digest' }
    $signature = Microsoft.PowerShell.Security\Get-AuthenticodeSignature -LiteralPath ([string]$p.packagePath) -ErrorAction Stop
    if ($signature.Status -ne 'Valid') { throw 'signature' }
    # MSIX Store signatures can be Microsoft signatures. Bind the application
    # identity to the current registered publisher, not a guessed cert subject.
    [void][Reflection.Assembly]::LoadWithPartialName('System.IO.Compression')
    $file.Position = 0
    $zip = [IO.Compression.ZipArchive]::new($file,[IO.Compression.ZipArchiveMode]::Read,$true)
    try {
      $entries = @($zip.Entries | Where-Object { $_.FullName -ceq 'AppxManifest.xml' })
      if ($entries.Count -ne 1 -or $entries[0].Length -gt 1048576) { throw 'manifest' }
      $settings = [Xml.XmlReaderSettings]::new(); $settings.DtdProcessing = [Xml.DtdProcessing]::Prohibit; $settings.XmlResolver = $null
      $stream = $entries[0].Open(); $reader = [Xml.XmlReader]::Create($stream,$settings)
      try { $xml = [Xml.XmlDocument]::new(); $xml.XmlResolver = $null; $xml.Load($reader) } finally { $reader.Dispose(); $stream.Dispose() }
      $identity = $xml.Package.Identity
      if ($identity.Name -cne 'OpenAI.Codex' -or $identity.Publisher -cne $installed.Publisher -or $identity.ProcessorArchitecture -cne $architecture) { throw 'identity' }
      $version = [Version]([string]$identity.Version)
      if ($p.operation -in @('install','register') -and $version -le $installed.Version) { throw 'version' }
    } finally { $zip.Dispose() }
    if ($p.operation -eq 'install') {
      if ([string]$version -cne $p.version) { throw 'version' }
      Appx\Add-AppxPackage -Path ([string]$p.packagePath) -DeferRegistrationWhenPackagesAreInUse -ErrorAction Stop
    }
    if ($p.operation -eq 'register') {
      if ([string]$version -cne $p.version -or [string]$identity.ResourceId -ne '' -or [string]$installed.ResourceId -ne '') { throw 'version' }
      # This is a separate, durably fenced registration of an ALREADY staged
      # exact full name. It never installs/stages the MSIX again, chooses latest,
      # forces application shutdown, elevates or changes another user's package.
      # Windows must reject any remaining or newly raced in-use resource.
      $fullName = 'OpenAI.Codex_' + [string]$version + '_' + $architecture + '__' + [string]$installed.PublisherId
      Appx\Add-AppxPackage -Register -MainPackage $fullName -ErrorAction Stop
    }
    [Console]::Out.Write((ConvertTo-Json -Compress @{schemaVersion=1;version=[string]$version;architecture=$architecture}))
  } finally { $file.Dispose() }
} catch { [Console]::Out.Write('{"schemaVersion":1,"state":"unavailable"}'); exit 1 }
`;

export const runAssistantWindowsCodexUpdate = async (operation,{environment=process.env,signal,packagePath,sha256,version,guard=async()=>{},runNative}={}) => {
  if(!['inspect','prepare','install','register'].includes(operation)||operation!=='inspect'&&(!path.win32.isAbsolute(packagePath??'')||!SHA.test(sha256??''))
    ||['install','register'].includes(operation)&&!VERSION.test(version??''))codexUpdateFail();
  if(operation!=='inspect')await assertPrivatePathKind(packagePath,'file');
  await guard();
  const run=runNative??runAssistantWindowsBackgroundNative;
  return run({operation,...(operation==='inspect'?{}:{packagePath,sha256,...(['install','register'].includes(operation)?{version}:{})})},
    {environment,signal,timeoutMs:operation==='inspect'?40_000:5*60_000,script:ASSISTANT_CODEX_UPDATE_SCRIPT,project:value=>{
      if(operation==='inspect'&&value?.schemaVersion===1&&value.state==='not_installed'
        &&Object.keys(value).sort().join(',')==='schemaVersion,state')return value;
      if(!value||Object.keys(value).sort().join(',')!=='architecture,schemaVersion,version'||value.schemaVersion!==1
        ||!VERSION.test(value.version??'')||!Object.hasOwn(CODEX_DESKTOP_DOWNLOADS,value.architecture))codexUpdateFail();
      return value;
    }});
};

/** A single install intent is never replayed. After interruption, inspect the
 * native package and GUI, resume the same visible Desktop, then check hooks/MCP.
 * Original task chats, private state, schedules, files and credentials have no
 * write path here. A failed install remains latched. One separately journaled
 * idle restart may finish Windows' already deferred registration; this path
 * never invokes the installer and cannot loop on the same candidate. */
export const maintainAssistantCodexDesktop = async ({identity,readState,writeState,inspect,download,prepare,install,desktop,probe,
  service,register,guard=async()=>{},now=Date.now}) => {
  await guard();let state=await readState(),preparedThisTick=false,serviceBlocksRestart=false;
  const save=async patch=>{
    await guard();const next=validateAssistantCodexUpdate({...state,...patch});
    await writeState(state,next);state=next;
  };
  const current=await inspect();
  if(current.state==='not_installed'){
    if(state&&!['ready','failed','registration_failed','service_failed'].includes(state.phase))codexUpdateFail();
    return {state:'not_installed'};
  }
  if(!state)await save({schemaVersion:1,assistantId:identity.assistantId,deviceId:identity.deviceId,phase:'ready',checkedAt:0,etag:null,
    previousVersion:current.version,targetVersion:current.version,sha256:null,desktopGeneration:null,failedVersion:null});
  if(['failed','registration_failed','service_failed'].includes(state.phase)&&compareCodexDesktopVersions(current.version,state.failedVersion)>=0){
    // Windows may finish a deferred registration after an earlier old-version
    // read-back, or the human may complete recovery. Exact native version AND
    // a fresh running GUI/probe can release the failure; an ETag never can.
    const app=await desktop('inspect');
    if(app.state==='running'&&app.generation!==state.desktopGeneration){
      await guard();await probe();
      await save({phase:'ready',targetVersion:current.version,desktopGeneration:app.generation,failedVersion:null,checkedAt:now()});
      return {state:'updated',version:current.version};
    }
  }
  // A real AppX active-service refusal is not repaired by another GUI restart.
  // Admit one independent, receipt-bound SERVICE recovery only when the fixed
  // native service is positively running from this registered package. Legacy
  // uncertain close/install/start phases cannot acquire this new effect path.
  if(service&&register&&['failed','registration_failed'].includes(state.phase)&&state.serviceGeneration==null
    &&compareCodexDesktopVersions(current.version,state.targetVersion)<0&&state.sha256!==null){
    const inspectRecovery=async()=>{
      try{return await service('recovery-inspect');}
      catch(error){
        if(error?.code!=='ASSISTANT_BACKGROUND_UNAVAILABLE')throw error;
        // A refused observation has no authority to close the GUI. Preserve
        // the terminal failure and keep ordinary work behind the live guard.
        await guard();return null;
      }
    };
    const active=await inspectRecovery();
    serviceBlocksRestart=!active||['running','control_denied'].includes(active.state);
    if(active?.state==='running'){
      // Terminal failure permits ordinary tasks. A stopped or unchanged GUI
      // cannot qualify for separate service recovery, so skip the potentially
      // long signature/package checks before polling and claiming due work.
      const candidate=await desktop('inspect');
      if(candidate.state==='running'&&candidate.generation!==state.desktopGeneration){
        const retained=await prepare(state.sha256);
        if(retained.version!==state.targetVersion||retained.architecture!==current.architecture)codexUpdateFail();
        const staged=await service('staged',state.targetVersion);
        if(!['staged','absent'].includes(staged.state))codexUpdateFail();
        if(staged.state==='staged'){
          // Signature and staging checks may outlive the observed GUI. The
          // recovery still requires the same fresh generation before closing.
          const app=await desktop('inspect');
          if(app.state==='running'&&app.generation===candidate.generation){
            await guard();await probe();
            // Signature verification and readiness can take time. Check the
            // exact service generation and both SCM rights again before
            // persisting an intent that will take the old GUI offline.
            const fresh=await inspectRecovery();
            if(fresh?.state==='running'&&fresh.generation===active.generation){
              await save({phase:'service_closing',desktopGeneration:app.generation,serviceGeneration:active.generation,checkedAt:now()});
              await guard();await desktop('close',app.generation);
              return {state:'activating',blockBusiness:true};
            }
          }
        }
      }
    }
  }
  const awaitingService=()=>{
    if(now()-state.checkedAt>=10*60_000)codexUpdateFail();
    return {state:'activating',blockBusiness:true};
  };
  if(state.phase==='service_closing'){
    if((await desktop('inspect')).state!=='stopped')return awaitingService();
    await save({phase:'service_stopping'});
    await guard();await service('stop',state.serviceGeneration);
    // The native reply joins actual process exit and closes its pinned handle.
    // Reinspect before registration; a lost SCM reply instead exits here and
    // the next tick takes the SAME read-back-only branch, never another stop.
  }
  if(state.phase==='service_stopping'){
    const active=await service('inspect');
    if(active.state!=='stopped')return awaitingService();
    if((await desktop('inspect')).state!=='stopped')return awaitingService();
    await save({phase:'service_registering'});
    await guard();await register(state.sha256,state.targetVersion);
    await save({phase:'service_restoring'});
  }else if(state.phase==='service_registering'){
    // The exact registration may have completed even when its reply was lost.
    // Never replay it or the original MSIX install. Restore the native service
    // for whichever package Windows actually registered, then verify normally.
    await save({phase:'service_restoring'});
  }
  if(state.phase==='service_restoring'){
    // Observe the service AppX may already have restarted. The status has no
    // process generation and cannot be used to stop it. A STOPPED result still
    // reaches the existing exact-image and one-use native StartService guard.
    const active=await service('restore-status');
    if(!['registered_running','stopped','absent'].includes(active.state))return awaitingService();
    await save({phase:'service_starting'});
    if(active.state==='stopped'){await guard();await service('start');}
  }
  if(state.phase==='service_starting'){
    const active=await service('restore-status');
    if(!['registered_running','absent'].includes(active.state))return awaitingService();
    const app=await desktop('inspect');
    await save({phase:'service_verifying'});
    if(app.state==='stopped'){await guard();await desktop('start');}
  }
  if(state.phase==='service_verifying'){
    const app=await desktop('inspect');
    if(app.state!=='running'||app.generation===state.desktopGeneration)return awaitingService();
    const actual=await inspect();
    try{await guard();await probe();}catch(error){if(error.code==='ASSISTANT_HOOK_REVIEW_REQUIRED')return {state:'hook_review',blockBusiness:true};throw error;}
    if(compareCodexDesktopVersions(actual.version,state.targetVersion)<0){
      await save({phase:'service_failed'});
      return {state:'failed',failedVersion:state.failedVersion};
    }
    await save({phase:'ready',targetVersion:actual.version,desktopGeneration:app.generation,failedVersion:null});
    return {state:'updated',version:actual.version};
  }
  if(!serviceBlocksRestart&&state.phase==='failed'&&compareCodexDesktopVersions(current.version,state.targetVersion)<0&&state.sha256!==null){
    // DeferRegistrationWhenPackagesAreInUse may leave a completely staged
    // package waiting for the next normal activation. Re-running Add-AppxPackage
    // would replay the original uncertain installation. Instead admit ONE new,
    // explicitly journaled restart of the healthy old Desktop at the same idle
    // boundary. Re-authenticate the retained candidate before any GUI effect;
    // an arbitrary failed receipt or replaced download grants no restart.
    const retained=await prepare(state.sha256);
    if(retained.version!==state.targetVersion||retained.architecture!==current.architecture)codexUpdateFail();
    const app=await desktop('inspect');
    // A refused/unknown original close stays in `closing`, never `failed`.
    // Also refuse to close its original generation even if a damaged historical
    // receipt called that phase failed. The original close cannot be replayed.
    if(app.state==='stopped'||app.generation!==state.desktopGeneration){
      if(app.state==='running'){await guard();await probe();}
      await save({phase:'registration_closing',desktopGeneration:app.generation,checkedAt:now()});
      if(app.state==='running'){await guard();await desktop('close',app.generation);}
      // Let Windows finish native teardown/registration before activation in a
      // later ordinary tick. Persisted phase, not a timer or process exit code,
      // is the no-replay fence after a lost response or supervisor restart.
      return {state:'activating',blockBusiness:true};
    }
  }
  if(state.phase==='registration_closing'){
    const app=await desktop('inspect');
    if(app.state!=='stopped'){
      if(now()-state.checkedAt>=10*60_000)codexUpdateFail();
      return {state:'activating',blockBusiness:true};
    }
    await save({phase:'registration_starting'});
  }
  if(state.phase==='registration_starting'){
    const app=await desktop('inspect');
    await save({phase:'registration_verifying'});
    if(app.state==='stopped'){await guard();await desktop('start');}
  }
  if(state.phase==='registration_verifying'){
    const app=await desktop('inspect');
    if(app.state!=='running'||app.generation===state.desktopGeneration){
      if(now()-state.checkedAt>=10*60_000)codexUpdateFail();
      return {state:'activating',blockBusiness:true};
    }
    const actual=await inspect();
    if(compareCodexDesktopVersions(actual.version,state.targetVersion)<0&&now()-state.checkedAt<10*60_000)
      return {state:'activating',blockBusiness:true};
    try{await guard();await probe();}catch(error){if(error.code==='ASSISTANT_HOOK_REVIEW_REQUIRED')return {state:'hook_review',blockBusiness:true};throw error;}
    if(compareCodexDesktopVersions(actual.version,state.targetVersion)<0){
      // A definite healthy old activation ends this separate recovery attempt.
      // Keep the original failed version and a distinct terminal phase: later
      // polls may discover a NEW signed package but cannot restart/install this
      // candidate again. No receipt, pending task or login latch is cleared.
      await save({phase:'registration_failed'});
      return {state:'failed',failedVersion:state.failedVersion};
    }
    await save({phase:'ready',targetVersion:actual.version,failedVersion:null});
    return {state:'updated',version:actual.version};
  }
  if(['ready','failed','registration_failed','service_failed'].includes(state.phase)){
    if(now()-state.checkedAt<CODEX_UPDATE_INTERVAL)return {state:'current',failedVersion:state.failedVersion};
    // Discovery and code verification are optional until the intent is saved.
    // An offline feed or an invalid candidate cannot stop the healthy old app.
    try{
      const candidate=await download(current.architecture,state.etag,current.version);
      if(candidate.unchanged){await save({checkedAt:now(),etag:candidate.etag});return {state:'current',failedVersion:state.failedVersion};}
      // Inspect only after the complete artifact is durably downloaded.
      const target=await prepare(candidate.sha256);
      if(compareCodexDesktopVersions(target.version,current.version)<=0
        ||state.failedVersion&&compareCodexDesktopVersions(target.version,state.failedVersion)<=0){
        await save({checkedAt:now(),etag:candidate.etag});return {state:'current',failedVersion:state.failedVersion};
      }
      await save({phase:'prepared',checkedAt:now(),etag:candidate.etag,previousVersion:current.version,
        ...(Object.hasOwn(state,'serviceGeneration')?{serviceGeneration:null}:{}),
        targetVersion:target.version,sha256:candidate.sha256,desktopGeneration:null,failedVersion:null});
      preparedThisTick=true;
    }catch(error){await guard();if(!['ready','failed','registration_failed','service_failed'].includes(state.phase))throw error;
      await save({checkedAt:now()});return {state:'current',updateDeferred:true,failedVersion:state.failedVersion};}
  }
  if(state.phase==='prepared'){
    // A resumed preparation must authenticate its retained file again BEFORE
    // the GUI effect. The same invocation already did this during discovery.
    if(!preparedThisTick){
      const target=await prepare(state.sha256);
      if(target.version!==state.targetVersion||target.architecture!==current.architecture)codexUpdateFail();
    }
    const app=await desktop('inspect');
    // Persist the exact process generation before one graceful shutdown.
    // A refused exit is observed, never repeated or forced. The separate
    // activation grace later raises an incident without changing that intent.
    await save({phase:'closing',desktopGeneration:app.generation});
    if(app.state==='running'){await guard();await desktop('close',app.generation);}
  }
  if(state.phase==='closing'){
    const app=await desktop('inspect');
    if(app.state!=='stopped'){
      if(now()-state.checkedAt>=10*60_000)codexUpdateFail();
      return {state:'activating',blockBusiness:true};
    }
    // Retain the installed version from BEFORE the effect. A native reply or
    // a process exit alone never supplies permission for another installation.
    await save({phase:'installing'});await guard();
    await install(state.sha256,state.targetVersion);
    await save({phase:'starting'});
  }else if(state.phase==='installing'){
    // Recovered unknown install: read-only observation, then re-open Desktop.
    // Even an unchanged package is not evidence that deployment never began.
    await save({phase:'starting'});
  }
  if(state.phase==='starting'){
    const app=await desktop('inspect');
    await save({phase:'verifying'});
    if(app.state==='stopped'){await guard();await desktop('start');}
  }
  if(state.phase==='verifying'){
    const app=await desktop('inspect');
    if(app.state!=='running'||app.generation===state.desktopGeneration){
      if(now()-state.checkedAt>=10*60_000)codexUpdateFail();
      return {state:'activating',blockBusiness:true};
    }
    const actual=await inspect();
    try{await probe();}catch(error){if(error.code==='ASSISTANT_HOOK_REVIEW_REQUIRED')return {state:'hook_review',blockBusiness:true};throw error;}
    if(compareCodexDesktopVersions(actual.version,state.targetVersion)<0){
      // A lost/failed deployment may leave the known-good app intact. Once its
      // fresh native probe passes, preserve normal work but report the failure.
      await save({phase:'failed',failedVersion:state.targetVersion});
      return {state:'failed',failedVersion:state.targetVersion};
    }
    await save({phase:'ready',targetVersion:actual.version,desktopGeneration:app.generation,failedVersion:null});
    return {state:'updated',version:actual.version};
  }
  codexUpdateFail();
};
