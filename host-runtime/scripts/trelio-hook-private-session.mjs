/**
 * Invocation-local cancellation and Windows ACL/DPAPI transport. Reusing a process is not
 * reusing an ACL result: each exact path is still hardened and verified before
 * use. The transport closes with its hook/bridge invocation; no result is cached.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { setTimeout as delay } from "node:timers/promises";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { ProcessDiagnosticError, processDiagnosticCauseCode } from "./trelio-process-diagnostics.mjs";

const hookScope = new AsyncLocalStorage();
const stageScope = new AsyncLocalStorage();
// Invocation-local origin only, never a serialized field or model assertion.
// A trusted reader can distinguish its OWN expired private session from an
// unrelated error with the same public code, without inspecting prose/clocks.
const deadlineOrigins = new WeakMap();
export const PRIVATE_PROCESS_TIMEOUT_MILLISECONDS = 10_000;
// Startup is bounded once, independently of each operation. Production uses
// the signed native helper, with no shell/CLR initialization. The enclosing
// hook still has its original non-sliding 22/8/2-second deadline.
export const PRIVATE_PROCESS_STARTUP_TIMEOUT_MILLISECONDS = 20_000;
export const windowsPrivateWorkerOptions = (arch = process.arch) => {
  if (!["x64", "ia32", "arm64"].includes(arch)) throw new Error("Unsupported Windows private worker architecture.");
  return {
    // A content-addressed runtime under a long user profile can exceed the
    // legacy Win32 MAX_PATH even though Node successfully verified its files.
    // Preserve the exact package location using the extended absolute form;
    // no shorter-path copy, PATH search or shell fallback is introduced.
    executable: path.toNamespacedPath(fileURLToPath(new URL(`./native-private-process/bin/${arch}/trelio-private-process.exe`, import.meta.url))),
    args: [],
  };
};
const MAX_PRIVATE_VALUE_BYTES = 1024 * 1024;
const MAX_PRIVATE_REPLY_BYTES = 1_400_000;
// Only the two DPAPI operations and the read-only Desktop index lookup
// return bytes. ACL hardening still accepts a value-free receipt only.
const returnsBytes = kind => kind === "protect" || kind === "unprotect" || kind === "claude-record";

const HOOK_STAGES = new Set([
  "local_state", "hook_setup", "runtime_state_read", "state_lock",
  "runtime_attestation", "bridge_credentials", "runtime_registration", "runtime_state_write",
]);
const ACL_PHASES = new Set([
  "worker_startup", "request_dispatch", "path_decode", "identity", "owner_read", "owner_write",
  "dacl_write", "dacl_verify",
]);
const currentStage = () => stageScope.getStore() || "local_state";
const budgetFailure = ({ stage = currentStage(), phase, kind, timeout = "hook" } = {}) => {
  // Diagnostics have a closed vocabulary. No target path, account identity,
  // request input or child text can enter the hook's model-visible reason.
  const hookStage = HOOK_STAGES.has(stage) ? stage : "local_state";
  const family = kind === "protect" || kind === "unprotect" ? "windows_dpapi" : "windows_acl";
  const operation = ACL_PHASES.has(phase) || phase === "protect" || phase === "unprotect"
    ? `${family}.${phase}` : "local_state";
  const timeoutKind = timeout === "private_process" ? timeout : "hook";
  const diagnosticCode = timeoutKind === "hook" ? "TRELIO_RUNTIME_HOOK_DEADLINE_EXCEEDED"
    : phase === "worker_startup" ? "TRELIO_WINDOWS_PRIVATE_PROCESS_START_TIMEOUT"
    : "TRELIO_WINDOWS_PRIVATE_PROCESS_REQUEST_TIMEOUT";
  const error = new ProcessDiagnosticError(diagnosticCode,
    `истёк внутренний срок hook (stage=${hookStage}; operation=${operation}; timeout=${timeoutKind})`,
    { hookStage, operation, timeoutKind });
  const signal=hookScope.getStore()?.signal;
  if(timeoutKind==='hook'&&signal?.aborted)deadlineOrigins.set(error,signal);
  return error;
};

export const isRuntimeHookDeadlineError = (error,signal) =>
  Boolean(signal?.aborted && deadlineOrigins.get(error)===signal);

export const withRuntimeHookStage = (stage, operation) => {
  if (!HOOK_STAGES.has(stage)) throw new Error("Unknown runtime hook stage.");
  return stageScope.run(stage, async () => {
    assertRuntimeHookBudget();
    let result;
    try { result = await (stage === "bridge_credentials" ? withTrelioCallPhase("bridge", operation) : operation()); }
    catch (error) {
      // HTTP aborts otherwise lose the stage and look like a generic hook
      // failure. Preserve the helper's already closed phase diagnostic, while
      // an untyped rejection after the global deadline reports that deadline.
      if (!(error instanceof ProcessDiagnosticError)) assertRuntimeHookBudget();
      throw error;
    }
    // In particular, retain the attestation/read stage when an OS operation
    // returns only after the signal expired. Never report the later caller.
    assertRuntimeHookBudget();
    return result;
  });
};

export const runtimeHookSignal = () => hookScope.getStore()?.signal;
export const assertRuntimeHookBudget = () => {
  if (runtimeHookSignal()?.aborted) throw budgetFailure();
  // MCP calls have a separate shorter lifetime than a hook/CLI session. A
  // late filesystem continuation must stop before its next private operation;
  // keep hook-owned deadline diagnostics unchanged when that clock expires.
  trelioCallSignal()?.throwIfAborted();
};

export const privateProcessOptions = () => {
  assertRuntimeHookBudget();
  const signal = trelioCallSignal(runtimeHookSignal());
  return {
    timeout: PRIVATE_PROCESS_TIMEOUT_MILLISECONDS,
    ...(signal ? { signal } : {}),
  };
};

// The helper owns the redirected pipes, not Console.In/Out or the console code
// page shared with its launcher. Fixed ASCII framing needs no PowerShell JSON
// cmdlets/module discovery. UTF-8 paths are base64 data, never executable text.
// Readiness is flushed before the first request; the parent must not feed a
// process that has not yet entered this protocol.
export const buildPrivateAclWorkerScript = (aclScript) => `
$ErrorActionPreference = "Stop"
$PSModuleAutoLoadingPreference = "None"
$encoding = [System.Text.UTF8Encoding]::new($false, $true)
$writer = [System.IO.StreamWriter]::new([Console]::OpenStandardOutput(), $encoding, 1024)
$writer.AutoFlush = $true
$reader = [System.IO.StreamReader]::new([Console]::OpenStandardInput(), $encoding, $false, 1024)
function Invoke-TrelioPrivateAcl {
${aclScript}
}
$writer.WriteLine('{"ready":true}')
while ($null -ne ($line = $reader.ReadLine())) {
  $id = "0"
  $inputBytes = $null
  $outputBytes = $null
  $entropy = $null
  $fields = $null
  try {
    if ($line.Length -gt 1400000) { throw "Invalid request." }
    $fields = $line.Split([char]9)
    if ($fields.Length -lt 3 -or $fields[0] -notmatch '^[0-9]{1,16}$') { throw "Invalid request." }
    $id = $fields[0]
    if ($fields[1] -eq "protect" -or $fields[1] -eq "unprotect") {
      if ($fields.Length -ne 4 -or $fields[2] -notmatch '^[A-Za-z0-9+/]+={0,2}$' -or
          $fields[3] -notmatch '^[A-Za-z0-9+/]+={0,2}$') { throw "Invalid request." }
      # Load the built-in framework assembly directly. Add-Type/module discovery
      # and a second PowerShell startup must not consume the hook budget.
      $null = [Reflection.Assembly]::Load("System.Security, Version=4.0.0.0, Culture=neutral, PublicKeyToken=b03f5f7f11d50a3a")
      $entropy = [Convert]::FromBase64String($fields[2])
      $inputBytes = [Convert]::FromBase64String($fields[3])
      if ($entropy.Length -ne 32 -or $inputBytes.Length -eq 0 -or $inputBytes.Length -gt 1048576) {
        throw "Invalid request."
      }
      if ($fields[1] -eq "protect") {
        $outputBytes = [Security.Cryptography.ProtectedData]::Protect($inputBytes, $entropy,
          [Security.Cryptography.DataProtectionScope]::CurrentUser)
      } else {
        $outputBytes = [Security.Cryptography.ProtectedData]::Unprotect($inputBytes, $entropy,
          [Security.Cryptography.DataProtectionScope]::CurrentUser)
      }
      if ($outputBytes.Length -eq 0 -or $outputBytes.Length -gt 1048576) { throw "Invalid result." }
      $writer.WriteLine('{"id":"' + $id + '","ok":true,"value":"' + [Convert]::ToBase64String($outputBytes) + '"}')
    } else {
      if ($line.Length -gt 16384 -or $fields.Length -ne 3 -or $fields[1] -notin @("directory", "file") -or
          $fields[2] -notmatch '^[A-Za-z0-9+/]+={0,2}$') { throw "Invalid request." }
      $env:TRELIO_WINDOWS_PRIVATE_ACL_PATH_BASE64 = $fields[2]
      $env:TRELIO_WINDOWS_PRIVATE_ACL_KIND = $fields[1]
      Invoke-TrelioPrivateAcl -ReportPhase {
        param($phase)
        $writer.WriteLine('{"id":"' + $id + '","phase":"' + $phase + '"}')
      }
      $writer.WriteLine('{"id":"' + $id + '","ok":true}')
    }
  } catch {
    # Neither exceptions nor partial plaintext may enter stderr or errors.
    $writer.WriteLine('{"id":"' + $id + '","ok":false}')
  } finally {
    if ($inputBytes -ne $null) { [Array]::Clear($inputBytes, 0, $inputBytes.Length) }
    if ($outputBytes -ne $null) { [Array]::Clear($outputBytes, 0, $outputBytes.Length) }
    if ($entropy -ne $null) { [Array]::Clear($entropy, 0, $entropy.Length) }
    $line = $null
    $fields = $null
    [Environment]::SetEnvironmentVariable("TRELIO_WINDOWS_PRIVATE_ACL_PATH_BASE64", $null, "Process")
    [Environment]::SetEnvironmentVariable("TRELIO_WINDOWS_PRIVATE_ACL_KIND", $null, "Process")
  }
}
`;

export const createPrivateAclWorker = ({
  executable, args, aclScript, environment = process.env, signal,
  spawnProcess = spawn, requestTimeoutMilliseconds = PRIVATE_PROCESS_TIMEOUT_MILLISECONDS,
  startupTimeoutMilliseconds = PRIVATE_PROCESS_STARTUP_TIMEOUT_MILLISECONDS,
}) => {
  signal = trelioCallSignal(signal);
  let child, failure, startupTimer, startupDeadline;
  let sequence = 0, closing = false, ready = false;
  let output = Buffer.alloc(0);
  const pending = new Map();
  const fail = (error, diagnosticCode = "TRELIO_WINDOWS_PRIVATE_PROCESS_PROTOCOL_INVALID", details = {}) => {
    // Never retain child output or the caller's plaintext in an Error. Only
    // closed machine codes and operation identity cross this boundary.
    const causeCode = processDiagnosticCauseCode(error);
    const active = pending.values().next().value;
    const family = active?.kind === "protect" || active?.kind === "unprotect" ? "windows_dpapi" : "windows_acl";
    // The stage comes from the waiting parent, never from native response
    // text. A process that exits before readiness differs from a denied ACL
    // check or malformed reply; neither category authorizes fallback/retry.
    failure ??= signal?.aborted ? budgetFailure(active) : new ProcessDiagnosticError(diagnosticCode,
      `Windows private process не завершил проверку (${causeCode}).`,
      { ...details, hookStage: active?.stage,
        operation: `${family}.${active?.phase || "worker_startup"}`, causeCode });
    clearTimeout(startupTimer);
    for (const entry of pending.values()) {
      clearTimeout(entry.timer);
      entry.payload?.fill(0);
      entry.payload = undefined;
      entry.reject(failure);
    }
    pending.clear(); output.fill(0); output = Buffer.alloc(0);
    child?.kill();
  };
  const dispatch = (entry) => {
    entry.phase = entry.kind === "protect" || entry.kind === "unprotect" ? entry.kind : "request_dispatch";
    // The operation receives its own bound only after readiness. No progress
    // message renews it, and the enclosing hook deadline always wins.
    entry.timer = setTimeout(() => {
      failure = budgetFailure({ ...entry, timeout: "private_process" }); fail();
    }, requestTimeoutMilliseconds);
    const payload = entry.payload;
    entry.payload = undefined;
    try {
      child.stdin.write(payload, (error) => {
        payload.fill(0);
        if (error) fail(error, "TRELIO_WINDOWS_PRIVATE_PROCESS_IO_FAILED");
      });
    } catch (error) {
      payload.fill(0);
      fail(error, "TRELIO_WINDOWS_PRIVATE_PROCESS_IO_FAILED");
    }
  };
  const acceptLine = (line) => {
    let reply;
    try { reply = JSON.parse(line.toString("utf8")); } catch { fail(); return; }
    if (Object.hasOwn(reply ?? {}, "ready")) {
      if (ready || reply.ready !== true || Object.keys(reply).length !== 1) { fail(); return; }
      // A synchronous OS spawn can delay JS timers. Late output must not win
      // a race against the already-expired absolute startup deadline.
      if (performance.now() >= startupDeadline) {
        failure = budgetFailure({ ...pending.values().next().value, phase: "worker_startup", timeout: "private_process" });
        fail(); return;
      }
      ready = true; clearTimeout(startupTimer);
      for (const entry of pending.values()) dispatch(entry);
      return;
    }
    const entry = pending.get(reply?.id);
    if (!ready || !entry) { fail(); return; }
    if (Object.hasOwn(reply, "phase")) {
      if (!ACL_PHASES.has(reply.phase) || Object.hasOwn(reply, "ok") || Object.hasOwn(reply, "value")
          || entry.kind === "protect" || entry.kind === "unprotect" || ++entry.phaseCount > ACL_PHASES.size) {
        fail(); return;
      }
      entry.phase = reply.phase; return;
    }
    const dpapi = entry.kind === "protect" || entry.kind === "unprotect";
    const hasBytes = returnsBytes(entry.kind) && reply.ok;
    if (typeof reply.ok !== "boolean" || Object.keys(reply).length !== (hasBytes ? 3 : 2)
        || (hasBytes && (typeof reply.value !== "string" || !/^[A-Za-z0-9+/]+={0,2}$/u.test(reply.value)))) {
      fail(); return;
    }
    if (!hasBytes && Object.hasOwn(reply, "value")) { fail(); return; }
    if (!reply.ok) {
      failure = new ProcessDiagnosticError(dpapi ? "TRELIO_WINDOWS_PRIVATE_DPAPI_FAILED" : "TRELIO_WINDOWS_PRIVATE_ACL_FAILED",
        dpapi ? `Windows DPAPI не выполнил операцию ${entry.kind}.`
          : `Windows не подтвердил права локального private path (stage=${entry.stage}; operation=windows_acl.${entry.phase}).`,
        { hookStage: entry.stage, operation: dpapi ? `windows_dpapi.${entry.kind}` : `windows_acl.${entry.phase}` });
      fail(); return;
    }
    let value;
    if (hasBytes) {
      value = Buffer.from(reply.value, "base64");
      if (!value.length || value.length > MAX_PRIVATE_VALUE_BYTES || value.toString("base64") !== reply.value) {
        value.fill(0); fail(); return;
      }
    }
    clearTimeout(entry.timer); pending.delete(reply.id); entry.resolve(value);
  };
  const start = () => {
    if (child) return;
    if (signal?.aborted) { fail(); throw failure; }
    // Arm BEFORE spawn: synchronous process creation is part of the startup
    // allowance too. It is not repeated per pending request or readiness frame.
    startupDeadline = performance.now() + startupTimeoutMilliseconds;
    startupTimer = setTimeout(() => {
      failure = budgetFailure({ ...pending.values().next().value, phase: "worker_startup", timeout: "private_process" }); fail();
    }, startupTimeoutMilliseconds);
    try {
      // Legacy PowerShell script transport remains available only to explicit
      // comparison/compatibility tests. Production passes the signed native
      // executable with an empty argv, and never falls back after a failure.
      child = spawnProcess(executable, args ?? ["-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass",
        "-EncodedCommand", Buffer.from(buildPrivateAclWorkerScript(aclScript), "utf16le").toString("base64")], {
        env: environment, shell: false, windowsHide: true,
        stdio: ["pipe", "pipe", "ignore"], ...(signal ? { signal } : {}),
      });
    } catch (error) { fail(error, "TRELIO_WINDOWS_PRIVATE_PROCESS_START_FAILED"); throw failure; }
    child.on("error", error => fail(error, ready
      ? "TRELIO_WINDOWS_PRIVATE_PROCESS_IO_FAILED" : "TRELIO_WINDOWS_PRIVATE_PROCESS_START_FAILED"));
    child.on("close", (exitCode, signal) => {
      if (!closing || pending.size) fail(undefined, "TRELIO_WINDOWS_PRIVATE_PROCESS_EXITED", { exitCode, signal });
    });
    child.stdin.on("error", error => fail(error, "TRELIO_WINDOWS_PRIVATE_PROCESS_IO_FAILED"));
    child.stdout.on("data", (chunk) => {
      if (failure || closing) { chunk.fill(0); return; }
      const limit = [...pending.values()].some(e => returnsBytes(e.kind))
        ? MAX_PRIVATE_REPLY_BYTES : 256;
      // Bound each unterminated frame, including before JSON parsing. A
      // plaintext reply buffer is wiped after consumption, never logged.
      let offset = 0;
      while (offset < chunk.length && !failure) {
        const newline = chunk.indexOf(10, offset);
        const end = newline < 0 ? chunk.length : newline;
        if (output.length + end - offset > limit) { fail(); break; }
        const next = Buffer.concat([output, chunk.subarray(offset, end)]);
        output.fill(0); output = next;
        if (newline >= 0) {
          acceptLine(output); output.fill(0); output = Buffer.alloc(0);
        }
        offset = newline < 0 ? chunk.length : newline + 1;
      }
      chunk.fill(0);
    });
  };
  const request = async (kind, tail) => {
    if (failure || closing) throw failure || budgetFailure();
    if (pending.size >= 128) { fail(); throw failure; }
    const id = String(++sequence);
    return new Promise((resolve, reject) => {
      const entry = { resolve, reject, kind, stage: currentStage(), phase: ready ? "request_dispatch" : "worker_startup", phaseCount: 0,
        payload: Buffer.from(`${id}\t${kind}\t${tail}\n`, "utf8") };
      pending.set(id, entry);
      try { start(); if (ready) dispatch(entry); } catch { /* start already rejected every pending entry */ }
    });
  };
  return {
    // Only the internal resolver constructs this exact path. It reaches
    // the signed worker over the same anonymous pipe as other private data.
    async readClaudeRecord(targetPath) {
      return request("claude-record", Buffer.from(targetPath, "utf8").toString("base64"));
    },
    async harden(targetPath, targetKind) {
      if (typeof targetPath !== "string" || !targetPath.length || !["file", "directory"].includes(targetKind)) {
        throw new Error("Invalid private path request.");
      }
      await request(targetKind, Buffer.from(targetPath, "utf8").toString("base64"));
    },
    async dpapi(mode, entropy, input) {
      if (!["protect", "unprotect"].includes(mode) || !Buffer.isBuffer(entropy) || entropy.length !== 32
          || !Buffer.isBuffer(input) || !input.length || input.length > MAX_PRIVATE_VALUE_BYTES) {
        throw new Error("Invalid private DPAPI request.");
      }
      return request(mode, `${entropy.toString("base64")}\t${input.toString("base64")}`);
    },
    async close() {
      closing = true; clearTimeout(startupTimer);
      if (pending.size) fail();
      output.fill(0); output = Buffer.alloc(0);
      if (!child || child.exitCode !== null || child.signalCode !== null) return;
      await new Promise((resolve) => {
        const timer = setTimeout(() => { child.kill(); resolve(); }, 500);
        child.once("close", () => { clearTimeout(timer); resolve(); });
        child.stdin.end();
      });
    },
  };
};

