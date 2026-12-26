import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  assertRuntimeHookBudget, buildPrivateAclWorkerScript, createPrivateAclWorker, privateProcessOptions,
  runtimeHookSignal, scopedPrivateAclWorker, withRuntimeHookPrivateSession, withRuntimeHookStage, withPrivateProcessSession,
  windowsPrivateWorkerOptions, TrelioCallTimeoutError, withTrelioCallBudget, withSafeTransportRetries,
} from "../host-runtime/scripts/trelio-hook-private-session.mjs";
import { RUNTIME_HOOK_EXECUTION_TIMEOUT_MILLISECONDS } from "../host-runtime/scripts/trelio-runtime-session-limits.mjs";
import {
  hardenWindowsPrivatePath, resolveWindowsPowerShellExecutable, WINDOWS_PRIVATE_ACL_SCRIPT,
  protectWindowsBridgeSessionToken, unprotectWindowsBridgeSessionToken, buildWindowsBridgeDpapiInvocation,
} from "../host-runtime/scripts/trelio-workspace.mjs";

test("safe transport retries use the original budget and preserve cancellation during backoff", async () => {
  const controller = new AbortController();
  const cancelled = new Error("cancelled fixture");
  let attempts = 0;
  const pending = withTrelioCallBudget(signal => withSafeTransportRetries(async () => {
    attempts++;
    throw new Error("transient fixture");
  }, { signal, isRetryable: () => true }), { signal: controller.signal });
  await new Promise(resolve => setImmediate(resolve));
  controller.abort(cancelled);
  await assert.rejects(pending, error => error === cancelled);
  assert.equal(attempts, 1);
});

// This child only implements the value-free IPC protocol. It never starts
// PowerShell or reads a credential, and works on every supported CI platform.
const fixtureSource = `
const readline = require('node:readline');
const lines = readline.createInterface({ input: process.stdin });
console.log(JSON.stringify({ready: true}));
lines.on('line', line => {
  const [id, kind, path] = line.split('\\t');
  const request = {id, kind, path};
  const mode = Buffer.from(request.path, 'base64').toString('utf8');
  if (kind === 'claude-record' && mode === 'desktop-index') {
    // Exercise binary framing beyond the small value-free ACL reply budget.
    const value = Buffer.from('Ж'.repeat(512)).toString('base64');
    console.log(JSON.stringify({ id, ok: true, value }));
    return;
  }
  if (mode === 'stall') return;
  if (mode === 'phase-stall') {
    console.log(JSON.stringify({id: request.id, phase: 'dacl_verify'}));
    return;
  }
  if (mode === 'invalid-phase') {
    console.log(JSON.stringify({id: request.id, phase: 'private-user-path-or-secret'}));
    return;
  }
  if (mode === 'invalid') { console.log('not-json'); return; }
  if (mode === 'exit') { process.exit(1); return; }
  console.log(JSON.stringify({ id: request.id, ok: mode !== 'deny' }));
});
`;
const fixtureSpawner = (state) => (executable, args, options) => {
  state.starts++;
  assert.equal(options.shell, false);
  assert.equal(options.windowsHide, true);
  assert.deepEqual(options.stdio, ["pipe", "pipe", "ignore"]);
  assert.equal(args[args.length - 2], "-EncodedCommand");
  const child = spawn(process.execPath, ["-e", fixtureSource], options);
  state.children.push(child);
  return child;
};
const fixtureOptions = (state) => ({
  executable: "synthetic-powershell", aclScript: "# fixed synthetic ACL implementation",
  spawnProcess: fixtureSpawner(state),
});
const assertStopped = async (state) => {
  for (const child of state.children) {
    if (child.exitCode === null && child.signalCode === null) {
      await new Promise((resolve) => child.once("close", resolve));
    }
    assert.ok(child.exitCode !== null || child.signalCode !== null);
  }
};

