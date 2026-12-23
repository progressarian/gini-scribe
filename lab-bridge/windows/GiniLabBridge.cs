using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Security.Principal;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;

[assembly: System.Reflection.AssemblyTitle("Gini Lab Bridge")]
[assembly: System.Reflection.AssemblyCompany("Gini Advanced Care Hospital")]

namespace GiniLabBridge
{
    static class Program
    {
        [DllImport("user32.dll")]
        static extern bool SetProcessDPIAware();

        [STAThread]
        static void Main()
        {
            if (Environment.OSVersion.Platform == PlatformID.Win32NT) SetProcessDPIAware();
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.SetUnhandledExceptionMode(UnhandledExceptionMode.CatchException);
            Application.ThreadException += delegate(object sender, ThreadExceptionEventArgs e) { Report(e.Exception); };
            try { Open(); }
            catch (Exception error) { Report(error); }
        }

        static void Report(Exception error)
        {
            MessageBox.Show("Something went wrong in this window. The background bridge is not affected.\n\nSend this to the developer:\n" + error,
                "Gini Lab Bridge", MessageBoxButtons.OK, MessageBoxIcon.Error);
        }

        static void Open()
        {
            if (!Elevate()) return;
            bool first;
            using (new Mutex(true, "GiniLabBridgeWindow", out first))
            {
                if (!first)
                {
                    MessageBox.Show("Gini Lab Bridge is already open.", "Gini Lab Bridge");
                    return;
                }
                Application.Run(new MainForm(AppDomain.CurrentDomain.BaseDirectory));
            }
        }

        static bool Elevate()
        {
            if (Environment.OSVersion.Platform != PlatformID.Win32NT) return true;
            var user = new WindowsPrincipal(WindowsIdentity.GetCurrent());
            if (user.IsInRole(WindowsBuiltInRole.Administrator)) return true;
            try
            {
                Process.Start(new ProcessStartInfo(Application.ExecutablePath) { Verb = "runas", UseShellExecute = true });
            }
            catch (System.ComponentModel.Win32Exception)
            {
                MessageBox.Show("Administrator permission is needed to change the lab bridge.", "Gini Lab Bridge");
            }
            return false;
        }
    }

    class CommandResult
    {
        public int ExitCode;
        public string Output;
        public string Error;
    }

    class Bridge
    {
        public const string ReadOnly = "read_only";
        public const string Full = "full";
        static readonly JavaScriptSerializer Json = new JavaScriptSerializer();
        readonly string root;

        public Bridge(string root) { this.root = root; }

        string At(params string[] parts) { return Path.Combine(new[] { root }.Concat(parts).ToArray()); }
        public string ConfigPath { get { return At("config.json"); } }
        public string LogPath { get { return At("data", "logs", "bridge.log"); } }

        public static IDictionary<string, object> Parse(string text)
        {
            return Json.DeserializeObject(text) as IDictionary<string, object>;
        }

        public static object[] ParseList(string text) { return Json.DeserializeObject(text) as object[] ?? new object[0]; }

        public string Version
        {
            get
            {
                var package = ReadShared(At("package.json"));
                return package != null && package.ContainsKey("version") ? package["version"].ToString() : "";
            }
        }