export const scopedPrivateAclWorker = (options) => {
  const scope = hookScope.getStore();
  if (!scope) return null;
  assertRuntimeHookBudget();
  scope.worker ??= createPrivateAclWorker({ ...options, signal: trelioCallSignal(scope.signal) });
  return scope.worker;
};

// A standalone bridge command may perform many private reads too. Reuse the
// transport only inside that invocation, with bounded startup/requests and no
// cached ACL/token result. Nested calls preserve the enclosing hook deadline.
export const withPrivateProcessSession = async (operation, signal, { fresh = false } = {}) => {
  // A transfer can outlive the observer that owns the old private worker.
  // Its trusted entry point opens an independent, cancellable worker instead.
  if (!fresh && hookScope.getStore()) return operation();
  const scope = { signal, worker: null };
  return hookScope.run(scope, async () => {
    try { return await operation(); }
    finally { await scope.worker?.close(); }
  });
};

export const withRuntimeHookPrivateSession = (timeoutMilliseconds, operation) =>
  // AbortSignal.timeout(0) aborts on a later event-loop turn. An invocation
  // whose startup exhausted its budget must fail before the first private read.
  withPrivateProcessSession(operation, timeoutMilliseconds <= 0
    ? AbortSignal.abort() : AbortSignal.timeout(timeoutMilliseconds));