test("Claude index uses a separate read operation and requires a bounded byte reply", async () => {
  const state = { starts: 0, children: [] };
  const worker = createPrivateAclWorker(fixtureOptions(state));
  try {
    const bytes = await worker.readClaudeRecord("desktop-index");
    assert.equal(bytes.toString(), "Ж".repeat(512));
    await assert.rejects(worker.readClaudeRecord("value-free"), {
      code: "TRELIO_RUNTIME_HOOK_FAILED", diagnosticCode: "TRELIO_WINDOWS_PRIVATE_PROCESS_PROTOCOL_INVALID",
    });
  } finally {
    await worker.close();
  }
  await assertStopped(state);
});

test("MCP deadline cancels and reaps the real private helper", async () => {
  const state = { starts: 0, children: [] };
  let worker;
  await assert.rejects(withTrelioCallBudget(async () => {
    worker = createPrivateAclWorker(fixtureOptions(state));
    await worker.harden("stall", "file");
  }, { timeoutMs: 150 }), TrelioCallTimeoutError);
  await worker.close();
  await assertStopped(state);
  assert.equal(state.starts, 1);
});

test("one hook reuses one ACL process but verifies every path, and closes it before returning", async () => {
  const state = { starts: 0, children: [] };
  await withRuntimeHookPrivateSession(60_000, async () => {
    const first = scopedPrivateAclWorker(fixtureOptions(state));
    for (let index = 0; index < 20; index++) {
      const worker = scopedPrivateAclWorker(fixtureOptions(state));
      assert.equal(worker, first);
      await worker.harden("synthetic path Ж ' $()", index % 2 ? "file" : "directory");
    }
    // Even a previously successful path must still reach the child. An error
    // on that same transport is rejected, not hidden by a cached ACL result.
    await assert.rejects(first.harden("deny", "file"), error => {
      assert.match(error.message, /Windows не подтвердил/u);
      assert.equal(error.diagnosticCode, "TRELIO_WINDOWS_PRIVATE_ACL_FAILED");
      return true;
    });
  });
  assert.equal(state.starts, 1);
  await assertStopped(state);
  await withRuntimeHookPrivateSession(60_000, async () => {
    await scopedPrivateAclWorker(fixtureOptions(state)).harden("new-hook", "file");
  });
  assert.equal(state.starts, 2);
  await assertStopped(state);
});

test("hook-wide deadline cancels a stalled ACL child and leaves the next hook usable", async () => {
  const state = { starts: 0, children: [] };
  await withRuntimeHookPrivateSession(100, async () => {
    await assert.rejects(
      scopedPrivateAclWorker(fixtureOptions(state)).harden("stall", "directory"),
      { code: "TRELIO_RUNTIME_HOOK_FAILED" },
    );
    assert.throws(assertRuntimeHookBudget, { code: "TRELIO_RUNTIME_HOOK_FAILED" });
  });
  await assertStopped(state);
  await withRuntimeHookPrivateSession(60_000, async () => {
    await scopedPrivateAclWorker(fixtureOptions(state)).harden("retry", "file");
  });
  await assertStopped(state);
});

test("an exhausted startup budget rejects private work before any helper starts", async () => {
  const state = { starts: 0, children: [] };
  await withRuntimeHookPrivateSession(0, async () => {
    assert.throws(() => scopedPrivateAclWorker(fixtureOptions(state)),
      { code: "TRELIO_RUNTIME_HOOK_FAILED", diagnosticCode: "TRELIO_RUNTIME_HOOK_DEADLINE_EXCEEDED" });
  });
  assert.equal(state.starts, 0);
});

test("an aborted HTTP-like rejection retains the deadline and active stage", async () => {
  await withRuntimeHookPrivateSession(20, async () => {
    await assert.rejects(withRuntimeHookStage("runtime_registration", () => new Promise((_resolve, reject) => {
      runtimeHookSignal().addEventListener("abort", () => reject(new Error("synthetic transport abort")), { once: true });
      // AbortSignal.timeout is unref-ed; this fixture keeps the loop alive.
      setTimeout(() => reject(new Error("fixture did not abort")), 50);
    })), error => {
      assert.equal(error.diagnosticCode, "TRELIO_RUNTIME_HOOK_DEADLINE_EXCEEDED");
      assert.equal(error.details.hookStage, "runtime_registration");
      assert.doesNotMatch(error.message, /synthetic transport/u);
      return true;
    });
  });
});

