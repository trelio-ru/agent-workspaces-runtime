import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';

const macObserver = `
import AppKit
import Foundation

func report(_ pid: pid_t) {
    FileHandle.standardOutput.write(Data("\\(pid)\\n".utf8))
}
let workspace = NSWorkspace.shared
let subscription = workspace.notificationCenter.addObserver(
    forName: NSWorkspace.didActivateApplicationNotification, object: nil, queue: nil
) { notification in
    if let app = notification.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication {
        report(app.processIdentifier)
    }
}
report(workspace.frontmostApplication?.processIdentifier ?? 0)
RunLoop.main.run()
`;

const windowsObserver = `
$ErrorActionPreference = 'Stop'
$PSModuleAutoLoadingPreference = 'None'
Microsoft.PowerShell.Core\\Import-Module -Name ([IO.Path]::Combine($PSHOME, 'Modules', 'Microsoft.PowerShell.Utility', 'Microsoft.PowerShell.Utility.psd1'))
Add-Type -TypeDefinition @'
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Threading;

public static class TrelioForegroundObserver {
    private delegate void WinEvent(IntPtr hook, uint ev, IntPtr hwnd, int obj, int child, uint thread, uint time);
    [StructLayout(LayoutKind.Sequential)]
    private struct Message {
        public IntPtr hwnd;
        public uint message;
        public UIntPtr wParam;
        public IntPtr lParam;
        public uint time;
        public int x, y;
        public uint reserved;
    }
    [DllImport("user32.dll")] private static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
    [DllImport("user32.dll")] private static extern IntPtr SetWinEventHook(uint min, uint max, IntPtr module, WinEvent callback, uint pid, uint tid, uint flags);
    [DllImport("user32.dll")] private static extern bool PeekMessage(out Message msg, IntPtr hwnd, uint min, uint max, uint remove);
    private static string Classify(uint pid) {
        if (pid == 0) return "no_window";
        try {
            using (var process = Process.GetProcessById((int)pid)) {
                // A foreground event can outlive its process. Report only
                // fixed classes, never a program name, window title or path.
                switch (process.ProcessName.ToLowerInvariant()) {
                    case "chrome":
                    case "chromium":
                        return "chromium";
                    case "explorer":
                    case "shellexperiencehost":
                    case "startmenuexperiencehost":
                    case "searchhost":
                        return "desktop_shell";
                    case "trelio-private-process": return "launch_helper";
                    // The Windows hosted visual job can observe another
                    // foreground process during startup or manual handoff.
                    // Distinguish console, browser and OS dialog activity
                    // without changing which foreground events fail.
                    case "conhost":
                    case "openconsole":
                    case "windowsterminal":
                        return "native_console";
                    case "powershell":
                    case "pwsh":
                    case "cmd":
                    case "bash":
                        return "fixture_shell";
                    case "msedge":
                    case "msedgewebview2":
                        return "edge";
                    case "werfault":
                    case "werfaultsecure":
                    case "wermgr":
                        return "error_dialog";
                    case "consent":
                    case "credentialuibroker":
                    case "logonui":
                        return "system_prompt";
                    case "applicationframehost":
                    case "runtimebroker":
                    case "backgroundtaskhost":
                        return "windows_ui_host";
                    default: return "other";
                }
            }
        } catch (ArgumentException) { return "unavailable"; }
          catch (InvalidOperationException) { return "unavailable"; }
          catch (System.ComponentModel.Win32Exception) { return "unavailable"; }
    }
    private static void Report(IntPtr hwnd) {
        uint pid = 0;
        if (hwnd != IntPtr.Zero) GetWindowThreadProcessId(hwnd, out pid);
        Console.WriteLine("{0}:{1}", pid, Classify(pid));
        Console.Out.Flush();
    }
    public static void Run() {
        // An out-of-context event hook can see activation even if the native
        // window loses foreground again before the host's next command.
        WinEvent callback = (hook, ev, hwnd, obj, child, thread, time) => Report(hwnd);
        if (SetWinEventHook(3, 3, IntPtr.Zero, callback, 0, 0, 0) == IntPtr.Zero)
            throw new InvalidOperationException();
        Report(GetForegroundWindow());
        while (true) {
            Message msg;
            while (PeekMessage(out msg, IntPtr.Zero, 0, 0, 1)) {}
            GC.KeepAlive(callback);
            Thread.Sleep(10);
        }
    }
}
'@
[TrelioForegroundObserver]::Run()
`;

export async function observeVisualForeground(signal) {
  const windows = process.platform === 'win32';
  const executable = windows
    ? path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    : '/usr/bin/swift';
  const args = windows
    ? ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(windowsObserver, 'utf16le').toString('base64')]
    : ['-e', macObserver];
  const child = spawn(executable, args, { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
  // This testing helper observes native events only. Never send simulated input
  // or reactivate the previous app to make a foreground check pass.
  const stop = () => { if (child.exitCode === null && child.signalCode === null) child.kill(); };
  signal.addEventListener('abort', stop, { once: true });
  const lines = createInterface({ input: child.stdout });
  let baseline, baselineActor, changes = 0;
  const changedActors = new Set();
  const activated = new Set();
  const closed = new Promise(resolve => child.once('close', resolve));
  const started = new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', () => reject(new Error('Native foreground observer exited')));
    lines.on('line', line => {
      const event = windows
        ? /^(\d+):(no_window|chromium|desktop_shell|launch_helper|native_console|fixture_shell|edge|error_dialog|system_prompt|windows_ui_host|other|unavailable)$/u.exec(line)
        : /^(\d+)$/u.exec(line);
      if (!event) return;
      const pid = Number(event[1]);
      if (baseline === undefined) {
        baseline = pid;
        baselineActor = event[2];
        resolve();
      } else if (pid !== baseline) {
        changes++;
        activated.add(pid);
        if (event[2]) changedActors.add(event[2]);
      }
    });
  });
  try { await started; }
  catch (error) { stop(); throw error; }
  return {
    async assertActivated(pid) {
      // The OS notification can arrive after the extension's update response.
      // On Windows the host PID belongs to the launch helper. The runner owns
      // its desktop and the caller also verifies the exact Chromium window.
      assert.ok(Number.isInteger(pid) && pid > 0, 'owned Chromium must have a process ID');
      const observed = () => windows ? changedActors.has('chromium') : activated.has(pid);
      const deadline = Date.now() + 30_000;
      while (!observed() && Date.now() < deadline) await sleep(25, undefined, { signal });
      assert.ok(observed(), 'native foreground must corroborate the focused receipt for owned Chromium');
    },
    assertUnchanged(message) {
      assert.equal(child.exitCode === null && child.signalCode === null, true, 'native foreground observer is still running');
      // Every activation away from the initial PID still fails. The closed
      // categories explain which process took focus without ignoring desktop noise.
      assert.equal(changes, 0, windows && changes
        ? `${message} (initial=${baselineActor}, activated=${[...changedActors].sort().join(',')})`
        : message);
    },
    async close() { stop(); await closed; signal.removeEventListener('abort', stop); },
  };
}