// Ordinary MCP calls and private helpers share cancellation mechanics here.
// Their clock remains separate from the shorter hook deadline and signed
// provider leases; no extra module is added to the bounded signed package.

export const TRELIO_CALL_BUDGET_MS = 60_000;
const calls = new AsyncLocalStorage();
const callPhases = new AsyncLocalStorage();
// The installed private-process selector loads this module without the
// telemetry collector or its catalog. Keep timeout evidence on the original
// Error in process; the MCP observer projects it at the reporting boundary.
const timeoutEvidence = new WeakMap();
const rememberTimeoutPhase = (error, stage, reason) => {
  if (error instanceof TrelioCallTimeoutError) {
    timeoutEvidence.set(error, Object.freeze({ kind: "timeout", stage, reason, count: 1 }));
  }
  return error;
};
export const readTrelioTimeoutEvidence = error => timeoutEvidence.get(error);

const expireElapsedCall = (scope, now = performance.now()) => {
  if (!scope) return;
  // An inner budget does not extend the enclosing monotonic clock. If the
  // event loop has not run the timers yet, expire outer deadlines first so
  // the child's forwarded signal keeps the original timeout/cancellation.
  if (scope.parent) expireElapsedCall(scope.parent, now);
  if (scope.active && now >= scope.deadline) scope.expire();
};