test("a single ACL request has its own bound and cannot silently respawn after failure", async () => {
  const state = { starts: 0, children: [] };
  const worker = createPrivateAclWorker({ ...fixtureOptions(state), requestTimeoutMilliseconds: 100 });
  try {
    await assert.rejects(worker.harden("stall", "directory"));
    await assert.rejects(worker.harden("retry", "directory"));
    assert.equal(state.starts, 1);
  } finally { await worker.close(); }
  await assertStopped(state);
});

for (const mode of ["invalid", "invalid-phase", "exit"]) {
  test(`ACL worker ${mode} response is a failure with no child output disclosure`, async () => {
    const state = { starts: 0, children: [] };
    const worker = createPrivateAclWorker(fixtureOptions(state));
    try {
      await assert.rejects(worker.harden(mode, "file"), (error) => {
        assert.equal(error.stdout, undefined);
        assert.equal(error.stderr, undefined);
        assert.equal(error.diagnosticCode, mode === "exit"
          ? "TRELIO_WINDOWS_PRIVATE_PROCESS_EXITED" : "TRELIO_WINDOWS_PRIVATE_PROCESS_PROTOCOL_INVALID");
        if (mode === "exit") assert.equal(error.details.exitCode, 1);
        assert.doesNotMatch(error.message, /not-json|synthetic-powershell|private-user-path-or-secret/u);
        return true;
      });
    } finally { await worker.close(); }
    await assertStopped(state);
  });
}

for (const timeoutKind of ["hook", "private_process"]) {
  test(`ACL ${timeoutKind} timeout reports the waiting operation without disclosing the path`, async () => {
    const state = { starts: 0, children: [] };
    await withRuntimeHookPrivateSession(timeoutKind === "hook" ? 1_500 : 5_000, async () => {
      const worker = scopedPrivateAclWorker({
        ...fixtureOptions(state), requestTimeoutMilliseconds: timeoutKind === "hook" ? 5_000 : 1_500,
      });
      await assert.rejects(withRuntimeHookStage("runtime_state_read", () => worker.harden("phase-stall", "file")), (error) => {
        assert.equal(error.code, "TRELIO_RUNTIME_HOOK_FAILED");
        assert.equal(error.hookStage, "runtime_state_read");
        assert.equal(error.operation, "windows_acl.dacl_verify");
        assert.equal(error.timeoutKind, timeoutKind);
        assert.equal(error.diagnosticCode, timeoutKind === "hook"
          ? "TRELIO_RUNTIME_HOOK_DEADLINE_EXCEEDED" : "TRELIO_WINDOWS_PRIVATE_PROCESS_REQUEST_TIMEOUT");
        assert.match(error.message, /stage=runtime_state_read/u);
        assert.doesNotMatch(error.message, /phase-stall/u);
        return true;
      });
    });
    await assertStopped(state);
  });
}

test("private subprocesses receive both a local timeout and the exact non-sliding hook signal", async () => {
  assert.equal(runtimeHookSignal(), undefined);
  assert.equal(privateProcessOptions().timeout, 30_000);
  await withRuntimeHookPrivateSession(60_000, async () => {
    const signal = runtimeHookSignal();
    assert.equal(privateProcessOptions().signal, signal);
    assert.equal(privateProcessOptions().signal, signal);
  });
  assert.equal(runtimeHookSignal(), undefined);
});