        static IDictionary<string, object> ReadShared(string path)
        {
            if (!File.Exists(path)) return null;
            try
            {
                using (var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
                using (var reader = new StreamReader(stream)) return Parse(reader.ReadToEnd());
            }
            catch (IOException) { return null; }
            catch (ArgumentException) { return null; }
            catch (UnauthorizedAccessException) { return null; }
        }

        public IDictionary<string, object> Config() { return ReadShared(ConfigPath); }
        public IDictionary<string, object> Status() { return ReadShared(At("data", "status.json")); }

        public IEnumerable<IDictionary<string, object>> Orders()
        {
            var saved = ReadShared(At("data", "activity.json"));
            return saved != null && saved.ContainsKey("entries") ? ((object[])saved["entries"]).Cast<IDictionary<string, object>>() : new IDictionary<string, object>[0];
        }

        public List<string> LogLines(int most)
        {
            if (!File.Exists(LogPath)) return new List<string>();
            try
            {
                using (var stream = new FileStream(LogPath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
                {
                    var from = Math.Max(0, stream.Length - 65536);
                    stream.Seek(from, SeekOrigin.Begin);
                    using (var reader = new StreamReader(stream))
                    {
                        var lines = reader.ReadToEnd().Split('\n').Skip(from > 0 ? 1 : 0).Select(l => l.TrimEnd('\r')).Where(l => l != "").ToList();
                        lines.Reverse();
                        return lines.Take(most).ToList();
                    }
                }
            }
            catch (IOException) { return new List<string>(); }
            catch (UnauthorizedAccessException) { return new List<string>(); }
        }

        static void Write(string path, IDictionary<string, object> config)
        {
            File.WriteAllText(path, Json.Serialize(config), new UTF8Encoding(false));
        }

        public void Save(IDictionary<string, object> config)
        {
            var next = ConfigPath + ".new";
            Write(next, config);
            if (File.Exists(ConfigPath)) File.Delete(ConfigPath);
            File.Move(next, ConfigPath);
        }

        static CommandResult Run(string program, string arguments, int timeoutMs, Encoding encoding)
        {
            var info = new ProcessStartInfo(program, arguments)
            {
                UseShellExecute = false,
                CreateNoWindow = true,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                StandardOutputEncoding = encoding,
                StandardErrorEncoding = encoding,
            };
            using (var process = Process.Start(info))
            {
                var output = process.StandardOutput.ReadToEndAsync();
                var error = process.StandardError.ReadToEndAsync();
                if (!process.WaitForExit(timeoutMs))
                {
                    try { process.Kill(); } catch (InvalidOperationException) { }
                    throw new InvalidOperationException("This took too long and was stopped.");
                }
                return new CommandResult { ExitCode = process.ExitCode, Output = output.Result, Error = error.Result.Trim() };
            }
        }

        string Cli(string arguments)
        {
            var result = Run(At("node", "node.exe"), "\"" + At("src", "bridge", "cli.js") + "\" " + arguments, 60000, Encoding.UTF8);
            if (result.ExitCode != 0)
            {
                var message = Regex.Replace(result.Error, "^Failed: ", "");
                throw new InvalidOperationException(message == "" ? "The bridge program did not answer." : message);
            }
            return result.Output;
        }

        public List<KeyValuePair<string, string>> Ports()
        {
            return ParseList(Cli("ports --json")).Cast<IDictionary<string, object>>()
                .Select(p => new KeyValuePair<string, string>((string)p["port"], (string)p["name"])).ToList();
        }

        public IDictionary<string, object> Settings() { return Parse(Cli("settings")); }

        public IDictionary<string, object> Check(IDictionary<string, object> config)
        {
            var path = At("config.check.json");
            try
            {
                Write(path, config);
                return Parse(Cli("check --json --config \"" + path + "\""));
            }
            finally { File.Delete(path); }
        }

        public void Service(string action)
        {
            var result = Run("powershell.exe", "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File \"" + At("service.ps1") + "\" -Action " + action, 90000, null);
            if (result.ExitCode != 0)
            {
                throw new InvalidOperationException(result.Error == "" ? "Windows could not " + action + " the bridge." : result.Error);
            }
        }
    }

    class MainForm : Form
    {
        readonly Bridge bridge;
        readonly OverviewPage overview;
        readonly ActivityPage activity = new ActivityPage();
        readonly ConnectionPage connection = new ConnectionPage();
        readonly PortsPage ports = new PortsPage();
        readonly ModePage mode = new ModePage();
        readonly MachinesPage machines = new MachinesPage();
        readonly SettingsPage settings = new SettingsPage();
        readonly HelpPage guide = new HelpPage();
        readonly Dictionary<Glyph, Page> pages;
        readonly Dictionary<Glyph, NavButton> links = new Dictionary<Glyph, NavButton>();
        readonly Panel host = new Panel { Dock = DockStyle.Fill, BackColor = Theme.Canvas };
        readonly Panel header = new Panel { Dock = DockStyle.Top, Height = Theme.Px(78), BackColor = Theme.Canvas };
        readonly Panel side = new Panel { Dock = DockStyle.Left, Width = Theme.Px(212), BackColor = Theme.Side };
        readonly Panel footer = new Panel { Dock = DockStyle.Bottom, Height = Theme.Px(66), BackColor = Color.White };
        readonly Txt title = new Txt("", Theme.Title);
        readonly Txt about = new Txt("", Theme.Body, Theme.Quiet);
        readonly Badge pill = new Badge("Not running", Theme.Bad, Theme.BadSoft);
        readonly Txt message = new Txt("", Theme.Body, Theme.Quiet) { TextAlign = ContentAlignment.MiddleLeft, AutoEllipsis = true, AccessibleRole = AccessibleRole.StatusBar };
        readonly ActionButton save = new ActionButton("Save and start", Look.Primary);
        readonly ActionButton stop = new ActionButton("Stop", Look.Danger);
        readonly InfoButton actionHelp = new InfoButton("Save and start, and Stop", "Save and start keeps everything you changed on every page and runs the bridge in the background, also after a restart. You can then close this window. Stop turns the bridge off until you press Save and start again. Neither changes anything on the analyzers.");
        readonly System.Windows.Forms.Timer timer = new System.Windows.Forms.Timer { Interval = 2000 };
        public readonly HelpCard Help = new HelpCard();
        Image logo;
        Glyph current;
        bool busy;

        public MainForm(string root)
        {
            bridge = new Bridge(root);
            overview = new OverviewPage(Go);
            pages = new Dictionary<Glyph, Page>
            {
                { Glyph.Overview, overview }, { Glyph.Activity, activity }, { Glyph.Connection, connection }, { Glyph.Ports, ports }, { Glyph.Mode, mode },
                { Glyph.Machines, machines }, { Glyph.Settings, settings }, { Glyph.Help, guide },
            };
            Text = "Gini Lab Bridge";
            Font = Theme.Body;
            BackColor = Theme.Canvas;
            AutoScaleMode = AutoScaleMode.None;
            var screen = Screen.PrimaryScreen.WorkingArea;
            MinimumSize = new Size(Math.Min(Theme.Px(940), screen.Width), Math.Min(Theme.Px(600), screen.Height));
            Size = new Size(Math.Min(Theme.Px(1100), screen.Width), Math.Min(Theme.Px(780), screen.Height));
            StartPosition = FormStartPosition.CenterScreen;
            var icon = Path.Combine(root, "app.ico");
            if (File.Exists(icon)) Icon = new Icon(icon);
            Build();
            connection.Test.Click += async delegate { await TestConnection(); };
            connection.Address.TextChanged += delegate { ShowSteps(); };
            connection.Key.TextChanged += delegate { ShowSteps(); };
            ports.Changed += delegate { ShowSteps(); };
            ports.Rescan.Click += async delegate { await LoadPorts(ports.Ticked); };
            save.Click += async delegate { await SaveAndStart(); };
            stop.Click += async delegate { await StopBridge(); };
            guide.Log.Click += delegate { OpenLog(); };
            activity.Log.Click += delegate { OpenLog(); };
            timer.Tick += delegate { ShowStatus(); };
            Load += async delegate { await Start(); };
        }

        void Build()
        {
            foreach (var page in pages.Values)
            {
                page.Visible = false;
                page.Scroll += delegate { Help.Close(); };
                host.Controls.Add(page);
            }
            BuildSide();
            header.Controls.AddRange(new Control[] { title, about, pill });
            footer.Controls.AddRange(new Control[] { message, actionHelp, stop, save });
            header.Resize += delegate { ArrangeBars(); };
            footer.Resize += delegate { ArrangeBars(); };
            footer.Paint += delegate(object sender, PaintEventArgs e)
            {
                using (var pen = new Pen(Theme.Line)) e.Graphics.DrawLine(pen, 0, 0, footer.Width, 0);
            };
            var main = new Panel { Dock = DockStyle.Fill };
            main.Controls.Add(host);
            main.Controls.Add(header);
            main.Controls.Add(footer);
            Controls.Add(main);
            Controls.Add(side);
            Controls.Add(Help);
            Go(Glyph.Overview);
        }

        void BuildSide()
        {
            using (var stream = GetType().Assembly.GetManifestResourceStream("logo.png"))
            {
                if (stream != null) logo = new Bitmap(stream);
            }
            var y = Theme.Px(112);
            var sections = new List<KeyValuePair<string, int>>();
            Action<string, Glyph[]> section = delegate(string name, Glyph[] items)
            {
                sections.Add(new KeyValuePair<string, int>(name, y));
                y += Theme.Px(24);
                foreach (var item in items)
                {
                    var glyph = item;
                    var link = new NavButton(pages[glyph].Title, glyph) { Bounds = new Rectangle(Theme.Px(12), y, side.Width - Theme.Px(24), Theme.Px(36)) };
                    link.Click += delegate { Go(glyph); };
                    links[glyph] = link;
                    side.Controls.Add(link);
                    y += Theme.Px(38);
                }
                y += Theme.Px(10);
            };
            section("MONITOR", new[] { Glyph.Overview, Glyph.Activity });
            section("SET UP", new[] { Glyph.Connection, Glyph.Ports, Glyph.Mode });
            section("ADJUST", new[] { Glyph.Machines, Glyph.Settings });
            section("SUPPORT", new[] { Glyph.Help });
            var version = "Version " + bridge.Version;
            side.Paint += delegate(object sender, PaintEventArgs e)
            {
                e.Graphics.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.HighQualityBicubic;
                if (logo != null) e.Graphics.DrawImage(logo, new Rectangle(Theme.Px(24), Theme.Px(20), Theme.Px(70), Theme.Px(50)));
                Theme.Write(e.Graphics, "Lab Bridge", Theme.Strong, new Rectangle(Theme.Px(21), Theme.Px(76), side.Width, Theme.Px(22)), Color.White, TextFormatFlags.Left);
                foreach (var entry in sections) Theme.Write(e.Graphics, entry.Key, Theme.Small, new Rectangle(Theme.Px(21), entry.Value, side.Width, Theme.Px(20)), Theme.SideQuiet, TextFormatFlags.Left);
                if (side.Height > y + Theme.Px(30)) Theme.Write(e.Graphics, version, Theme.Small, new Rectangle(Theme.Px(21), side.Height - Theme.Px(32), side.Width, Theme.Px(20)), Theme.SideQuiet, TextFormatFlags.Left);
            };
        }

        void ArrangeBars()
        {
            var left = Theme.Px(28);
            pill.Location = new Point(header.Width - pill.Width - left, Theme.Px(28));
            title.SetBounds(left - Theme.Px(1), Theme.Px(14), pill.Left - left, Theme.Px(34));
            about.SetBounds(left, Theme.Px(48), pill.Left - left, Theme.Px(22));
            save.Location = new Point(footer.Width - save.Width - left, Theme.Px(14));
            stop.Location = new Point(save.Left - stop.Width - Theme.Px(10), save.Top);
            actionHelp.Location = new Point(stop.Left - actionHelp.Width - Theme.Px(10), save.Top + (save.Height - actionHelp.Height) / 2);
            message.SetBounds(left, Theme.Px(4), actionHelp.Left - left - Theme.Px(12), footer.Height - Theme.Px(8));
        }

        void Go(Glyph target)
        {
            Help.Close();
            current = target;
            title.Text = pages[target].Title;
            about.Text = pages[target].About;
            if (target == Glyph.Activity) ShowActivity();
            var changed = !pages[target].Visible;
            pages[target].Visible = true;
            pages[target].Arrange();
            foreach (var entry in pages) if (entry.Key != target) entry.Value.Visible = false;
            foreach (var entry in links) entry.Value.Active = entry.Key == target;
            if (!changed) return;
            pages[target].SlideIn();
            Motion.FadeIn(title, header.BackColor, Theme.Ink, 180);
            Motion.FadeIn(about, header.BackColor, Theme.Quiet, 220);
        }

        void Say(string text, Color color)
        {
            message.Text = text;
            Motion.FadeIn(message, footer.BackColor, color, 200);
        }

        async Task Working(string doing, Func<Task> work, ActionButton by = null)
        {
            if (busy) return;
            busy = true;
            var buttons = new[] { connection.Test, ports.Rescan, save, stop };
            foreach (var button in buttons) button.Enabled = false;
            if (by != null) by.Busy = true;
            Say(doing, Theme.Quiet);
            try { await work(); }
            catch (Exception error) { Say(error.Message, Theme.Bad); }
            finally
            {
                busy = false;
                if (by != null) by.Busy = false;
                foreach (var button in buttons) button.Enabled = true;
            }
        }

        async Task Start()
        {
            var config = bridge.Config();
            var chosen = new List<string>();
            if (config != null)
            {
                connection.Address.Text = Value(config, "scribeUrl");
                connection.Key.Text = Value(config, "bridgeKey");
                var list = config.ContainsKey("allowedPorts") ? config["allowedPorts"] as IEnumerable : null;
                if (list != null) chosen.AddRange(list.Cast<object>().Select(p => p.ToString()));
                if (SavedMode() == Bridge.Full) mode.Full.Checked = true;
                else mode.ReadOnly.Checked = true;
            }
            ShowStatus();
            timer.Start();
            await LoadPorts(chosen);
            await LoadSettings(config);
            if (config != null) await LoadMachines();
        }

        static IDictionary<string, object> Part(IDictionary<string, object> config, string name)
        {
            object part;
            return config != null && config.TryGetValue(name, out part) && part is IDictionary<string, object> ? (IDictionary<string, object>)part : new Dictionary<string, object>();
        }

        async Task LoadSettings(IDictionary<string, object> config)
        {
            var notice = message.Text;
            await Working("Loading the settings…", async delegate
            {
                var known = await Task.Run(() => bridge.Settings());
                machines.Prepare((IDictionary<string, object>)known["lineChoices"], Part(config, "lines"));
                settings.Prepare((object[])known["groups"], Part(config, "settings"));
                Say(notice, Theme.Quiet);
            });
        }

        async Task LoadMachines()
        {
            await Working("Loading the analyzers from Scribe…", async delegate
            {
                var config = Entered();
                ShowMachines(await Task.Run(() => bridge.Check(config)));
                Say("", Theme.Quiet);
            });
        }

        void ShowMachines(IDictionary<string, object> check)
        {
            machines.Show(((object[])check["analyzers"]).Cast<IDictionary<string, object>>());
            foreach (var port in machines.NetworkPorts()) ports.Put(port.Key, port.Value, false);
        }

        static string Value(IDictionary<string, object> from, string name)
        {
            object value;
            return from != null && from.TryGetValue(name, out value) && value != null ? value.ToString() : "";
        }

        string SavedMode()
        {
            var config = bridge.Config();
            return config == null || Value(config, "mode") == Bridge.Full ? Bridge.Full : Bridge.ReadOnly;
        }

        static string ModeName(string mode) { return mode == Bridge.Full ? "Live" : "Listen only"; }

        async Task LoadPorts(List<string> chosen)
        {
            await Working("Looking for COM ports…", async delegate
            {
                var found = await Task.Run(() => bridge.Ports());
                var network = machines.NetworkPorts().ToList();
                ports.Clear();
                foreach (var port in found) ports.Put(port.Key, port.Value, chosen.Contains(port.Key));
                foreach (var port in network) ports.Put(port.Key, port.Value, chosen.Contains(port.Key));
                foreach (var absent in chosen.Where(p => found.All(f => f.Key != p) && network.All(n => n.Key != p)))
                {
                    var listening = MachinesPage.IsNetworkPort(absent);
                    ports.Put(absent, listening ? MachinesPage.NetworkLabel(absent, "") : absent, true, !listening);
                }
                Say(found.Count == 0 ? "No COM ports found. Plug in the new adapter, then press Refresh ports." : "", Theme.Quiet);
            }, ports.Rescan);
        }

        IDictionary<string, object> Entered()
        {
            Uri uri;
            if (!Uri.TryCreate(connection.Address.Text.Trim(), UriKind.Absolute, out uri) || (uri.Scheme != "https" && !uri.IsLoopback))
            {
                Go(Glyph.Connection);
                throw new InvalidOperationException("Enter the full Scribe address, starting with https://");
            }
            if (!Regex.IsMatch(connection.Key.Text.Trim(), "^glb_[a-f0-9]{12}_[A-Za-z0-9_-]{43}$"))
            {
                Go(Glyph.Connection);
                throw new InvalidOperationException("Paste the whole bridge key from Scribe → Settings → Lab → Bridges.");
            }
            var config = bridge.Config() ?? new Dictionary<string, object>();
            config["scribeUrl"] = uri.GetLeftPart(UriPartial.Authority);
            config["bridgeKey"] = connection.Key.Text.Trim();
            config["allowedPorts"] = ports.Ticked;
            config["mode"] = mode.Full.Checked ? Bridge.Full : Bridge.ReadOnly;
            config["lines"] = machines.Lines();
            config["settings"] = settings.Values();
            return config;
        }

        static List<string> Problems(IDictionary<string, object> check)
        {
            return ((object[])check["analyzers"]).Cast<IDictionary<string, object>>()
                .Where(a => Value(a, "problem") != "").Select(a => Value(a, "name") + ": " + Value(a, "problem")).ToList();
        }

        static string Summary(List<string> problems)
        {
            return problems[0] + (problems.Count == 1 ? "" : ". " + (problems.Count - 1) + " more on the Machines page.");
        }

        async Task TestConnection()
        {
            await Working("Testing the connection…", async delegate
            {
                var config = Entered();
                var check = await Task.Run(() => bridge.Check(config));
                ShowMachines(check);
                var problems = Problems(check);
                var count = ((object[])check["analyzers"]).Length;
                if (problems.Count > 0) Say("Connected to Scribe, but: " + Summary(problems), Theme.Bad);
                else Say("Connected to Scribe. " + count + (count == 1 ? " analyzer is" : " analyzers are") + " set up for this PC.", Theme.Good);
            }, connection.Test);
        }

        bool ConfirmPorts(List<string> chosen)
        {
            var saved = bridge.Config();
            var list = saved != null && saved.ContainsKey("allowedPorts") ? saved["allowedPorts"] as IEnumerable : null;
            var before = list == null ? new List<string>() : list.Cast<object>().Select(p => p.ToString()).ToList();
            var added = chosen.Except(before).ToList();
            if (added.Count == 0) return true;
            return ThemedDialog.Ask(this, "Check the ports",
                "This app will open " + string.Join(", ", added) + ".\n\nMake sure no other program uses " + (added.Count == 1 ? "this port" : "these ports") + ", or the analyzer cannot be read.",
                "Open " + (added.Count == 1 ? "it" : "them"), "No, go back");
        }

        async Task SaveAndStart()
        {
            await Working("Checking the settings…", async delegate
            {
                var config = Entered();
                var chosen = ports.Ticked;
                if (chosen.Count == 0)
                {
                    Go(Glyph.Ports);
                    throw new InvalidOperationException("Tick the port of at least one analyzer first.");
                }
                if (!ConfirmPorts(chosen))
                {
                    Say("Nothing was changed.", Theme.Quiet);
                    return;
                }
                if (mode.Full.Checked && SavedMode() != Bridge.Full)
                {
                    using (var dialog = new FullModeDialog())
                    {
                        if (dialog.ShowDialog(this) != DialogResult.OK)
                        {
                            mode.ReadOnly.Checked = true;
                            Say("Nothing was changed. The mode is still Listen only.", Theme.Quiet);
                            return;
                        }
                    }
                }
                var problems = await CheckBeforeSaving(config);
                if (problems == null)
                {
                    Say("Nothing was changed.", Theme.Quiet);
                    return;
                }
                Say("Starting…", Theme.Quiet);
                await Task.Run(delegate
                {
                    bridge.Save(config);
                    bridge.Service("start");
                });
                if (problems.Count > 0) Say("Started, but: " + Summary(problems), Theme.Bad);
                else Say("Saved and started in " + (mode.Full.Checked ? "Live" : "Listen only") + " mode. You can close this window; the bridge keeps running.", Theme.Good);
            }, save);
        }

        async Task<List<string>> CheckBeforeSaving(IDictionary<string, object> config)
        {
            string unreachable;
            try
            {
                var check = await Task.Run(() => bridge.Check(config));
                ShowMachines(check);
                return Problems(check);
            }
            catch (InvalidOperationException error)
            {
                if (!error.Message.StartsWith("Scribe could not be reached")) throw;
                unreachable = error.Message;
            }
            return ThemedDialog.Ask(this, "Scribe is not answering",
                unreachable + ".\n\nSave these settings and start anyway? Results wait on this PC until Scribe answers.",
                "Save and start anyway", "Go back") ? new List<string> { unreachable } : null;
        }

        async Task StopBridge()
        {
            await Working("Stopping…", async delegate
            {
                await Task.Run(() => bridge.Service("stop"));
                Say("Stopped. It stays off after a restart until you press Save and start.", Theme.Quiet);
            }, stop);
            ShowStatus();
        }

        void OpenLog()
        {
            if (!File.Exists(bridge.LogPath))
            {
                Say("There is no log yet.", Theme.Quiet);
                return;
            }
            Process.Start(new ProcessStartInfo("notepad.exe", "\"" + bridge.LogPath + "\""));
        }

        static DateTime? When(string text)
        {
            DateTime at;
            return DateTime.TryParse(text, null, System.Globalization.DateTimeStyles.RoundtripKind, out at) ? at.ToLocalTime() : (DateTime?)null;
        }

        static string Connection(string link, string contact)
        {
            switch (link)
            {
                case "connected":
                case "listening":
                    if (contact == "talking") return "Machine connected";
                    return contact == "silent" ? "Not answering" : "Not heard yet";
                case "disconnected": return "Disconnected";
                case "error": return "Port problem";
                default: return "Closed";
            }
        }

        static string Doing(string mode)
        {
            switch (mode)
            {
                case "listen": return "Listening only";
                case "results_only": return "Results only";
                case "host_query": return "Host query";
                default: return "Off";
            }
        }

        void ShowSteps()
        {
            overview.ShowSteps(connection.Address.Text.Trim() != "" && connection.Key.Text.Trim() != "", ports.Ticked.Count > 0);
        }

        void ShowStatus()
        {
            var status = bridge.Status();
            var updated = When(Value(status, "updatedAt"));
            var running = status != null && Value(status, "running") == "True" && updated != null && (DateTime.Now - updated.Value).Duration().TotalSeconds < 20;
            ShowSteps();
            if (running) ShowRunning(status);
            else ShowStopped();
            ArrangeBars();
            if (current == Glyph.Overview) overview.Arrange();
            if (current == Glyph.Activity) ShowActivity();
        }

        void ShowStopped()
        {
            pill.Breathing = false;
            pill.Show("Not running", Theme.Bad, Theme.BadSoft);
            ArrangeBars();
            overview.ShowState(false, "Not running", bridge.Config() == null ? "Follow the steps below to set up this PC." : "No results are being read. Press Save and start to begin.", false);
            overview.ShowTiles(ModeName(SavedMode()), "–", true, "–", "–");
            overview.ShowAnalyzers(new List<string[]>(), "The analyzers appear here once the bridge is running.");
        }

        void ShowRunning(IDictionary<string, object> status)
        {
            var live = Value(status, "mode") == Bridge.Full;
            var name = ModeName(live ? Bridge.Full : Bridge.ReadOnly);
            var scribe = (IDictionary<string, object>)status["scribe"];
            var outbox = (IDictionary<string, object>)status["outbox"];
            var contact = When(Value(scribe, "contactAt"));
            var error = Value(scribe, "error");
            pill.Breathing = error == "";
            pill.Show("Running  •  " + name, Theme.Good, Theme.GoodSoft);
            ArrangeBars();
            overview.ShowState(true, "Running: " + name,
                error != "" ? "Scribe not reachable: " + error : live ? "The bridge is on. Each analyzer below shows whether its machine is answering." : "Listening only: nothing is sent to the analyzers and values are view only. Choose Live on the Mode page for daily use.", error != "");
            overview.ShowTiles(name, error != "" ? "Not reachable" : contact == null ? "Connecting…" : "Connected " + contact.Value.ToString("h:mm tt"), error == "", Value(outbox, "pending"), Value(outbox, "dead"));
            overview.ShowAnalyzers(((object[])status["analyzers"]).Cast<IDictionary<string, object>>().Select(Describe).ToList(),
                "No analyzers are set up for this PC yet. Add them in Scribe → Settings → Lab → Analyzers.");
        }

        static string Moment(string text)
        {
            var at = When(text);
            return at == null ? "" : at.Value.ToString("d MMM h:mm:ss tt");
        }

        static string Ago(string text)
        {
            var at = When(text);
            return at == null ? "Not since the bridge started" : at.Value.ToString("d MMM h:mm tt");
        }

        static string Reason(string problem)
        {
            switch (problem)
            {
                case "no_answer": return "no answer";
                case "busy": return "machine busy";
                case "refused": return "machine refused it";
                case "port_closed": return "port not open";
                case "stopped": return "bridge stopped";
                default: return "see the log";
            }
        }

        static Cell Outcome(IDictionary<string, object> order)
        {
            var codes = ((object[])order["codes"]).Length;
            var done = ((object[])order["done"]).Length;
            var at = When(Value(order, "updatedAt"));
            var time = at == null ? "" : " " + at.Value.ToString("h:mm tt");
            switch (Value(order, "status"))
            {
                case "sending": return new Cell("Sending…", Theme.Warn);
                case "sent": return new Cell((Value(order, "askedBy") == "machine" ? "Sent, machine asked" : "Sent and confirmed") + time, Theme.Good);
                case "results": return new Cell((done < codes ? done + " of " + codes + " results received" : "Results received") + time, Theme.Good);
                case "no_tests": return new Cell("No tests found for this tube", Theme.Warn);
                default:
                    var tries = Value(order, "tries");
                    return new Cell("Not sent: " + Reason(Value(order, "problem")) + (tries == "1" ? "" : " (" + tries + " tries)"), Theme.Bad);
            }
        }

        static Cell[] OrderLine(IDictionary<string, object> order)
        {
            var names = string.Join(", ", (object[])order["names"]);
            var codes = string.Join(", ", (object[])order["codes"]);
            return new[]
            {
                new Cell(Moment(Value(order, "at"))), new Cell(Value(order, "machine")), new Cell(Value(order, "tube")),
                new Cell(names == "" ? codes == "" ? "–" : "Codes " + codes : names + " (" + codes + ")"), Outcome(order),
            };
        }

        static Cell[] LogLine(string line)
        {
            var parts = line.Split(new[] { ' ' }, 3);
            var at = Moment(parts[0]);
            if (parts.Length < 3 || at == "") return new[] { new Cell(""), new Cell(line) };
            var ink = parts[1] == "ERROR" ? Theme.Bad : parts[1] == "WARN" ? Theme.Warn : Theme.Ink;
            return new[] { new Cell(at), new Cell((parts[1] == "INFO" ? "" : "Problem: ") + parts[2], ink) };
        }

        void ShowActivity()
        {
            activity.Show(bridge.Orders().Select(OrderLine).ToList(), bridge.LogLines(150).Select(LogLine).ToList());
        }

        static string[] Describe(IDictionary<string, object> a)
        {
            var last = When(Value(a, "lastMessageAt"));
            var problem = Value(a, "problem");
            var state = problem != "" ? "Port problem" : Connection(Value(a, "linkState"), Value(a, "contact"));
            if (problem == "" && state == "Not answering") problem = "The port is open but the machine does not reply. Check Host Communication on the machine, the cable, and the speed and parity.";
            if (problem == "" && Value(a, "discarded") != "0") problem = Value(a, "discarded") + " message(s) missed";
            return new[] { Value(a, "name"), Value(a, "port"), Doing(Value(a, "mode")), state, last == null ? "None yet" : last.Value.ToString("d MMM h:mm tt"), problem, Ago(Value(a, "heardAt")), Ago(Value(a, "lastOrderAt")) };
        }
    }
}