const snapshotTimeoutPhase = trace => {
  const stages = new Set([...trace].filter(span => !span.children).map(span => span.stage));
  return stages.size > 1 ? "concurrent" : stages.values().next().value ?? "local";
};

export const withTrelioCallPhase = (stage, operation) => {
  const scope = calls.getStore();
  if (!scope?.trace) return operation();
  expireElapsedCall(scope);
  scope.signal.throwIfAborted();
  const outer = callPhases.getStore();
  const parent = outer?.trace === scope.trace && scope.trace.has(outer) ? outer : null;
  const span = { trace: scope.trace, stage, children: 0 };
  span.trace.add(span);
  if (parent) parent.children++;
  return callPhases.run(span, async () => {
    try { return await operation(); }
    finally {
      // Snapshot before discarding this phase, including if synchronous work
      // consumed the remaining budget before the timer could be delivered.
      expireElapsedCall(scope);
      span.trace.delete(span);
      if (parent) parent.children--;
    }
  });
};

export const withHttpTimeoutEvidence = (error, stage) => calls.getStore()?.trace
  ? rememberTimeoutPhase(error, stage, "http_deadline") : error;

/** A deadline is a local observation, never evidence that a remote write failed.
 * Keep the frame content-free and explicitly refuse automatic mutation replay.
 */