test("Windows hook ACL transport executes the original owner-only verification for special paths", {
  skip: process.platform !== "win32",
}, async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "trelio-hook-acl-worker-"));
  const directory = path.join(root, "spaces Ж ' $() ; [path]");
  const file = path.join(directory, "private.json");
  try {
    await mkdir(directory);
    await writeFile(file, "{}\n");
    await withRuntimeHookPrivateSession(RUNTIME_HOOK_EXECUTION_TIMEOUT_MILLISECONDS.SessionStart, async () => {
      // Repeated calls are real descriptor checks inside the same process.
      await hardenWindowsPrivatePath(directory, "directory");
      await hardenWindowsPrivatePath(file, "file");
      await hardenWindowsPrivatePath(file, "file");
    });
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("Windows ACL verification works when the PowerShell account-name adapter is unavailable", {
  skip: process.platform !== "win32",
}, async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "trelio-hook-acl-sid-"));
  const file = path.join(root, "private.json");
  // Replace only PowerShell's name-resolving convenience property. Real SID
  // identity, descriptor writes and GetAccessRules remain native Windows calls.
  // The old verifier touches this getter; direct SID verification must not.
  const guard = `
$script:accountLookupCount = 0
foreach ($typeName in @("System.Security.AccessControl.FileSecurity", "System.Security.AccessControl.DirectorySecurity")) {
  Update-TypeData -TypeName $typeName -MemberType ScriptProperty -MemberName Access -Force -Value {
    $script:accountLookupCount++
    throw "Synthetic unavailable account-name resolver"
  }
}
`;
  const worker = createPrivateAclWorker({
    executable: resolveWindowsPowerShellExecutable(),
    aclScript: WINDOWS_PRIVATE_ACL_SCRIPT
      + '\nif ($script:accountLookupCount -ne 0) { throw "Account-name lookup was used" }',
    spawnProcess: (program, args, options) => {
      // Test-only type adapter registration precedes the production worker's
      // disabled module autoload. The ACL operation itself uses only .NET.
      const script = Buffer.from(args.at(-1), "base64").toString("utf16le");
      return spawn(program, [...args.slice(0, -1), Buffer.from(guard + script, "utf16le").toString("base64")], options);
    },
  });
  try {
    await writeFile(file, "{}\n");
    await worker.harden(root, "directory");
    await worker.harden(file, "file");
    await worker.harden(file, "file");
  } finally {
    await worker.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("ACL requests wait for readiness, with a separate startup diagnostic and unchanged deadline", async () => {
  for (const ready of [false, true]) {
    const children = [];
    let receivedBytes = 0;
    const worker = createPrivateAclWorker({
      // The ready branch tests the REQUEST timeout, not cold Node startup.
      // Give a healthy process the production startup allowance. Shorten
      // only the intentionally stalled stage, before or after readiness.
      executable: "fixture", aclScript: "", requestTimeoutMilliseconds: 250,
      ...(ready ? {} : { startupTimeoutMilliseconds: 250 }),
      spawnProcess: (_program, _args, options) => {
        const child = spawn(process.execPath, ["-e", `
          process.stdin.resume();
          ${ready ? "console.log(JSON.stringify({ready:true}));" : ""}
        `], options);
        // Observe stdin writes in the parent without recording path bytes.
        const write = child.stdin.write.bind(child.stdin);
        child.stdin.write = (chunk, ...args) => { receivedBytes += chunk.length; return write(chunk, ...args); };
        children.push(child);
        return child;
      },
    });
    try {
      await assert.rejects(worker.harden("synthetic", "file"), (error) => {
        if (!ready) {
          assert.equal(error.operation, "windows_acl.worker_startup");
          assert.equal(error.timeoutKind, "private_process");
          assert.equal(error.diagnosticCode, "TRELIO_WINDOWS_PRIVATE_PROCESS_START_TIMEOUT");
          assert.equal(receivedBytes, 0);
        } else {
          assert.ok(receivedBytes > 0);
          assert.equal(error.operation, "windows_acl.request_dispatch");
          assert.equal(error.diagnosticCode, "TRELIO_WINDOWS_PRIVATE_PROCESS_REQUEST_TIMEOUT");
        }
        return true;
      });
    } finally { await worker.close(); }
    await assertStopped({children});
  }
});

test("Windows ACL helper owns raw UTF-8 pipes without console wrappers or module cmdlets", {
  skip: process.platform !== "win32",
}, async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "trelio-acl-raw-pipe-"));
  const file = path.join(root, "unicode Ж ' $() [file].json");
  // Fault injection before the actual production helper: a host may replace
  // Console.In/Out, while cmdlet/module discovery is an unrelated dependency.
  // The old worker calls New-Object before its first phase and times out here.
  // Raw pipes and direct .NET ACL operations must remain independent of both.
  const guard = `
[Console]::SetIn([System.IO.StringReader]::new(""))
[Console]::SetOut([System.IO.TextWriter]::Null)
function New-Object { [System.Threading.Thread]::Sleep(60000) }
function ConvertFrom-Json { throw "Unexpected JSON cmdlet dependency" }
function ConvertTo-Json { throw "Unexpected JSON cmdlet dependency" }
function Where-Object { throw "Unexpected pipeline dependency" }
function Remove-Item { throw "Unexpected provider dependency" }
`;
  const worker = createPrivateAclWorker({
    executable: resolveWindowsPowerShellExecutable(), aclScript: WINDOWS_PRIVATE_ACL_SCRIPT,
    spawnProcess: (program, args, options) => {
      const script = Buffer.from(args.at(-1), "base64").toString("utf16le");
      return spawn(program, [...args.slice(0,-1), Buffer.from(guard + script, "utf16le").toString("base64")], options);
    },
  });
  try {
    await writeFile(file, "{}\n");
    await worker.harden(root, "directory");
    await worker.harden(file, "file");
    // Each path still gets fresh native verification, even with no cmdlets.
    await worker.harden(file, "file");
  } finally {
    await worker.close();
    await rm(root, {recursive: true, force: true});
  }
});

