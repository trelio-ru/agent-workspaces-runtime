// Windows UI Automation transport. This file deliberately targets the system
// .NET Framework compiler, so desktop users do not need a downloaded runtime.
// Field values are never read, logged, passed through argv or put on clipboard.
// Distributed only inside the independently signed host runtime package.
using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Security.Principal;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows;
using System.Windows.Automation;

internal sealed class Stop : Exception {
    internal readonly string Status;
    internal readonly string Reason;
    // Keep UIA identity and values inside the process. Only the kind of
    // ambiguous match is useful to the caller before a protected fill.
    internal readonly string Ambiguity;
    internal static Stop Ambiguous(string stage) { return new Stop("field_ambiguous", false, stage); }
    internal Stop(string reason, bool unavailable = false, string ambiguity = null) {
        Reason = reason; Status = unavailable ? "unavailable" : "failed"; Ambiguity = ambiguity;
    }
}
internal sealed class NativeLease : IDisposable {
    private readonly Mutex mutex;
    internal NativeLease() {
        // Local\ + SID restricts contention to this user's desktop session.
        // An abandoned mutex already belongs to this thread after WaitOne
        // throws, so a dead helper cannot leave a permanent filesystem lock.
        mutex = new Mutex(false, @"Local\TrelioSecretBrowser-" + WindowsIdentity.GetCurrent().User.Value);
        bool acquired;
        try { acquired = mutex.WaitOne(0); } catch (AbandonedMutexException) { acquired = true; }
        if (!acquired) { mutex.Dispose(); throw new Stop("browser_unavailable"); }
    }
    public void Dispose() { mutex.ReleaseMutex(); mutex.Dispose(); }
}
// Only the private bridge creates these plans from the granted locator.
// Coordinates select provider objects, never a desktop click or keystroke.
public sealed class ControlPlan {
    public int count { get; set; }
    public int width { get; set; }
    public int height { get; set; }
    public int[][] points { get; set; }
}
public sealed class Field {
    public ControlPlan controls { get; set; }
    public string fieldKey { get; set; }
    public string id { get; set; }
    public bool passwordInput { get; set; }
    public string accessibleName { get; set; }
}
public sealed class FrameTarget {
    public string targetOrigin { get; set; }
    public string targetUrlSha256 { get; set; }
}
public sealed class Step {
    public string targetOrigin { get; set; }
    public string targetUrlSha256 { get; set; }
    public Field[] fields { get; set; }
    public string activationId { get; set; }
    public string submitId { get; set; }
    public FrameTarget[] frames { get; set; }
}
public sealed class Request {
    public string command { get; set; }
    public string clientFamily { get; set; }
    public Step[] steps { get; set; }
    public Dictionary<string, string> values { get; set; }
}
internal static class Signature {
    // WinVerifyTrust validates the Authenticode chain, not just an unverified
    // certificate subject copied from the PE file. No UI, user certificate
    // prompt or signature-exception path is allowed.
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct FileInfo {
        public uint cbStruct;
        [MarshalAs(UnmanagedType.LPWStr)] public string path;
        public IntPtr handle;
        public IntPtr knownSubject;
    }
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct TrustData {
        public uint cbStruct;
        public IntPtr policy;
        public IntPtr sip;
        public uint uiChoice;
        public uint revocation;
        public uint unionChoice;
        public IntPtr file;
        public uint stateAction;
        public IntPtr state;
        public IntPtr url;
        public uint providerFlags;
        public uint uiContext;
    }
    [DllImport("wintrust.dll", ExactSpelling = true, CharSet = CharSet.Unicode)]
    private static extern int WinVerifyTrust(IntPtr hwnd, [In] ref Guid action, [In, Out] ref TrustData data);
    internal static bool Trusted(string file, string family) {
        FileInfo info = new FileInfo { cbStruct = (uint)Marshal.SizeOf(typeof(FileInfo)), path = file };
        IntPtr pointer = Marshal.AllocHGlobal(Marshal.SizeOf(typeof(FileInfo)));
        Marshal.StructureToPtr(info, pointer, false);
        var data = new TrustData {
            cbStruct = (uint)Marshal.SizeOf(typeof(TrustData)), uiChoice = 2,
            unionChoice = 1, file = pointer, stateAction = 1,
            // Cache-only chain retrieval avoids a secret operation depending on
            // certificate-network availability. OS trust is still mandatory.
            providerFlags = 0x1000
        };
        Guid action = new Guid("00AAC56B-CD44-11d0-8CC2-00C04FC295EE");
        try {
            if (WinVerifyTrust(new IntPtr(-1), ref action, ref data) != 0) return false;
            using (var certificate = new X509Certificate2(X509Certificate.CreateFromSignedFile(file))) {
                string publisher = certificate.GetNameInfo(X509NameType.SimpleName, false);
                string product = FileVersionInfo.GetVersionInfo(file).ProductName ?? "";
                if (family == "chrome") return publisher == "Google LLC" && product == "Google Chrome";
                return family == "codex"
                    ? new[] { "OpenAI OpCo, LLC", "OpenAI, L.L.C.", "OpenAI" }.Contains(publisher)
                        // Codex is also shipped as the unified ChatGPT app;
                        // the Authenticode publisher check still applies.
                        && new[] { "Codex", "OpenAI Codex", "ChatGPT" }.Contains(product)
                    : new[] { "Anthropic PBC", "Anthropic, PBC" }.Contains(publisher) && product == "Claude";
            }
        } catch { return false; }
        finally {
            data.stateAction = 2;
            WinVerifyTrust(new IntPtr(-1), ref action, ref data);
            Marshal.DestroyStructure(pointer, typeof(FileInfo));
            Marshal.FreeHGlobal(pointer);
        }
    }
}

