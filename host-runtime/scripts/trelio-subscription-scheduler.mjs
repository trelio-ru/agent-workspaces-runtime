/** One per-user timer for all subscriptions on an origin. The OS sees only
 * the stable loader, origin and bridge verb. Authentication, account selection,
 * filters and pending messages stay in the ordinary private bridge process. */
import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { isDirectModuleInvocation } from "./trelio-local-path.mjs";

const failure = (code = "SUBSCRIPTION_SCHEDULER_UNAVAILABLE") => Object.assign(new Error(code), { code });
const conflict = () => failure("SUBSCRIPTION_SCHEDULER_CONFLICT");

// Never propagate the child's command, stderr or an OS path into the skill
// result. A native failure is not a reason to replay a registration blindly.
const execute = (program, args, input = "") => new Promise((resolve, reject) => {
  const child = execFile(program, args, { shell: false, windowsHide: true, timeout: 60_000 },
    (error, output) => error ? reject(error) : resolve(output.trim()));
  child.stdin?.on("error", () => {}).end(input);
});

const xml = s => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
function launchAgent(label, argv) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>${label}</string>
<key>ProgramArguments</key><array>
${argv.map(arg => `<string>${xml(arg)}</string>`).join("\n")}
</array>
<key>StartInterval</key><integer>60</integer>
<key>ProcessType</key><string>Background</string>
</dict></plist>
`;
}

// A final one-shot match may unsubscribe from INSIDE the running job. bootout
// sends SIGTERM, so leave that job alone. The separate process group waits
// for launchd to report idle. It has no inherited bridge session or open pipes.
async function retireAfterExit(origin) {
  const child = spawn(process.execPath, [fileURLToPath(import.meta.url), "--retire", origin], {
    detached: true, stdio: "ignore", shell: false, env: { HOME: os.homedir() },
  });
  await new Promise((resolve, reject) => child.once("spawn", resolve).once("error", reject));
  child.unref();
}

async function macScheduler({ operation, label, argv, origin }, {
  home = os.homedir(), uid = process.getuid(), run = execute, retire = retireAfterExit,
  lock = async (file, task) => (await import("./trelio-runtime-session.mjs")).withRuntimeStateLock(file, task),
}) {
  const directory = path.join(home, "Library", "LaunchAgents");
  const file = path.join(directory, label + ".plist");
  const retiring = file + ".retiring";
  const domain = "gui/" + uid;
  const target = domain + "/" + label;
  const ctl = (...args) => run("/bin/launchctl", args);
  const read = name => fs.readFile(name, "utf8").catch(error => {
    if (error.code !== "ENOENT") throw error;
    return null;
  });
  const status = async () => {
    try {
      const report = await ctl("print", target);
      if (!report.split("\n").some(line => line.trim() === "path = " + file)) throw conflict();
      return /^\s*(?:pid = \d+|state = (?:running|spawn scheduled|starting))\s*$/mu.test(report) ? "busy" : "idle";
    } catch (error) {
      // launchctl print uses ESRCH or 113 (service not found). Permission
      // errors must never be mistaken for an invitation to replace a job.
      if (error.code === 3 || error.code === 113) return "absent";
      throw error;
    }
  };

  // Serialize the short claim transition, never the wait for an active pass.
  // A concurrent ensure restores the plist and thereby cancels pending removal
  // before the waiter can touch the newly registered service.
  return lock(path.join(home, "Library", "Caches", "to.fippo.subscriptions", label), async () => {
    const pending = await read(retiring);
    if (operation === "finish" && !pending) return;
    const current = await read(file);
    const old = current ?? pending;
    if (!old && operation !== "ensure") return;
    // The two executable paths can change after an app or plugin upgrade.
    // Nothing else may differ in a definition that this module can replace.
    if (old !== null && old.replace(/<array>\n<string>[^<]*<\/string>\n<string>[^<]*<\/string>/u,
      "<array>\n<string></string>\n<string></string>") !== launchAgent(label, ["", "", ...argv.slice(2)])) throw conflict();
    let state = await status();
    if (state !== "absent" && !old) throw conflict();
    if (operation !== "ensure") {
      if (state === "busy") {
        if (operation === "finish") return "wait";
        if (current) await fs.rename(file, retiring);
        await retire(origin);
        return;
      }
      if (state === "idle") await ctl("bootout", "--wait", target);
      if (current) await fs.unlink(file);
      if (pending) await fs.unlink(retiring);
      return;
    }
    const desired = launchAgent(label, argv);
    if (old !== desired && state !== "absent") {
      if (state === "busy") throw failure("SUBSCRIPTION_SCHEDULER_BUSY");
      await ctl("bootout", "--wait", target);
      state = "absent";
    }
    if (old !== desired) {
      await fs.mkdir(directory, { recursive: true, mode: 0o700 });
      const temp = file + "." + process.pid;
      await fs.writeFile(temp, desired, { flag: "wx", mode: 0o600 });
      try { await fs.rename(temp, file); }
      finally { await fs.rm(temp, { force: true }); }
      if (pending) await fs.unlink(retiring);
    } else if (pending) {
      await fs.rename(retiring, file);
    }
    if (state === "absent") {
      await ctl("bootstrap", domain, file);
      if (await status() === "absent") throw failure();
    }
  });
}

// Use the native scheduler COM API with an invariant script. Dynamic paths are
// UTF-8 JSON data on stdin, never PowerShell source. GetTask normalizes a SID to
// a local/domain account on some machines, so compare the translated SID.
const windowsScript = String.raw`
$ErrorActionPreference = 'Stop'
$PSModuleAutoLoadingPreference = 'None'
[Console]::InputEncoding = [Text.UTF8Encoding]::new($false)
Microsoft.PowerShell.Core\Import-Module -Name ([IO.Path]::Combine($PSHOME,'Modules\Microsoft.PowerShell.Utility\Microsoft.PowerShell.Utility.psd1'))
$p = [Console]::In.ReadToEnd() | ConvertFrom-Json
$sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$name = $p.label + '-' + $sid
$marker = "Fippo subscriptions v1 " + $name
$scheduler = New-Object -ComObject Schedule.Service
$scheduler.Connect()
$folder = $scheduler.GetFolder('\')
$existing = $null
try { $existing = $folder.GetTask($name) }
catch {
  $reason = $_.Exception
  while ($reason.InnerException) { $reason = $reason.InnerException }
  if ($reason.HResult -ne -2147024894) { throw }
}
function Confirm-Owner($task) {
  $d = $task.Definition
  $user = $d.Principal.UserId
  if ($user -notlike 'S-1-*') { $user = ([Security.Principal.NTAccount]::new($user)).Translate([Security.Principal.SecurityIdentifier]).Value }
  if ($user -ne $sid -or $d.RegistrationInfo.Description -cne $marker -or
      $d.Principal.LogonType -ne 3 -or $d.Principal.RunLevel -ne 0 -or
      $d.Actions.Count -ne 1 -or $d.Actions.Item(1).Path -ne $p.launcher -or
      !$d.Actions.Item(1).Arguments.EndsWith($p.suffix) -or
      $d.Triggers.Count -ne 1 -or $d.Triggers.Item(1).Type -ne 1 -or
      $d.Triggers.Item(1).Repetition.Interval -ne 'PT1M' -or
      $d.Settings.MultipleInstances -ne 2) { throw 'unexpected task' }
}
if ($existing) { Confirm-Owner $existing }
if ($p.operation -eq 'remove') {
  # Delete only the registration. Never call Stop on a running instance.
  if ($existing) { $folder.DeleteTask($name, 0) }
} else {
  if (!$existing -or $existing.Definition.Actions.Item(1).Arguments -cne $p.arguments) {
    $d = $scheduler.NewTask(0)
    $d.RegistrationInfo.Description = $marker
    $d.Principal.UserId = $sid
    $d.Principal.LogonType = 3  # InteractiveToken, no stored password
    $d.Principal.RunLevel = 0   # LeastPrivilege
    $d.Settings.MultipleInstances = 2  # IgnoreNew
    $d.Settings.ExecutionTimeLimit = 'PT0S'
    $d.Settings.DisallowStartIfOnBatteries = $false
    $d.Settings.StopIfGoingOnBatteries = $false
    $trigger = $d.Triggers.Create(1)
    $trigger.StartBoundary = [DateTime]::Now.AddMinutes(1).ToString('s',[Globalization.CultureInfo]::InvariantCulture)
    $trigger.Repetition.Interval = 'PT1M'
    $action = $d.Actions.Create(0)
    $action.Path = $p.launcher
    $action.Arguments = $p.arguments
    # Create and update are distinct. Preserve the ACL on a loader upgrade.
    if ($existing) { $null = $folder.RegisterTaskDefinition($name,$d,4,$sid,$null,3,$null) }
    else {
      $acl = 'D:(A;;GA;;;SY)(A;;GA;;;BA)(A;;GA;;;' + $sid + ')'
      $null = $folder.RegisterTaskDefinition($name,$d,2,$sid,$null,3,$acl)
    }
    $existing = $folder.GetTask($name)
    Confirm-Owner $existing
  }
  if (!$existing.Enabled -or !$existing.Definition.Triggers.Item(1).Enabled -or
      $existing.Definition.Actions.Item(1).Arguments -cne $p.arguments) { throw 'task not active' }
}
[Console]::Out.Write('ok')
`;

async function windowsScheduler({ operation, label, argv }, { systemRoot = process.env.SystemRoot, run = execute }) {
  // A console executable registered directly as an interactive task flashes a
  // window on each tick. The OS console host runs the exact Node command line
  // headlessly and stays attached for the duration of the drain (IgnoreNew).
  const system = path.win32.join(systemRoot, "System32");
  const launcher = path.win32.join(system, "conhost.exe");
  // Absolute Windows file paths and URL origins cannot contain a double quote
  // or end in a backslash. No shell parses metacharacters in the quoted argv.
  const quote = value => '"' + value + '"';
  const suffix = " " + argv.slice(2).map(quote).join(" ");
  const args = operation === "ensure" ? "--headless " + argv.slice(0, 2).map(quote).join(" ") + suffix : undefined;
  const result = await run(path.win32.join(system, "WindowsPowerShell", "v1.0", "powershell.exe"),
    ["-NoLogo", "-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(windowsScript, "utf16le").toString("base64")],
    JSON.stringify({ operation, label, launcher, arguments: args, suffix }));
  if (result !== "ok") throw failure();
}

async function schedule(operation, { origin, loaderPath }, dependencies) {
  try {
    const { platform = process.platform, node = process.execPath } = dependencies;
    const url = new URL(origin);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) throw failure();
    origin = url.origin;
    const label = "to.fippo.subscriptions." + createHash("sha256").update(origin).digest("hex");
    const argv = [node, loaderPath, "bridge", "subscription-drain", "--origin", origin];
    const spec = { operation, label, argv, origin };
    if (platform === "darwin") return await macScheduler(spec, dependencies);
    if (platform === "win32") return await windowsScheduler(spec, dependencies);
    throw failure("SUBSCRIPTION_SCHEDULER_UNSUPPORTED");
  } catch (error) {
    if (error.code?.startsWith?.("SUBSCRIPTION_SCHEDULER_")) throw error;
    throw failure();
  }
}

export async function ensureSubscriptionScheduler(options, dependencies = {}) {
  await schedule("ensure", options, dependencies);
}
export async function removeSubscriptionScheduler(options, dependencies = {}) {
  await schedule("remove", options, dependencies);
}

if (isDirectModuleInvocation(import.meta.url) && process.platform === "darwin" && process.argv[2] === "--retire") {
  while (await schedule("finish", { origin: process.argv[3] }, {}) === "wait") await delay(1000);
}