test("ACL wire script does not change console encoding or invoke module discovery", () => {
  const script = buildPrivateAclWorkerScript(WINDOWS_PRIVATE_ACL_SCRIPT);
  assert.doesNotMatch(script, /Console\]::(?:InputEncoding|OutputEncoding|ReadLine|WriteLine)|New-Object|ConvertFrom-Json|ConvertTo-Json|Where-Object|Remove-Item/u);
});

test("a slow but healthy startup does not consume the operation timeout or spawn a second worker", async () => {
  let starts = 0;
  const children = [];
  const worker = createPrivateAclWorker({ executable: "fixture", aclScript: "",
    // Readiness takes twice the request budget by design. Give the real
    // Node process its normal startup budget on a loaded runner.
    requestTimeoutMilliseconds: 200,
    spawnProcess: (_program, _args, options) => {
      starts++;
      const child = spawn(process.execPath, ["-e", `
        const rl=require('node:readline').createInterface({input:process.stdin});
        setTimeout(()=>console.log(JSON.stringify({ready:true})), 400);
        rl.on('line',line=> {
          const [id,kind,entropy,value]=line.split('\\t');
          console.log(JSON.stringify(kind==='file'?{id,ok:true}:{id,ok:true,value}));
        });
      `], options);
      children.push(child); return child;
    },
  });
  try {
    await worker.harden("synthetic", "file");
    const input = Buffer.from("synthetic-private-value");
    const output = await worker.dpapi("protect", Buffer.alloc(32, 1), input);
    assert.deepEqual(output, input); output.fill(0);
    assert.equal(starts, 1);
  } finally { await worker.close(); }
  await assertStopped({children});
});

test("the global deadline still bounds slow startup plus successful progress", async () => {
  const children = [];
  await withRuntimeHookPrivateSession(450, async () => {
    const worker = scopedPrivateAclWorker({ executable: "fixture", aclScript: "",
      startupTimeoutMilliseconds: 2_000, requestTimeoutMilliseconds: 2_000,
      spawnProcess: (_program, _args, options) => {
        const child = spawn(process.execPath, ["-e", `
          setTimeout(()=>console.log(JSON.stringify({ready:true})), 100);
          require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
            const [id]=line.split('\\t');
            setTimeout(()=>console.log(JSON.stringify({id,phase:'identity'})),100);
          });
        `], options); children.push(child); return child;
      },
    });
    await assert.rejects(worker.harden("synthetic", "file"), error => {
      assert.equal(error.timeoutKind, "hook"); return true;
    });
  });
  await assertStopped({children});
});