export class TrelioCallTimeoutError extends Error {
  constructor({ timeoutMs = TRELIO_CALL_BUDGET_MS, idle = false,
    message = idle ? "Передача Fippo остановилась: истёк срок ожидания новых данных." : `Fippo не завершил вызов за ${timeoutMs / 1000} секунд. Результат записи может быть неизвестен; перед повтором проверьте состояние на сервере.`,
  } = {}) {
    super(message);
    this.code = "TRELIO_CALL_TIMEOUT";
    this.timeoutMs = timeoutMs;
    this.idle = idle;
  }
  toJSON() {
    return { code: this.code, message: this.message,
      details: { timeoutMs: this.timeoutMs, automaticRetry: false, ...(this.idle && { timeoutKind: "idle" }) } };
  }
}

/** Accept only the bridge's bounded final diagnostic frame. Never reflect
 * child prose or treat a code-shaped foreign exception as retry authority.
 */
export const parseTrelioCallTimeout = (stderr) => {
  if (typeof stderr !== "string" || Buffer.byteLength(stderr, "utf8") > 64 * 1024) return null;
  const line = stderr.trimEnd().split("\n").at(-1);
  if (!line.startsWith("Ошибка: {") || Buffer.byteLength(line, "utf8") > 8 * 1024) return null;
  try {
    const value = JSON.parse(line.slice("Ошибка: ".length));
    return value?.code === "TRELIO_CALL_TIMEOUT" && value.details?.timeoutMs === TRELIO_CALL_BUDGET_MS
      && value.details?.automaticRetry === false ? new TrelioCallTimeoutError({ idle: value.details?.timeoutKind === "idle" }) : null;
  } catch { return null; }
};

