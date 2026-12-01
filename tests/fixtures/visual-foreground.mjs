import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { createInterface } from 'node:readline';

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
    [DllImport("user32.dll")] private static extern IntPtr DispatchMessage(ref Message msg);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern IntPtr CreateWindowEx(uint exStyle, string windowClass, string title, uint style,
        int x, int y, int width, int height, IntPtr parent, IntPtr menu, IntPtr instance, IntPtr param);
    [DllImport("user32.dll")] private static extern bool SetForegroundWindow(IntPtr hwnd);
    [DllImport("kernel32.dll")] private static extern uint GetCurrentProcessId();
    private static IntPtr OpenReferenceWindow() {
        // The isolated hosted desktop supplies no persistent foreground app.
        // Provide a known window before recording any browser operation. The
        // observer never activates or restores a window after this point.
        // WS_VISIBLE | WS_OVERLAPPEDWINDOW. A console launcher's SW_HIDE
        // startup flag cannot replace the first ShowWindow command this way.
        IntPtr reference = CreateWindowEx(0, "STATIC", "Trelio foreground fixture", 0x10cf0000,
            32, 32, 320, 120, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero);
        if (reference == IntPtr.Zero) throw new InvalidOperationException();
        if (GetForegroundWindow() != reference) SetForegroundWindow(reference);
        return reference;
    }
    private static string Classify(uint pid) {
        if (pid == 0) return "no_window";
        if (pid == GetCurrentProcessId()) return "foreground_fixture";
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
                        return "desktop_shell";
                    case "trelio-private-process": return "launch_helper";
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
    public static void Run(bool ownBaseline) {
        IntPtr reference = ownBaseline ? OpenReferenceWindow() : IntPtr.Zero;
        // An out-of-context event hook can see activation even if the native
        // window loses foreground again before the host's next command.
        WinEvent callback = (hook, ev, hwnd, obj, child, thread, time) => Report(hwnd);
        if (SetWinEventHook(3, 3, IntPtr.Zero, callback, 0, 0, 0) == IntPtr.Zero)
            throw new InvalidOperationException();
        IntPtr initial = GetForegroundWindow();
        if (ownBaseline && initial != reference) {
            Console.WriteLine("reference_not_foreground");
            return;
        }
        Report(initial);
        while (true) {
            Message msg;
            while (PeekMessage(out msg, IntPtr.Zero, 0, 0, 1)) {
                if (ownBaseline) DispatchMessage(ref msg);
            }
            GC.KeepAlive(callback);
            Thread.Sleep(10);
        }
    }
}
'@
[TrelioForegroundObserver]::Run($env:GITHUB_ACTIONS -ceq 'true')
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
  // The hosted Windows reference is owned by this fixture. After the baseline
  // is recorded, never send simulated input or reactivate any app.
  const stop = () => { if (child.exitCode === null && child.signalCode === null) child.kill(); };
  signal.addEventListener('abort', stop, { once: true });
  const lines = createInterface({ input: child.stdout });
  let baseline, baselineActor, changes = 0;
  const changedActors = new Set();
  const closed = new Promise(resolve => child.once('close', resolve));
  const started = new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', () => reject(new Error('Native foreground observer exited')));
    lines.on('line', line => {
      if (windows && line === 'reference_not_foreground') {
        reject(new Error('Hosted foreground reference window was not activated before observing Chromium'));
        return;
      }
      const event = windows
        ? /^(\d+):(no_window|foreground_fixture|chromium|desktop_shell|launch_helper|other|unavailable)$/u.exec(line)
        : /^(\d+)$/u.exec(line);
      if (!event) return;
      const pid = Number(event[1]);
      if (baseline === undefined) {
        baseline = pid;
        baselineActor = event[2];
        resolve();
      } else if (pid !== baseline) {
        changes++;
        if (event[2]) changedActors.add(event[2]);
      }
    });
  });
  try { await started; }
  catch (error) { stop(); throw error; }
  return {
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