for (const response of ['bad-json-with-synthetic-secret', '{"id":"1","ok":false,"value":"c2VjcmV0"}', '{"id":"1","ok":true,"value":"@@@"}']) {
  test("invalid DPAPI response is rejected without disclosing plaintext: " + response.slice(0, 12), async () => {
    const worker = createPrivateAclWorker({ executable:"fixture", aclScript:"", spawnProcess: (_program,_args,options) =>
      spawn(process.execPath, ["-e", `console.log(JSON.stringify({ready:true}));process.stdin.once('data',()=>console.log(${JSON.stringify(response)}))`], options) });
    try {
      await assert.rejects(worker.dpapi("unprotect",Buffer.alloc(32,1),Buffer.from("synthetic")), error => {
        assert.doesNotMatch(JSON.stringify(error) + error.message, /synthetic-secret|c2VjcmV0|@@@/u);
        assert.equal(error.stdout,undefined); assert.equal(error.stderr,undefined); return true;
      });
    } finally { await worker.close(); }
  });
}

test("Windows production native worker shares ACL and legacy-compatible DPAPI under the PreToolUse deadline", {
  skip: process.platform !== "win32",
}, async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "trelio-slow-private-worker-"));
  const value = "synthetic-token-Ж-test";
  const origin = "https://fixture.invalid";
  const runLegacy = async (mode,input) => {
    const invocation=buildWindowsBridgeDpapiInvocation(origin,mode);
    return new Promise((resolve,reject)=>{
      const child=spawn(invocation.executable,invocation.args,{shell:false,windowsHide:true,
        env:{...process.env,...invocation.environment},stdio:['pipe','pipe','ignore']});
      let output='';
      // This reference implementation starts PowerShell and loads the CLR.
      // Its independent limit must not consume the native hook's deadline.
      const timer=setTimeout(()=>{child.kill();reject(Error('Synthetic legacy fixture timed out'));},60_000);
      child.stdout.on('data',chunk=>{output+=chunk;});
      child.once('error',error=>{clearTimeout(timer);reject(error);});
      child.once('close',code=>{clearTimeout(timer);code===0?resolve(output.trim()):reject(Error('Synthetic legacy fixture failed'));});
      child.stdin.end(input+'\n');
    });
  };
  const legacy = await runLegacy('protect',value);
  let currentCiphertext;
  let starts = 0;
  const children = [];
  try {
    await withRuntimeHookPrivateSession(RUNTIME_HOOK_EXECUTION_TIMEOUT_MILLISECONDS.PreToolUse, async () => {
      // Exercise the actual production executable, not the retired PowerShell
      // IPC implementation with an artificial 13-second sleep. That old setup
      // mixed host CLR startup/ACL name resolution with the transport deadline
      // and could exhaust 22 seconds before reaching DPAPI. Delayed readiness
      // and the non-sliding global budget are independently covered above on
      // every OS; compatibility below still uses REAL legacy CurrentUser DPAPI
      // on both sides of the current native implementation.
      const nativeOptions = windowsPrivateWorkerOptions();
      const worker = scopedPrivateAclWorker({ ...nativeOptions,
        spawnProcess: (program,args,options) => {
          starts++;
          assert.equal(program, nativeOptions.executable);
          assert.deepEqual(args, []);
          assert.equal(options.shell, false);
          const child = spawn(program, args, options);
          children.push(child);
          return child;
        } });
      await hardenWindowsPrivatePath(root,"directory");
      assert.equal(await unprotectWindowsBridgeSessionToken(origin,legacy),value);
      const ciphertext = await protectWindowsBridgeSessionToken(origin,value);
      currentCiphertext=ciphertext;
      assert.equal(await unprotectWindowsBridgeSessionToken(origin,ciphertext),value);
      await hardenWindowsPrivatePath(root,"directory");
      assert.equal(worker,scopedPrivateAclWorker({}));
      assert.equal(starts,1);
    });
    assert.equal(await runLegacy('unprotect',currentCiphertext),value);
  } finally {
    await assertStopped({ children });
    await rm(root,{recursive:true,force:true});
  }
});