export const trelioCallSignal = (signal) => {
  const scope = calls.getStore();
  // Synchronous crypto/filesystem work can delay the timer's event-loop turn.
  // Recheck the monotonic clock before dispatch, not just the abort flag.
  if (scope) expireElapsedCall(scope);
  const inherited = scope?.signal;
  return inherited && signal && inherited !== signal ? AbortSignal.any([inherited, signal]) : inherited ?? signal;
};

/** One non-sliding budget covers preparation, HTTP/body reads and retry waits.
 * Racing also releases the MCP caller when a platform dependency ignores abort.
 * Its late continuation retains the ABORTED scope, so it cannot dispatch HTTP
 * or a child after the caller has already received the timeout.
 */
export const withTrelioCallBudget = async (operation, {
  signal, timeoutMs = TRELIO_CALL_BUDGET_MS, timeoutError = () => new TrelioCallTimeoutError(),
  trackTimeoutPhase = false,
} = {}) => {
  const parentScope = calls.getStore();
  const parent = trelioCallSignal(signal);
  parent?.throwIfAborted();
  const controller = new AbortController();
  const trace = parentScope?.trace ?? (trackTimeoutPhase ? new Set() : null);
  const scope = { signal: controller.signal, deadline: performance.now() + timeoutMs, active: true, parent: parentScope, trace,
    expire: () => {
      if (controller.signal.aborted) return;
      const error = timeoutError();
      if (trace) rememberTimeoutPhase(error, snapshotTimeoutPhase(trace), "call_deadline");
      controller.abort(error);
    } };
  const forward = () => controller.abort(parent.reason);
  parent?.addEventListener("abort", forward, { once: true });
  const timer = setTimeout(() => {
    if (parentScope) expireElapsedCall(parentScope);
    scope.expire();
  }, timeoutMs);
  let onAbort;
  const aborted = new Promise((_, reject) => {
    onAbort = () => reject(controller.signal.reason);
    controller.signal.addEventListener("abort", onAbort, { once: true });
  });
  try {
    const result = await calls.run(scope, () => Promise.race([
      Promise.resolve().then(() => { controller.signal.throwIfAborted(); return operation(controller.signal); }), aborted,
    ]));
    expireElapsedCall(scope);
    controller.signal.throwIfAborted();
    return result;
  } catch (error) {
    expireElapsedCall(scope);
    if (controller.signal.aborted) throw controller.signal.reason;
    throw error;
  } finally {
    scope.active = false;
    clearTimeout(timer);
    parent?.removeEventListener("abort", forward);
    controller.signal.removeEventListener("abort", onAbort);
  }
};