internal sealed class Session {
    private readonly NativeLease lease;
    private readonly Process process;
    private readonly DateTime startedAt;
    private readonly AutomationElement window;
    private readonly AutomationElement container;
    private readonly Step[] steps;
    private AutomationElement rootDocument;
    private AutomationElement[] frameDocuments;
    private AutomationElement document;
    private AutomationElement[] targets;
    private AutomationElement button;
    private bool used;
    private delegate bool EnumWindowsCallback(IntPtr handle, IntPtr parameter);
    [DllImport("user32.dll")] private static extern bool EnumWindows(EnumWindowsCallback callback, IntPtr parameter);
    [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr handle);
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr handle, out uint processId);

    private static bool Equal(AutomationElement a, AutomationElement b) {
        return a != null && b != null && Automation.Compare(a, b);
    }
    private static bool IsDocument(AutomationElement element) { return element.Current.ControlType == ControlType.Document; }
    internal static string DocumentUrl(AutomationElement element) {
        object pattern;
        // Chromium exposes the top document URL via ValuePattern. Never query
        // this property for Edit controls, including username/password fields.
        return IsDocument(element) && element.TryGetCurrentPattern(ValuePattern.Pattern, out pattern)
            ? ((ValuePattern)pattern).Current.Value : null;
    }
    internal static bool Matches(string value, Step step) { return MatchesTarget(value, step.targetOrigin, step.targetUrlSha256); }
    private static bool MatchesTarget(string value, string targetOrigin, string targetUrlSha256) {
        Uri uri;
        if (value == null || !Uri.TryCreate(value, UriKind.Absolute, out uri)
            || uri.Scheme != "https" || uri.UserInfo.Length != 0
            || uri.GetLeftPart(UriPartial.Authority) != targetOrigin) return false;
        using (var hash = SHA256.Create()) {
            return BitConverter.ToString(hash.ComputeHash(Encoding.UTF8.GetBytes(value))).Replace("-", "").ToLowerInvariant()
                == targetUrlSha256;
        }
    }
    private static List<AutomationElement> Walk(AutomationElement root, bool stopAtDocuments) {
        var result = new List<AutomationElement>();
        var queue = new Queue<AutomationElement>();
        queue.Enqueue(root);
        var clock = Stopwatch.StartNew();
        var walker = TreeWalker.RawViewWalker;
        while (queue.Count > 0) {
            // UI Automation crosses process boundaries. Keep the node limit
            // and leave the enclosing field wait time to examine the result.
            if (queue.Count + result.Count > 12000 || clock.Elapsed.TotalSeconds > 30) throw new Stop("timeout");
            var current = queue.Dequeue();
            result.Add(current);
            if (stopAtDocuments && !Equal(current, root) && IsDocument(current)) continue;
            for (var child = walker.GetFirstChild(current); child != null; child = walker.GetNextSibling(child)) queue.Enqueue(child);
        }
        return result;
    }
    private static bool Belongs(AutomationElement child, AutomationElement ancestor) {
        var cursor = child;
        for (int i = 0; i < 128 && cursor != null; i++, cursor = TreeWalker.RawViewWalker.GetParent(cursor)) {
            if (Equal(cursor, ancestor)) return true;
        }
        return false;
    }
    private static List<AutomationElement> Documents(AutomationElement root) {
        return Walk(root, false).Where(element => {
            if (!IsDocument(element) || element.Current.IsOffscreen || element.Current.BoundingRectangle.IsEmpty) return false;
            if (DocumentUrl(element) == null) return false;
            var parent = TreeWalker.RawViewWalker.GetParent(element);
            for (int i = 0; i < 128 && parent != null; i++, parent = TreeWalker.RawViewWalker.GetParent(parent)) {
                string parentUrl = DocumentUrl(parent);
                if (parentUrl != null && (parentUrl.StartsWith("https://", StringComparison.Ordinal)
                    || parentUrl.StartsWith("http://", StringComparison.Ordinal))) return false;
            }
            return true;
        }).ToList();
    }
    private static bool MatchesField(AutomationElement element, Field field) {
        if (field.accessibleName != null) {
            // UIA Name is metadata of this exact edit control. Never inspect
            // ValuePattern.Value, nearby labels or field order to find it.
            return field.id == null && !field.passwordInput && element.Current.ControlType == ControlType.Edit
                && element.Current.Name.Normalize(NormalizationForm.FormC) == field.accessibleName;
        }
        // IsPassword is provider metadata, never ValuePattern.Current.Value.
        // A role locator must not be silently treated as a missing/empty id.
        return field.passwordInput
            ? field.id == null && element.Current.ControlType == ControlType.Edit && element.Current.IsPassword
            : field.id != null && element.Current.AutomationId == field.id;
    }
    private static AutomationElement Find(List<AutomationElement> nodes, AutomationElement doc, string id, bool isButton, bool passwordInput = false, string accessibleName = null) {
        var field = new Field { id = id, passwordInput = passwordInput, accessibleName = accessibleName };
        var candidates = nodes.Where(element => MatchesField(element, field) && Belongs(element, doc)).ToArray();
        if (candidates.Length == 0) throw new Stop("field_not_found");
        if (candidates.Length != 1) throw Stop.Ambiguous(isButton ? "button" : "field");
        return CheckedControl(candidates[0], doc, isButton);
    }
    private static AutomationElement CheckedControl(AutomationElement target, AutomationElement doc, bool isButton) {
        var state = target.Current;
        if (!state.IsEnabled || state.IsOffscreen || state.BoundingRectangle.IsEmpty
            || !state.BoundingRectangle.IntersectsWith(doc.Current.BoundingRectangle)) throw new Stop("field_not_found");
        object pattern;
        if (isButton) {
            if (state.ControlType != ControlType.Button) throw new Stop("field_selector_invalid");
            if (!target.TryGetCurrentPattern(InvokePattern.Pattern, out pattern)) throw new Stop("field_write_failed");
        } else {
            if (state.ControlType != ControlType.Edit) throw new Stop("field_selector_invalid");
            if (!target.TryGetCurrentPattern(ValuePattern.Pattern, out pattern)
                || ((ValuePattern)pattern).Current.IsReadOnly) throw new Stop("field_write_failed");
        }
        return target;
    }
    private static AutomationElement BoundDocument(AutomationElement root, Step step, out AutomationElement[] path) {
        var frames = step.frames ?? new FrameTarget[0];
        if (frames.Length > 4) throw new Stop("adapter_error");
        var visited = new List<AutomationElement> { root };
        var current = root;
        foreach (var target in frames) {
            if (target.targetOrigin != step.targetOrigin) throw new Stop("target_origin_changed");
            // Resolve one explicitly bound immediate child at a time. A frame
            // with a matching field but a different URL never participates.
            var children = Walk(current, true).Where(node => !Equal(node, current) && IsDocument(node)).ToArray();
            var exact = children.Where(node => MatchesTarget(DocumentUrl(node), target.targetOrigin, target.targetUrlSha256)).ToArray();
            if (exact.Length > 1) throw Stop.Ambiguous("frame");
            if (exact.Length == 0) {
                if (children.Length == 0 || children.All(node => DocumentUrl(node) == null || DocumentUrl(node) == "about:blank"))
                    throw new Stop("field_not_found");
                throw new Stop("target_url_changed");
            }
            var next = exact[0];
            if (next.Current.IsOffscreen || next.Current.BoundingRectangle.IsEmpty || !Belongs(next, current)
                || visited.Any(previous => Equal(previous, next))) throw new Stop("target_url_changed");
            visited.Add(next); current = next;
        }
        path = visited.ToArray(); return current;
    }
    private static void CheckBoundDocument(AutomationElement root, AutomationElement leaf, AutomationElement[] pinned, Step step) {
        if (!Matches(DocumentUrl(root), step)) throw new Stop("target_url_changed");
        AutomationElement[] path;
        var current = BoundDocument(root, step, out path);
        if (!Equal(current, leaf) || path.Length != pinned.Length || !path.Zip(pinned, Equal).All(equal => equal))
            throw new Stop("target_url_changed");
    }
    private static AutomationElement PreparedDocument(AutomationElement root, Step step, out AutomationElement[] path) {
        var clock = Stopwatch.StartNew();
        while (clock.Elapsed.TotalSeconds < 45) {
            try { return BoundDocument(root, step, out path); }
            catch (Stop error) { if (error.Reason != "field_not_found") throw; Thread.Sleep(100); }
        }
        throw new Stop("field_not_found");
    }
    private static AutomationElement[] ObservedControls(List<AutomationElement> nodes, AutomationElement doc, ControlPlan plan) {
        var page = doc.Current.BoundingRectangle;
        var candidates = nodes.Where(e => e.Current.ControlType == ControlType.Edit && !e.Current.IsOffscreen && Belongs(e, doc))
            .Select(e => new { Edit = e, Box = e.Current.BoundingRectangle })
            .Where(c => !c.Box.IsEmpty && page.Contains(c.Box.X + c.Box.Width / 2, c.Box.Y + c.Box.Height / 2)).ToArray();
        if (plan.points != null) {
            double sx = page.Width / plan.width, sy = page.Height / plan.height;
            if (Math.Abs(sx - sy) * Math.Min(plan.width, plan.height) > 2) throw new Stop("field_selector_invalid");
            return plan.points.Select(point => {
                double x = page.X + sx * point[0], y = page.Y + sy * point[1];
                var hits = candidates.Where(c => c.Box.Contains(x, y)).ToArray();
                if (hits.Length > 1) throw Stop.Ambiguous("field");
                if (hits.Length != 1 || Math.Abs(hits[0].Box.X + hits[0].Box.Width / 2 - x) > Math.Max(2, sx)
                    || Math.Abs(hits[0].Box.Y + hits[0].Box.Height / 2 - y) > Math.Max(2, sy)) throw new Stop("field_selector_invalid");
                return CheckedControl(hits[0].Edit, doc, false);
            }).ToArray();
        }
        if (candidates.Length > plan.count) throw Stop.Ambiguous("field");
        var row = candidates.OrderBy(c => c.Box.Left).ToArray();
        if (row.Length != plan.count || row.Where((c, i) => c.Edit.Current.IsPassword != row[0].Edit.Current.IsPassword
            || Math.Abs(c.Box.Width - row[0].Box.Width) > 2 || Math.Abs(c.Box.Height - row[0].Box.Height) > 2
            || Math.Abs(c.Box.Top - row[0].Box.Top) > 2 || i > 0 && row[i - 1].Box.Right > c.Box.Left).Any())
            throw new Stop("field_selector_invalid");
        return row.Select(c => CheckedControl(c.Edit, doc, false)).ToArray();
    }
    private static AutomationElement[] Controls(AutomationElement doc, Step step, out AutomationElement button) {
        var nodes = Walk(doc, true);
        var result = step.fields.SelectMany(field => field.controls == null
            ? new[] { Find(nodes, doc, field.id, false, field.passwordInput, field.accessibleName) }
            : ObservedControls(nodes, doc, field.controls)).ToArray();
        if (result.Where((target, index) => result.Take(index).Any(previous => Equal(target, previous))).Any())
            throw Stop.Ambiguous("field");
        button = step.submitId == null ? null : Find(nodes, doc, step.submitId, true);
        return result;
    }
    private static AutomationElement[] PreparedControls(AutomationElement doc, Step step, out AutomationElement button) {
        var clock = Stopwatch.StartNew();
        bool activated = step.activationId == null;
        while (clock.Elapsed.TotalSeconds < 45) {
            if (!activated) {
                var nodes = Walk(doc, true);
                var matches = nodes.Where(element => element.Current.AutomationId == step.activationId
                    && Belongs(element, doc)).ToArray();
                if (matches.Length > 1) throw Stop.Ambiguous("button");
                if (matches.Length == 0 || !matches[0].Current.IsEnabled || matches[0].Current.IsOffscreen
                    || matches[0].Current.BoundingRectangle.IsEmpty) {
                    Thread.Sleep(100);
                    continue;
                }
                object pattern;
                if (!matches[0].TryGetCurrentPattern(InvokePattern.Pattern, out pattern)) {
                    throw new Stop("field_write_failed");
                }
                // This exact value-free action belongs to the signed grant. It
                // runs once, before any credential enters the helper process.
                ((InvokePattern)pattern).Invoke();
                activated = true;
                Thread.Sleep(100);
            }
            try { return Controls(doc, step, out button); }
            catch (Stop error) {
                if (error.Reason != "field_not_found") throw;
                Thread.Sleep(100);
            }
        }
        button = null;
        throw new Stop("field_not_found");
    }
    // Keep browser identity independent from field syntax. Every candidate
    // still passes publisher/product verification and exact-document uniqueness
    // before any field is prepared or a secret can be requested.
    internal static string[] ApplicationNames(string family) {
        if (family == "codex") return new[] { "Codex", "ChatGPT", "chrome" };
        if (family == "claude-code") return new[] { "Claude", "chrome" };
        throw new Stop("client_unsupported", true);
    }
    internal string ApplicationKind { get { return process.ProcessName.Equals("chrome", StringComparison.OrdinalIgnoreCase) ? "chrome" : "client"; } }
    internal Session(Request request) {
        lease = new NativeLease();
        if (request.clientFamily != "codex" && request.clientFamily != "claude-code") throw new Stop("client_unsupported", true);
        if (request.steps == null || request.steps.Length == 0 || request.steps.Length > 10
            || request.steps.Any(step => step.fields == null || step.fields.Length == 0 || step.fields.Length > 50))
            throw new Stop("adapter_error");
        steps = request.steps;
        var names = ApplicationNames(request.clientFamily);
        var applications = Process.GetProcesses().Where(candidate => names.Contains(candidate.ProcessName, StringComparer.OrdinalIgnoreCase)).ToArray();
        var candidates = new List<Tuple<Process, AutomationElement, AutomationElement>>();
        int exposed = 0, windowCount = 0;
        foreach (var application in applications) {
            var handles = new List<IntPtr>();
            EnumWindows((handle, parameter) => {
                uint pid; GetWindowThreadProcessId(handle, out pid);
                if (pid == application.Id && IsWindowVisible(handle)) handles.Add(handle);
                return true;
            }, IntPtr.Zero);
            if (handles.Count == 0) continue; // Ignore Chromium background helpers.
            windowCount += handles.Count;
            // The publisher AND product are verified; a same-named process
            // cannot receive a value merely because it exposes a matching URL.
            var family = application.ProcessName.Equals("chrome", StringComparison.OrdinalIgnoreCase) ? "chrome" : request.clientFamily;
            if (!Signature.Trusted(application.MainModule.FileName, family)) throw new Stop("adapter_error");
            foreach (var handle in handles) {
                var root = AutomationElement.FromHandle(handle);
                var documents = Documents(root);
                exposed += documents.Count;
                foreach (var doc in documents.Where(doc => Matches(DocumentUrl(doc), steps[0])))
                    candidates.Add(Tuple.Create(application, root, doc));
            }
        }
        if (windowCount == 0) throw new Stop("application_unavailable", true);
        if (candidates.Count == 0) {
            if (exposed == 0) throw new Stop("accessibility_unavailable", true);
            throw new Stop("target_url_changed");
        }
        if (candidates.Count != 1) throw Stop.Ambiguous("tab");
        process = candidates[0].Item1;
        startedAt = process.StartTime;
        window = candidates[0].Item2;
        rootDocument = candidates[0].Item3;
        container = TreeWalker.RawViewWalker.GetParent(rootDocument);
        if (container == null || Documents(container).Count != 1) throw new Stop("accessibility_unavailable", true);
        document = PreparedDocument(rootDocument, steps[0], out frameDocuments);
        targets = PreparedControls(document, steps[0], out button);
        CheckDocument(steps[0]);
    }
    private void CheckDocument(Step step) {
        if (process.HasExited || process.StartTime != startedAt || !Belongs(container, window) || !Belongs(rootDocument, container)
            || !Matches(DocumentUrl(rootDocument), step)) throw new Stop("target_url_changed");
        CheckBoundDocument(rootDocument, document, frameDocuments, step);
    }
    internal void Fill(Dictionary<string, string> values) {
        if (used) throw new Stop("adapter_error");
        used = true;
        var keys = steps.SelectMany(step => step.fields.Select(field => field.fieldKey)).ToArray();
        if (keys.Distinct().Count() != keys.Length || !new HashSet<string>(keys).SetEquals(values.Keys)
            || values.Values.Any(value => value == null)) throw new Stop("adapter_error");
        for (int index = 0; index < steps.Length; index++) {
            var step = steps[index];
            if (index > 0) {
                var clock = Stopwatch.StartNew();
                AutomationElement next = null;
                while (clock.Elapsed.TotalSeconds < 45) {
                    var documents = Documents(container).ToArray();
                    if (documents.Length > 1) throw Stop.Ambiguous("tab");
                    if (documents.Length == 1) {
                        var candidate = documents[0];
                        if (!Matches(DocumentUrl(candidate), step) && !Matches(DocumentUrl(candidate), steps[index - 1]))
                            throw new Stop("target_url_changed");
                        if (Matches(DocumentUrl(candidate), step)) {
                            try {
                                AutomationElement[] path;
                                var leaf = PreparedDocument(candidate, step, out path);
                                targets = PreparedControls(leaf, step, out button);
                                document = leaf; frameDocuments = path;
                                next = candidate;
                                break;
                            } catch (Stop error) { if (error.Reason != "field_not_found") throw; }
                        }
                    }
                    Thread.Sleep(100);
                }
                if (next == null) throw new Stop("timeout");
                rootDocument = next;
            }
            CheckDocument(step);
            AutomationElement currentButton;
            var current = Controls(document, step, out currentButton);
            if (current.Length != targets.Length || !current.Zip(targets, Equal).All(equal => equal)
                || !(button == null && currentButton == null || Equal(button, currentButton))) throw new Stop("field_write_failed");
            // Materialize the complete write list before touching any edit.
            // Re-resolution below compares every UIA object before each setter.
            var parts = step.fields.SelectMany(item => {
                string value = values[item.fieldKey];
                if (item.controls == null || item.controls.count == 1) return new[] { new { Binding = item, Value = value } };
                if (value.Length != item.controls.count || value.Any(c => c < '0' || c > '9')) throw new Stop("field_write_failed");
                return value.Select(c => new { Binding = item, Value = c.ToString() }).ToArray();
            }).ToArray();
            if (parts.Length != targets.Length) throw new Stop("field_write_failed");
            for (int field = 0; field < targets.Length; field++) {
                CheckDocument(step);
                AutomationElement freshButton;
                var fresh = Controls(document, step, out freshButton);
                if (fresh.Length != targets.Length || !fresh.Zip(targets, Equal).All(equal => equal)) throw new Stop("field_write_failed");
                var target = targets[field];
                var part = parts[field];
                if (!Belongs(target, document) || part.Binding.controls == null && !MatchesField(target, part.Binding))
                    throw new Stop("field_write_failed");
                var pattern = (ValuePattern)target.GetCurrentPattern(ValuePattern.Pattern);
                if (pattern.Current.IsReadOnly) throw new Stop("field_write_failed");
                // Direct element setter: changing keyboard focus cannot redirect
                // the value into an unrelated window or the assistant prompt.
                pattern.SetValue(part.Value);
            }
            if (button != null) {
                CheckDocument(step);
                AutomationElement freshButton;
                Controls(document, step, out freshButton);
                if (!Equal(button, freshButton) || !Belongs(button, document)) throw new Stop("field_write_failed");
                ((InvokePattern)button.GetCurrentPattern(InvokePattern.Pattern)).Invoke();
            }
        }
        GC.KeepAlive(lease);
    }
}
internal static class Program {
    private static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = 8 * 1024 * 1024 };
    private static void Reply(string status, string reason = null, string application = null, string ambiguity = null) {
        var reply = new Dictionary<string, object> { { "status", status } };
        if (reason != null) reply.Add("reasonCode", reason);
        if (ambiguity != null) reply.Add("diagnostic", new { stage = ambiguity });
        if (application != null) reply.Add("application", application);
        Console.WriteLine(Json.Serialize(reply));
        Console.Out.Flush();
    }
    [MTAThread]
    private static int Main() {
        Console.InputEncoding = new UTF8Encoding(false);
        Console.OutputEncoding = new UTF8Encoding(false);
        using (var lifetime = new Timer(state => Environment.Exit(1), null, 120000, Timeout.Infinite)) {
            Session session = null;
            for (int count = 0; count < 2; count++) {
                string line = Console.ReadLine();
                if (line == null) return 0;
                try {
                    if (Encoding.UTF8.GetByteCount(line) > 8 * 1024 * 1024) throw new Stop("adapter_error");
                    var request = Json.Deserialize<Request>(line);
                    if (request.command == "prepare" && session == null) {
                        session = new Session(request);
                        Reply("ready", application: session.ApplicationKind);
                    } else if (request.command == "fill" && session != null && request.values != null) {
                        session.Fill(request.values);
                        Reply("succeeded");
                        return 0;
                    } else throw new Stop("adapter_error");
                } catch (Stop error) { Reply(error.Status, error.Reason, ambiguity: error.Ambiguity); return 1; }
                  catch { Reply("failed", "adapter_error"); return 1; }
            }
        }
        return 0;
    }
}
