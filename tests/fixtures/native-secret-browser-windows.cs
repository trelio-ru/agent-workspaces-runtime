// Runs only on a disposable Windows test desktop. The production helper has
// no test flag or arbitrary-process option. This harness tests its UIA core on
// an unsigned synthetic WPF document; signed-application admission is separate.
using System;
using System.Diagnostics;
using System.Linq;
using System.Reflection;
using System.Runtime.Serialization;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Automation.Peers;
using System.Windows.Automation.Provider;
using System.Windows.Controls;
using System.Windows.Interop;

public sealed class FixturePage : Border {
    public string Url = "https://login.example.test/account";
    protected override AutomationPeer OnCreateAutomationPeer() { return new PagePeer(this); }
}
internal sealed class PagePeer : FrameworkElementAutomationPeer, IValueProvider {
    internal PagePeer(FixturePage owner) : base(owner) {}
    protected override AutomationControlType GetAutomationControlTypeCore() { return AutomationControlType.Document; }
    protected override string GetClassNameCore() { return "TrelioFixtureDocument"; }
    public override object GetPattern(PatternInterface pattern) { return pattern == PatternInterface.Value ? this : base.GetPattern(pattern); }
    bool IValueProvider.IsReadOnly { get { return true; } }
    string IValueProvider.Value { get { return ((FixturePage)Owner).Url; } }
    void IValueProvider.SetValue(string value) { throw new InvalidOperationException(); }
}
// Exercise the real UIA IsPassword metadata without storing a real credential.
// WPF PasswordBox does not expose a writable ValuePattern; Chromium does.
public sealed class SecureInput : TextBox {
    protected override AutomationPeer OnCreateAutomationPeer() { return new SecureInputPeer(this); }
}
internal sealed class SecureInputPeer : TextBoxAutomationPeer {
    internal SecureInputPeer(SecureInput owner) : base(owner) {}
    protected override bool IsPasswordCore() { return true; }
}
internal static class Harness {
    static Window window;
    static FixturePage page;
    static StackPanel panel;
    static TextBox username, password, distraction;
    static Button submit;
    static int submitted;
    static IntPtr handle;
    static Type sessionType;
    static AutomationElement root, document;
    static Step step;
    static volatile string startupStage = "thread";
    static void Stage(string value) {
        startupStage = value;
        // Only fixed fixture stages; no UI tree, field value, path or request.
        // Hosted chronology separates CLR/WPF startup from Show/Activate without
        // extending the fixture wait or any production helper deadline.
        Console.Error.WriteLine("TRELIO_UIA_FIXTURE_STAGE " + value);
    }
    static readonly BindingFlags Hidden = BindingFlags.NonPublic | BindingFlags.Instance;
    static readonly BindingFlags Static = BindingFlags.NonPublic | BindingFlags.Static;
    static object Call(string name, params object[] args) { return sessionType.GetMethod(name, Static).Invoke(null, args); }
    static void Set(object instance, string name, object value) { sessionType.GetField(name, Hidden).SetValue(instance, value); }
    static void Check(bool value, string message) { if (!value) throw new Exception(message); }
    static IDisposable Lease() { return (IDisposable)Activator.CreateInstance(typeof(Step).Assembly.GetType("NativeLease"), true); }
    static string ProbeLease() {
        using (var child = Process.Start(new ProcessStartInfo {
            FileName = typeof(Step).Assembly.Location, UseShellExecute = false, CreateNoWindow = true,
            RedirectStandardInput = true, RedirectStandardOutput = true,
        })) {
            // Unknown client cannot inspect any app, even when the lease is
            // available. The busy/available distinction tests only the mutex.
            // Match the shipping Node pipe byte-for-byte. Framework's
            // StandardInput StreamWriter can prepend the console encoding's
            // UTF-8 BOM on Windows runners, which is not part of this JSONL
            // protocol and would fail parsing before the lease is consulted.
            byte[] request = new UTF8Encoding(false).GetBytes("{\"command\":\"prepare\",\"clientFamily\":\"other\"}\n");
            child.StandardInput.BaseStream.Write(request, 0, request.Length);
            child.StandardInput.BaseStream.Flush();
            string result = child.StandardOutput.ReadLine();
            Check(child.WaitForExit(30000), "lease probe timeout");
            if (result == null || result.Contains("adapter_error")) {
                using (var diagnostic = Process.Start(new ProcessStartInfo {
                    FileName = Assembly.GetExecutingAssembly().Location, Arguments = "--probe-native-session",
                    UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true,
                })) {
                    string reason = diagnostic.StandardOutput.ReadLine();
                    Check(diagnostic.WaitForExit(30000), "lease diagnostic timeout");
                    // Only an exception type/native fixed reason is returned.
                    throw new Exception("lease probe protocol rejected; constructor: " + reason);
                }
            }
            return result;
        }
    }
    static string Reason(Exception error, string field = "Reason") {
        while (error is TargetInvocationException && error.InnerException != null) error = error.InnerException;
        var reason = error.GetType().GetField(field, BindingFlags.Instance | BindingFlags.NonPublic);
        return reason == null ? error.GetType().Name : (string)reason.GetValue(error);
    }
    static object Prepared() {
        var instance = FormatterServices.GetUninitializedObject(sessionType);
        var bound = new object[] { document, step, null };
        var leaf = sessionType.GetMethod("BoundDocument", Static).Invoke(null, bound);
        var args = new object[] { leaf, step, null };
        var targets = sessionType.GetMethod("Controls", Static).Invoke(null, args);
        var process = Process.GetCurrentProcess();
        Set(instance, "process", process);
        Set(instance, "startedAt", process.StartTime);
        Set(instance, "window", root);
        Set(instance, "container", TreeWalker.RawViewWalker.GetParent(document));
        Set(instance, "rootDocument", document);
        Set(instance, "frameDocuments", bound[2]);
        Set(instance, "document", leaf);
        Set(instance, "steps", new[] { step });
        Set(instance, "targets", targets);
        Set(instance, "button", args[2]);
        return instance;
    }
    static void Fill(object instance) {
        sessionType.GetMethod("Fill", Hidden).Invoke(instance, new object[] {
            new System.Collections.Generic.Dictionary<string, string> {
                { "username", "synthetic-native-user" }, { "password", "synthetic-native-password" },
            },
        });
    }
    static TextBox Input(string id) {
        var input = new TextBox { Height = 35, Margin = new Thickness(5) };
        AutomationProperties.SetAutomationId(input, id);
        return input;
    }
    [MTAThread]
    static int Main(string[] args) {
        // Process.StandardInput initializes an AutoFlush StreamWriter from
        // Console.InputEncoding on .NET Framework. Set a BOM-free encoding
        // before creating children: even accessing its BaseStream can already
        // emit the writer's preamble under a UTF-8 Windows console.
        Console.InputEncoding = new UTF8Encoding(false);
        Console.OutputEncoding = new UTF8Encoding(false);
        if (args.Length == 1 && args[0] == "--probe-native-session") {
            try {
                Activator.CreateInstance(typeof(Step).Assembly.GetType("Session"), Hidden, null,
                    new object[] { new Request { command = "prepare", clientFamily = "other" } }, null);
                Console.WriteLine("unexpected_acceptance");
            } catch (Exception error) { Console.WriteLine(Reason(error)); }
            return 0;
        }
        if (args.Length == 1 && args[0] == "--hold-native-lease") {
            using (Lease()) { Console.WriteLine("held"); Console.Out.Flush(); Thread.Sleep(Timeout.Infinite); }
            return 0;
        }
        var ready = new ManualResetEvent(false);
        Exception uiError = null;
        var thread = new Thread(() => {
            try {
                Stage("window");
                window = new Window { Title = "Trelio synthetic UIA fixture", Width = 500, Height = 400 };
                Stage("document");
                page = new FixturePage();
                panel = new StackPanel();
                Stage("controls");
                username = Input("username"); password = Input("password"); distraction = Input("distraction");
                submit = new Button { Content = "Synthetic submit", Height = 35, Margin = new Thickness(5) };
                AutomationProperties.SetAutomationId(submit, "login");
                submit.Click += (sender, e) => submitted++;
                username.TextChanged += (sender, e) => distraction.Focus();
                panel.Children.Add(username); panel.Children.Add(password); panel.Children.Add(distraction); panel.Children.Add(submit);
                page.Child = panel; window.Content = page;
                Stage("show"); window.Show();
                Stage("activate"); window.Activate();
                Stage("handle");
                handle = new WindowInteropHelper(window).Handle;
                Stage("ready");
                ready.Set();
                System.Windows.Threading.Dispatcher.Run();
            } catch (Exception error) { uiError = error; ready.Set(); }
        });
        thread.SetApartmentState(ApartmentState.STA); thread.IsBackground = true; thread.Start();
        Console.Error.WriteLine("TRELIO_UIA_FIXTURE_STAGE thread-started");
        try {
            // Cold hosted Windows may spend more than ten seconds loading
            // WPF/composition before the synthetic window is created. This
            // bounded wait precedes all field preparation/fill; production
            // helper deadlines and every UIA assertion remain unchanged.
            Check(ready.WaitOne(45000), "fixture window timeout (stage=" + startupStage + ")");
            if (uiError != null) throw uiError;
            sessionType = typeof(Step).Assembly.GetType("Session");
            Check(((string[])Call("ApplicationNames", "codex")).SequenceEqual(new[] { "Codex", "ChatGPT", "chrome" }), "Codex/Chrome admission");
            Check(((string[])Call("ApplicationNames", "claude-code")).SequenceEqual(new[] { "Claude", "chrome" }), "Claude/Chrome admission");
            try { Call("ApplicationNames", "other"); throw new Exception("Unknown client admitted"); }
            catch (TargetInvocationException error) { Check(Reason(error) == "client_unsupported", "Unknown client refusal"); }
            root = AutomationElement.FromHandle(handle);
            // The production traversal must see the same Document/Value pattern
            // that Chromium exposes, and find only controls under that document.
            var clock = Stopwatch.StartNew();
            do {
                var documents = (System.Collections.Generic.List<AutomationElement>)Call("Documents", root);
                if (documents.Count > 0) { document = documents.Single(); break; }
                Thread.Sleep(100);
            } while (clock.Elapsed.TotalSeconds < 45);
            Check(document != null, "UIA document unavailable");
            string url = "https://login.example.test/account";
            string hash;
            using (var sha = SHA256.Create()) hash = BitConverter.ToString(sha.ComputeHash(Encoding.UTF8.GetBytes(url))).Replace("-", "").ToLowerInvariant();
            step = new Step {
                targetOrigin = "https://login.example.test", targetUrlSha256 = hash, submitId = "login",
                fields = new[] { new Field { fieldKey = "username", id = "username" }, new Field { fieldKey = "password", id = "password" } },
            };

            var stale = Prepared();
            window.Dispatcher.Invoke(new Action(() => page.Url += "?changed"));
            try { Fill(stale); throw new Exception("wrong URL was accepted"); }
            catch (Exception error) { Check(Reason(error) == "target_url_changed", "wrong URL must fail closed"); }
            window.Dispatcher.Invoke(new Action(() => {
                Check(username.Text == "" && password.Text == "", "wrong URL wrote a field");
                page.Url = url; password.IsReadOnly = true;
            }));
            try { Prepared(); throw new Exception("readonly field was accepted"); }
            catch (Exception error) { Check(Reason(error) == "field_write_failed", "readonly must fail before fill"); }
            TextBox duplicate = null;
            window.Dispatcher.Invoke(new Action(() => { password.IsReadOnly = false; duplicate = Input("username"); panel.Children.Insert(0, duplicate); window.UpdateLayout(); }));
            try { Prepared(); throw new Exception("duplicate id was accepted"); }
            catch (Exception error) {
                Check(Reason(error) == "field_ambiguous", "ambiguous id must fail before fill");
                Check(Reason(error, "Ambiguity") == "field", "report field scope only");
            }
            window.Dispatcher.Invoke(new Action(() => { panel.Children.Remove(duplicate); window.UpdateLayout(); }));
            var session = Prepared();
            Fill(session);
            // InvokePattern is explicitly asynchronous. A successful dispatch
            // can return before the provider processes its queued click; wait
            // for the observable effect instead of assuming synchronous UI.
            var submitClock = Stopwatch.StartNew();
            while (submitClock.Elapsed.TotalSeconds < 30
                && (int)window.Dispatcher.Invoke(new Func<int>(() => submitted)) == 0) Thread.Sleep(25);
            window.Dispatcher.Invoke(new Action(() => {
                Check(username.Text == "synthetic-native-user", "username setter failed");
                Check(password.Text == "synthetic-native-password", "password setter failed");
                Check(distraction.Text == "", "focus redirected a secret");
                Check(submitted == 1, "explicit submit must run exactly once");
            }));
            try { Fill(session); throw new Exception("repeated fill was accepted"); }
            catch (Exception error) { Check(Reason(error) == "adapter_error", "session must be one-use"); }

            // A real protected Edit with no AutomationId is selected by role,
            // pinned before fill, and never approximated from its label/order.
            SecureInput secure = null, secondSecure = null;
            window.Dispatcher.Invoke(new Action(() => {
                panel.Children.Remove(password);
                secure = new SecureInput { Height = 35, Margin = new Thickness(5) };
                panel.Children.Insert(1, secure);
                username.Text = ""; submitted = 0; window.UpdateLayout();
            }));
            step.fields[1] = new Field { fieldKey = "password", passwordInput = true };
            var secureSession = Prepared();
            Fill(secureSession);
            window.Dispatcher.Invoke(new Action(() => {
                Check(secure.Text == "synthetic-native-password", "id-less secure setter failed");
                secondSecure = new SecureInput { Height = 35, Margin = new Thickness(5) };
                panel.Children.Insert(2, secondSecure); window.UpdateLayout();
            }));
            try { Prepared(); throw new Exception("duplicate password role was accepted"); }
            catch (Exception error) { Check(Reason(error) == "field_ambiguous", "password role must be unique before fill"); }
            window.Dispatcher.Invoke(new Action(() => { panel.Children.Remove(secondSecure); window.UpdateLayout(); }));
            var replacedSecure = Prepared();
            window.Dispatcher.Invoke(new Action(() => {
                panel.Children.Remove(secure);
                secure = new SecureInput { Height = 35, Margin = new Thickness(5) };
                panel.Children.Insert(1, secure); window.UpdateLayout();
            }));
            try { Fill(replacedSecure); throw new Exception("replacement password was accepted"); }
            catch (Exception error) { Check(Reason(error) == "field_write_failed", "secure object identity must stay pinned"); }
            window.Dispatcher.Invoke(new Action(() => Check(secure.Text == "", "replacement received a secret")));
            // Real UIA nested Document + named edits model shadow-root inputs:
            // outer controls with identical names may never receive a value.
            FixturePage inner = null;
            StackPanel innerPanel = null;
            TextBox innerUser = null, innerPassword = null;
            const string frameUrl = "https://login.example.test/form";
            window.Dispatcher.Invoke(new Action(() => {
                username.Text = ""; secure.Text = "";
                AutomationProperties.SetName(username, "Usuario"); AutomationProperties.SetName(secure, "Clave de acceso");
                inner = new FixturePage { Url = frameUrl, Height = 110 };
                innerPanel = new StackPanel(); innerUser = Input(""); innerPassword = Input("");
                AutomationProperties.SetName(innerUser, "Usuario"); AutomationProperties.SetName(innerPassword, "Clave de acceso");
                innerPanel.Children.Add(innerUser); innerPanel.Children.Add(innerPassword);
                inner.Child = innerPanel; panel.Children.Add(inner); window.UpdateLayout();
            }));
            string frameHash;
            using (var sha = SHA256.Create()) frameHash = BitConverter.ToString(sha.ComputeHash(Encoding.UTF8.GetBytes(frameUrl))).Replace("-", "").ToLowerInvariant();
            step = new Step { targetOrigin = "https://login.example.test", targetUrlSha256 = hash,
                frames = new[] { new FrameTarget { targetOrigin = "https://login.example.test", targetUrlSha256 = frameHash } },
                fields = new[] { new Field { fieldKey = "username", accessibleName = "Usuario" }, new Field { fieldKey = "password", accessibleName = "Clave de acceso" } } };
            var framed = Prepared(); Fill(framed);
            window.Dispatcher.Invoke(new Action(() => {
                Check(innerUser.Text == "synthetic-native-user" && innerPassword.Text == "synthetic-native-password", "bound frame setters failed");
                Check(username.Text == "" && secure.Text == "", "a top-document alias received a secret");
                innerUser.Text = ""; innerPassword.Text = "";
            }));
            var foreignFrame = Prepared();
            window.Dispatcher.Invoke(new Action(() => inner.Url = "https://other.example.test/form"));
            try { Fill(foreignFrame); throw new Exception("foreign iframe accepted"); }
            catch (Exception error) { Check(Reason(error) == "target_url_changed", "frame URL must remain pinned"); }
            window.Dispatcher.Invoke(new Action(() => {
                Check(innerUser.Text == "" && innerPassword.Text == "", "foreign frame received a secret"); inner.Url = frameUrl;
            }));
            var changedFrame = Prepared();
            window.Dispatcher.Invoke(new Action(() => {
                panel.Children.Remove(inner);
                var newFrame = new FixturePage { Url = frameUrl, Height = 110 };
                newFrame.Child = new StackPanel(); panel.Children.Add(newFrame); window.UpdateLayout();
            }));
            try { Fill(changedFrame); throw new Exception("replacement iframe accepted"); }
            catch (Exception error) { Check(Reason(error) == "target_url_changed", "frame object must remain pinned"); }
            // Put the anonymous row in the same verified UIA document.
            // Confirm ordered native writes and a leading zero even though
            // the model has only a single password field in its grant.
            TextBox[] cells = null;
            window.Dispatcher.Invoke(new Action(() => {
                panel.Children.Clear();
                var row = new StackPanel { Orientation = Orientation.Horizontal };
                cells = Enumerable.Range(0, 4).Select(i => Input("")).ToArray();
                foreach (var edit in cells) { edit.Width = 40; row.Children.Add(edit); }
                panel.Children.Add(row); window.UpdateLayout();
            }));
            step = new Step { targetOrigin = "https://login.example.test", targetUrlSha256 = hash,
                fields = new[] { new Field { fieldKey = "password", controls = new ControlPlan { count = 4 } } } };
            var pin = Prepared();
            sessionType.GetMethod("Fill", Hidden).Invoke(pin, new object[] {
                new System.Collections.Generic.Dictionary<string, string> { { "password", "0731" } },
            });
            window.Dispatcher.Invoke(new Action(() =>
                Check(String.Concat(cells.Select(edit => edit.Text)) == "0731", "ordered PIN fill failed")));
            using (Lease()) Check(ProbeLease().Contains("browser_unavailable"), "parallel helper acquired an owned lease");
            using (var holder = Process.Start(new ProcessStartInfo {
                FileName = Assembly.GetExecutingAssembly().Location, Arguments = "--hold-native-lease",
                UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true,
            })) {
                Check(holder.StandardOutput.ReadLine() == "held", "lease holder did not start");
                Check(ProbeLease().Contains("browser_unavailable"), "parallel helper ignored the lease");
                holder.Kill(); holder.WaitForExit();
            }
            Check(ProbeLease().Contains("client_unsupported"), "crashed helper left a stale lease");
            Console.WriteLine("Windows UIA: exact document, readonly, ambiguity, focus-independent setters, explicit submit and one-use passed.");
            return 0;
        } catch (Exception error) {
            // Synthetic fixtures have no real credentials. Still print only a
            // bounded assertion/type, never a field, DOM dump or request.
            Console.Error.WriteLine("Windows UIA fixture failed: " + (error.GetType() == typeof(Exception) ? error.Message : Reason(error)));
            return 1;
        } finally {
            // A failed window startup must not block cleanup on the very UI
            // thread whose progress is unknown. This is a disposable background
            // fixture thread; process exit still destroys its synthetic window.
            if (window != null) window.Dispatcher.BeginInvoke(new Action(() => window.Close()));
        }
    }
}