/** Registered background work can outlive a short wait. Its own deadline
 * and operation-specific safeguards still apply. A caller that detaches a
 * compiler must keep the actual credential operation inside the call budget.
 */
export const outsideTrelioCallBudget = (operation) => calls.run(undefined, operation);

export const waitWithinTrelioCall = async (milliseconds, { signal: callerSignal } = {}) => {
  const signal = trelioCallSignal(callerSignal);
  signal?.throwIfAborted();
  await delay(milliseconds, undefined, { signal });
  signal?.throwIfAborted();
};

// DNS absence, TLS validation and arbitrary error prose are not evidence of
// a transient connection failure. Each transport applies this list only to
// its own socket/DNS errors.
const TRANSIENT_CONNECTION_CODES = new Set([
  "EAI_AGAIN", "ECONNABORTED", "ECONNREFUSED", "ECONNRESET", "EPIPE", "ETIMEDOUT", "ESOCKETTIMEDOUT",
  "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT", "UND_ERR_SOCKET",
]);
export const isTransientConnectionCode = code => TRANSIENT_CONNECTION_CODES.has(code);
export const isTransientGatewayStatus = status => status === 502 || status === 503 || status === 504;

/** Callers own replay authority and the outer operation deadline. This helper
 * only governs attempts and delay; it never renews a caller's budget, treats
 * cancellation as an attempt failure or infers safety from the HTTP method. */
export const withSafeTransportRetries = async (operation, { signal, isRetryable }) => {
  const budget = trelioCallSignal(signal);
  const checkDeadline = () => trelioCallSignal(budget)?.throwIfAborted();
  for (let attempt = 0; ; attempt++) {
    checkDeadline();
    try {
      const result = await operation(budget, attempt);
      checkDeadline();
      return result;
    } catch (error) {
      checkDeadline();
      if (attempt === 2 || !isRetryable(error)) throw error;
      try { await delay(200 * (attempt + 1), undefined, { signal: budget }); }
      catch (waitError) { checkDeadline(); throw waitError; }
    }
  }
};