test("standalone invocation reuses and reaps one worker without sharing it with the next invocation", async () => {
  const state = { starts: 0, children: [] };
  for (let index = 0; index < 2; index++) {
    await withPrivateProcessSession(async () => {
      const worker = scopedPrivateAclWorker(fixtureOptions(state));
      await worker.harden("synthetic", "file");
      await withPrivateProcessSession(async () => {
        assert.equal(scopedPrivateAclWorker(fixtureOptions(state)), worker);
        await worker.harden("synthetic", "file");
      });
    });
    assert.equal(state.starts, index + 1);
    await assertStopped(state);
  }
});

test("DPAPI operation timeout retains its stage and rejects reuse without leaking input", async () => {
  const children = [];
  const worker = createPrivateAclWorker({ executable: "fixture", aclScript: "",
    requestTimeoutMilliseconds: 200,
    spawnProcess: (_program, _args, options) => {
      const child = spawn(process.execPath, ["-e",
        "console.log(JSON.stringify({ready:true}));process.stdin.resume()"], options);
      children.push(child); return child;
    },
  });
  try {
    await assert.rejects(withRuntimeHookStage("bridge_credentials", () =>
      worker.dpapi("unprotect", Buffer.alloc(32, 1), Buffer.from("synthetic-private-input"))), error => {
      assert.equal(error.hookStage, "bridge_credentials");
      assert.equal(error.operation, "windows_dpapi.unprotect");
      assert.equal(error.timeoutKind, "private_process");
      assert.doesNotMatch(error.message, /synthetic-private-input/u);
      return true;
    });
    await assert.rejects(worker.harden("another-operation", "file"));
    assert.equal(children.length, 1);
  } finally { await worker.close(); }
  await assertStopped({ children });
});

test("private worker spawn failure preserves only closed errno and never respawns", async () => {
  let starts = 0;
  const worker = createPrivateAclWorker({ executable: "fixture", args: [],
    spawnProcess: () => {
      starts++;
      throw Object.assign(new Error("PRIVATE_CANARY"), { code: "ENOENT", path: "PRIVATE_CANARY" });
    },
  });
  try {
    for (let attempt = 0; attempt < 2; attempt++) {
      await assert.rejects(worker.harden("PRIVATE_CANARY", "file"), error => {
        assert.equal(error.code, "TRELIO_RUNTIME_HOOK_FAILED");
        assert.equal(error.diagnosticCode, "TRELIO_WINDOWS_PRIVATE_PROCESS_START_FAILED");
        assert.equal(error.details.causeCode, "ENOENT");
        assert.equal(error.details.operation, "windows_acl.worker_startup");
        assert.doesNotMatch(JSON.stringify(error) + error.message, /PRIVATE_CANARY/u);
        return true;
      });
    }
    assert.equal(starts, 1);
  } finally { await worker.close(); }
});

test("DPAPI denial is distinct from malformed transport and does not expose the input", async () => {
  const worker = createPrivateAclWorker({ executable: "fixture", args: [],
    spawnProcess: (_program, _args, options) => spawn(process.execPath, ["-e",
      "console.log(JSON.stringify({ready:true}));process.stdin.once('data',()=>console.log(JSON.stringify({id:'1',ok:false})))"], options),
  });
  try {
    await assert.rejects(worker.dpapi("unprotect", Buffer.alloc(32, 1), Buffer.from("PRIVATE_CANARY")), error => {
      assert.equal(error.diagnosticCode, "TRELIO_WINDOWS_PRIVATE_DPAPI_FAILED");
      assert.equal(error.details.operation, "windows_dpapi.unprotect");
      assert.doesNotMatch(JSON.stringify(error) + error.message, /PRIVATE_CANARY/u);
      return true;
    });
  } finally { await worker.close(); }
});
