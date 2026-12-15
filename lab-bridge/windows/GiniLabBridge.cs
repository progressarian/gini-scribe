using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Linq;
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
        [STAThread]
        static void Main()
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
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

    class Machine
    {
        public string Id;
        public IDictionary<string, object> ScribeLine;
    }

    class MachinesTab : TableLayoutPanel
    {
        static readonly string[] Fields = { "host", "port", "baud", "dataBits", "parity", "stopBits" };
        static readonly string[] Titles = { "Address", "Port", "Speed", "Data bits", "Parity", "Stop bits" };
        readonly DataGridView grid = new DataGridView
        {
            Dock = DockStyle.Fill, AllowUserToAddRows = false, AllowUserToDeleteRows = false, RowHeadersVisible = false,
            AllowUserToResizeRows = false, EditMode = DataGridViewEditMode.EditOnEnter, SelectionMode = DataGridViewSelectionMode.CellSelect,
            BackgroundColor = SystemColors.Window, AccessibleName = "Analyzer connections",
        };
        readonly Button reset = new Button { Text = "Use Scribe's values", AutoSize = true };
        readonly List<Machine> machines = new List<Machine>();
        IDictionary<string, object> choices = new Dictionary<string, object>();
        IDictionary<string, object> saved = new Dictionary<string, object>();

        public MachinesTab()
        {
            ColumnCount = 1;
            Dock = DockStyle.Fill;
            Padding = new Padding(8);
            RowStyles.Add(new RowStyle(SizeType.Absolute, 44));
            RowStyles.Add(new RowStyle(SizeType.Percent, 100));
            RowStyles.Add(new RowStyle(SizeType.Absolute, 40));
            Controls.Add(new Label
            {
                Dock = DockStyle.Fill,
                Text = "Filled in from Scribe → Settings → Lab → Analyzers. A value changed here is used on this PC only, and is shown in bold. A new COM port must also be ticked on the Setup tab.",
            }, 0, 0);
            Controls.Add(grid, 0, 1);
            Controls.Add(reset, 0, 2);
            grid.Columns.Add(new DataGridViewTextBoxColumn { HeaderText = "Analyzer", ReadOnly = true, Width = 150 });
            for (var i = 0; i < Fields.Length; i++)
            {
                DataGridViewColumn column = i < 2 ? (DataGridViewColumn)new DataGridViewTextBoxColumn() : new DataGridViewComboBoxColumn { FlatStyle = FlatStyle.Flat };
                column.HeaderText = Titles[i];
                column.Width = i == 0 ? 120 : 90;
                grid.Columns.Add(column);
            }
            grid.CellValueChanged += delegate { Mark(); };
            grid.CurrentCellDirtyStateChanged += delegate
            {
                if (grid.IsCurrentCellDirty && grid.CurrentCell is DataGridViewComboBoxCell) grid.CommitEdit(DataGridViewDataErrorContexts.Commit);
            };
            grid.DataError += delegate(object sender, DataGridViewDataErrorEventArgs e) { e.ThrowException = false; };
            reset.Click += delegate { Fill(new Dictionary<string, object>()); };
        }

        public void Prepare(IDictionary<string, object> lineChoices, IDictionary<string, object> savedLines)
        {
            choices = lineChoices;
            saved = savedLines;
            for (var i = 2; i < Fields.Length; i++)
            {
                var column = (DataGridViewComboBoxColumn)grid.Columns[i + 1];
                column.Items.Clear();
                foreach (var choice in (object[])choices[Fields[i]]) column.Items.Add(choice.ToString());
            }
        }

        public void Show(IEnumerable<IDictionary<string, object>> analyzers)
        {
            var current = machines.Count == 0 ? saved : Lines();
            machines.Clear();
            grid.Rows.Clear();
            foreach (var analyzer in analyzers)
            {
                machines.Add(new Machine { Id = analyzer["id"].ToString(), ScribeLine = (IDictionary<string, object>)analyzer["scribeLine"] });
                grid.Rows.Add(analyzer["name"].ToString());
            }
            Fill(current);
        }

        static string Read(IDictionary<string, object> from, string name)
        {
            object value;
            return from.TryGetValue(name, out value) && value != null ? value.ToString() : "";
        }

        static bool Used(Machine machine, string field)
        {
            var transport = Read(machine.ScribeLine, "transport");
            if (field == "port") return true;
            return field == "host" ? transport == "tcp-client" : transport == "serial";
        }

        void Fill(IDictionary<string, object> lines)
        {
            for (var row = 0; row < machines.Count; row++)
            {
                object found;
                var changed = lines.TryGetValue(machines[row].Id, out found) ? (IDictionary<string, object>)found : new Dictionary<string, object>();
                for (var i = 0; i < Fields.Length; i++)
                {
                    var cell = grid.Rows[row].Cells[i + 1];
                    var used = Used(machines[row], Fields[i]);
                    cell.ReadOnly = !used;
                    cell.Style.BackColor = used ? SystemColors.Window : SystemColors.Control;
                    cell.Value = !used ? null : Read(changed, Fields[i]) != "" ? Read(changed, Fields[i]) : Read(machines[row].ScribeLine, Fields[i]);
                }
            }
            Mark();
        }

        string Entered(int row, int field)
        {
            return ((grid.Rows[row].Cells[field + 1].Value ?? "").ToString()).Trim();
        }

        bool Changed(int row, int field)
        {
            var value = Entered(row, field);
            return Used(machines[row], Fields[field]) && value != "" && value != Read(machines[row].ScribeLine, Fields[field]);
        }

        void Mark()
        {
            for (var row = 0; row < machines.Count && row < grid.Rows.Count; row++)
            {
                for (var i = 0; i < Fields.Length; i++)
                {
                    grid.Rows[row].Cells[i + 1].Style.Font = new Font(grid.Font, Changed(row, i) ? FontStyle.Bold : FontStyle.Regular);
                }
            }
        }

        public IDictionary<string, object> Lines()
        {
            if (machines.Count == 0) return saved;
            grid.EndEdit();
            var lines = new Dictionary<string, object>();
            for (var row = 0; row < machines.Count; row++)
            {
                var line = new Dictionary<string, object>();
                for (var i = 0; i < Fields.Length; i++)
                {
                    if (!Changed(row, i)) continue;
                    var value = Entered(row, i);
                    int number;
                    line[Fields[i]] = choices.ContainsKey(Fields[i]) && int.TryParse(value, out number) ? (object)number : value;
                }
                if (line.Count > 0) lines[machines[row].Id] = line;
            }
            return lines;
        }

        public IEnumerable<KeyValuePair<string, string>> NetworkPorts()
        {
            for (var row = 0; row < machines.Count; row++)
            {
                if (Read(machines[row].ScribeLine, "transport") != "tcp-server") continue;
                yield return new KeyValuePair<string, string>(Entered(row, 1), "Network port " + Entered(row, 1) + " (" + grid.Rows[row].Cells[0].Value + ")");
            }
        }
    }

    class SettingsTab : TableLayoutPanel
    {
        readonly FlowLayoutPanel list = new FlowLayoutPanel { Dock = DockStyle.Fill, FlowDirection = FlowDirection.TopDown, WrapContents = false, AutoScroll = true };
        readonly Button reset = new Button { Text = "Reset all to defaults", AutoSize = true };
        readonly Dictionary<string, Control> inputs = new Dictionary<string, Control>();
        readonly Dictionary<string, object> defaults = new Dictionary<string, object>();
        IDictionary<string, object> saved = new Dictionary<string, object>();

        public SettingsTab()
        {
            ColumnCount = 1;
            Dock = DockStyle.Fill;
            Padding = new Padding(8);
            RowStyles.Add(new RowStyle(SizeType.Absolute, 26));
            RowStyles.Add(new RowStyle(SizeType.Percent, 100));
            RowStyles.Add(new RowStyle(SizeType.Absolute, 40));
            Controls.Add(new Label { Dock = DockStyle.Fill, Text = "The defaults suit most labs. Changes apply after Save and start." }, 0, 0);
            Controls.Add(list, 0, 1);
            Controls.Add(reset, 0, 2);
            reset.Click += delegate { Fill(new Dictionary<string, object>()); };
        }

        public void Prepare(object[] groups, IDictionary<string, object> savedSettings)
        {
            saved = savedSettings;
            list.SuspendLayout();
            foreach (IDictionary<string, object> group in groups)
            {
                list.Controls.Add(new Label { Text = group["group"].ToString(), AutoSize = true, Font = new Font(Font, FontStyle.Bold), Margin = new Padding(0, 10, 0, 4) });
                foreach (IDictionary<string, object> item in (object[])group["items"]) list.Controls.Add(Row(item));
            }
            list.ResumeLayout();
            Fill(saved);
        }

        Control Row(IDictionary<string, object> item)
        {
            var key = item["key"].ToString();
            var label = item["label"].ToString();
            var help = item["help"].ToString();
            var row = new Panel { Size = new Size(730, 28), Margin = new Padding(0) };
            var isSwitch = item["type"].ToString() == "boolean";
            Control input;
            string note;
            if (isSwitch)
            {
                input = new CheckBox { Text = "On", Width = 80 };
                note = "Default " + ((bool)item["default"] ? "on" : "off");
            }
            else
            {
                input = new NumericUpDown { Minimum = Convert.ToDecimal(item["min"]), Maximum = Convert.ToDecimal(item["max"]), Width = 80 };
                note = item["unit"] + ", default " + item["default"] + " (" + item["min"] + " to " + item["max"] + ")";
            }
            input.Location = new Point(290, 2);
            input.AccessibleName = label;
            defaults[key] = item["default"];
            inputs[key] = input;
            row.Controls.Add(new Label { Text = label, Location = new Point(0, 5), Size = new Size(284, 20) });
            row.Controls.Add(input);
            row.Controls.Add(new Label { Text = note + (help == "" ? "" : ".  " + help), Location = new Point(378, 5), Size = new Size(350, 20), ForeColor = Color.FromArgb(90, 100, 112) });
            return row;
        }

        void Fill(IDictionary<string, object> values)
        {
            foreach (var key in inputs.Keys)
            {
                var value = values.ContainsKey(key) ? values[key] : defaults[key];
                var toggle = inputs[key] as CheckBox;
                if (toggle != null)
                {
                    toggle.Checked = Convert.ToBoolean(value);
                    continue;
                }
                var number = (NumericUpDown)inputs[key];
                number.Value = Math.Min(number.Maximum, Math.Max(number.Minimum, Convert.ToDecimal(value)));
            }
        }

        public IDictionary<string, object> Values()
        {
            if (inputs.Count == 0) return saved;
            var values = new Dictionary<string, object>();
            foreach (var key in inputs.Keys)
            {
                var toggle = inputs[key] as CheckBox;
                var value = toggle != null ? (object)toggle.Checked : (int)((NumericUpDown)inputs[key]).Value;
                if (!value.Equals(defaults[key])) values[key] = value;
            }
            return values;
        }
    }

    class FullModeDialog : Form
    {
        public FullModeDialog()
        {
            Text = "Turn on Full mode?";
            Font = new Font("Segoe UI", 9.5f);
            FormBorderStyle = FormBorderStyle.FixedDialog;
            StartPosition = FormStartPosition.CenterParent;
            MinimizeBox = MaximizeBox = ShowInTaskbar = false;
            ClientSize = new Size(500, 300);
            var message = new Label
            {
                Location = new Point(16, 16),
                Size = new Size(468, 130),
                Text = "In Full mode this app replies to the analyzers. If HealthRay's program is still connected, the two can disturb each other and results can be lost.\n\nAlso needed for each analyzer:\n  •  a normal two-way cable instead of the read-only tap cable\n  •  Results only or Host query chosen in Scribe → Settings → Lab",
            };
            var removed = new CheckBox
            {
                Location = new Point(16, 144),
                Size = new Size(468, 42),
                Text = "HealthRay's program is stopped and no longer connected to the analyzers",
            };
            var label = new Label { Location = new Point(16, 190), Size = new Size(468, 20), Text = "Type FULL to confirm:" };
            var typed = new TextBox { Location = new Point(16, 212), Width = 160, AccessibleName = "Type FULL to confirm" };
            var cancel = new Button { Text = "Keep Read only", DialogResult = DialogResult.Cancel, Location = new Point(220, 256), Size = new Size(120, 30) };
            var accept = new Button { Text = "Turn on Full mode", DialogResult = DialogResult.OK, Location = new Point(348, 256), Size = new Size(136, 30), Enabled = false };
            EventHandler changed = delegate { accept.Enabled = removed.Checked && typed.Text.Trim() == "FULL"; };
            removed.CheckedChanged += changed;
            typed.TextChanged += changed;
            Controls.AddRange(new Control[] { message, removed, label, typed, cancel, accept });
            CancelButton = cancel;
        }
    }

    class MainForm : Form
    {
        static readonly Color Good = Color.FromArgb(22, 110, 60);
        static readonly Color Bad = Color.FromArgb(176, 32, 32);
        static readonly Color Quiet = Color.FromArgb(90, 100, 112);

        readonly Bridge bridge;
        readonly Label state = new Label { AutoSize = true, Font = new Font("Segoe UI", 13f, FontStyle.Bold) };
        readonly Label detail = new Label { AutoSize = true, ForeColor = Quiet };
        readonly TextBox address = new TextBox { Dock = DockStyle.Fill, AccessibleName = "Scribe address" };
        readonly TextBox key = new TextBox { Dock = DockStyle.Fill, UseSystemPasswordChar = true, AccessibleName = "Bridge key" };
        readonly CheckedListBox ports = new CheckedListBox { Dock = DockStyle.Fill, CheckOnClick = true, IntegralHeight = false, AccessibleName = "Ports this app may open" };
        readonly RadioButton readOnly = new RadioButton { AutoSize = true, Checked = true, Text = "Read only: only listens, never replies to an analyzer. Use this while HealthRay is running." };
        readonly RadioButton full = new RadioButton { AutoSize = true, Text = "Full: replies to the analyzers and works on its own. Only after HealthRay is removed." };
        readonly Button test = new Button { Text = "Test connection", AutoSize = true };
        readonly Button refresh = new Button { Text = "Refresh ports", AutoSize = true };
        readonly Button save = new Button { Text = "Save and start", AutoSize = true };
        readonly Button stop = new Button { Text = "Stop", AutoSize = true };
        readonly Button log = new Button { Text = "Open log", AutoSize = true };
        readonly Label message = new Label { AutoSize = true, MaximumSize = new Size(780, 0) };
        readonly ListView analyzers = new ListView { Dock = DockStyle.Fill, View = View.Details, FullRowSelect = true, ShowItemToolTips = true, AccessibleName = "Analyzers" };
        readonly MachinesTab machines = new MachinesTab();
        readonly SettingsTab settings = new SettingsTab();
        readonly System.Windows.Forms.Timer timer = new System.Windows.Forms.Timer { Interval = 2000 };
        readonly List<string> portNames = new List<string>();
        bool busy;

        public MainForm(string root)
        {
            bridge = new Bridge(root);
            Text = "Gini Lab Bridge";
            Font = new Font("Segoe UI", 9.5f);
            ClientSize = new Size(840, 720);
            MinimumSize = new Size(760, 680);
            StartPosition = FormStartPosition.CenterScreen;
            var icon = Path.Combine(root, "app.ico");
            if (File.Exists(icon)) Icon = new Icon(icon);
            Build();
            test.Click += async delegate { await TestConnection(); };
            refresh.Click += async delegate { await LoadPorts(Ticked()); };
            save.Click += async delegate { await SaveAndStart(); };
            stop.Click += async delegate { await StopBridge(); };
            log.Click += delegate { OpenLog(); };
            timer.Tick += delegate { ShowStatus(); };
            Load += async delegate { await Start(); };
        }

        static GroupBox Group(string title, Control content)
        {
            var box = new GroupBox { Text = title, Dock = DockStyle.Fill, Padding = new Padding(10, 6, 10, 10) };
            content.Dock = DockStyle.Fill;
            box.Controls.Add(content);
            return box;
        }

        static TableLayoutPanel Table(int columns)
        {
            return new TableLayoutPanel { ColumnCount = columns, Dock = DockStyle.Fill };
        }

        static Label Caption(string text)
        {
            return new Label { Text = text, AutoSize = true, Anchor = AnchorStyles.Left };
        }

        void Build()
        {
            var connection = Table(3);
            connection.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 120));
            connection.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
            connection.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 140));
            connection.Controls.Add(Caption("Scribe address"), 0, 0);
            connection.Controls.Add(address, 1, 0);
            connection.Controls.Add(Caption("Bridge key"), 0, 1);
            connection.Controls.Add(key, 1, 1);
            connection.Controls.Add(test, 2, 1);

            var portTable = Table(2);
            portTable.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
            portTable.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 140));
            portTable.RowStyles.Add(new RowStyle(SizeType.AutoSize));
            portTable.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
            var warning = new Label { AutoSize = true, ForeColor = Bad, Text = "Tick only ports for this app. Never tick a port that HealthRay uses." };
            portTable.Controls.Add(warning, 0, 0);
            portTable.SetColumnSpan(warning, 2);
            portTable.Controls.Add(ports, 0, 1);
            portTable.Controls.Add(refresh, 1, 1);

            var modes = new FlowLayoutPanel { FlowDirection = FlowDirection.TopDown, WrapContents = false };
            modes.Controls.Add(readOnly);
            modes.Controls.Add(full);

            var actions = new FlowLayoutPanel { Dock = DockStyle.Fill };
            actions.Controls.AddRange(new Control[] { save, stop, log });

            foreach (var column in new[] { "Analyzer:130", "Port:70", "Now:110", "Connection:140", "Last message:120", "Problem:175" })
            {
                var parts = column.Split(':');
                analyzers.Columns.Add(parts[0], int.Parse(parts[1]));
            }

            var setup = Table(1);
            setup.Padding = new Padding(8);
            foreach (var height in new float[] { 100, 140, 86 }) setup.RowStyles.Add(new RowStyle(SizeType.Absolute, height));
            setup.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
            setup.Controls.Add(Group("1. Connection to Scribe", connection), 0, 0);
            setup.Controls.Add(Group("2. Ports this app may open", portTable), 0, 1);
            setup.Controls.Add(Group("3. Mode", modes), 0, 2);
            setup.Controls.Add(Group("Analyzers", analyzers), 0, 3);

            var tabs = new TabControl { Dock = DockStyle.Fill };
            AddTab(tabs, "Setup", setup);
            AddTab(tabs, "Machines", machines);
            AddTab(tabs, "Settings", settings);

            var page = Table(1);
            page.Padding = new Padding(16, 12, 16, 8);
            page.RowStyles.Add(new RowStyle(SizeType.Absolute, 30));
            page.RowStyles.Add(new RowStyle(SizeType.Absolute, 26));
            page.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
            page.RowStyles.Add(new RowStyle(SizeType.Absolute, 42));
            page.RowStyles.Add(new RowStyle(SizeType.Absolute, 44));
            page.Controls.Add(state, 0, 0);
            page.Controls.Add(detail, 0, 1);
            page.Controls.Add(tabs, 0, 2);
            page.Controls.Add(actions, 0, 3);
            page.Controls.Add(message, 0, 4);
            Controls.Add(page);
        }

        static void AddTab(TabControl tabs, string title, Control content)
        {
            var tab = new TabPage(title) { UseVisualStyleBackColor = true };
            tab.Controls.Add(content);
            tabs.TabPages.Add(tab);
        }

        void Say(string text, Color color)
        {
            message.ForeColor = color;
            message.Text = text;
        }

        async Task Working(string doing, Func<Task> work)
        {
            if (busy) return;
            busy = true;
            foreach (var button in new[] { test, refresh, save, stop }) button.Enabled = false;
            Say(doing, Quiet);
            try { await work(); }
            catch (Exception error) { Say(error.Message, Bad); }
            finally
            {
                busy = false;
                foreach (var button in new[] { test, refresh, save, stop }) button.Enabled = true;
            }
        }

        async Task Start()
        {
            var config = bridge.Config();
            var chosen = new List<string>();
            if (config != null)
            {
                address.Text = Value(config, "scribeUrl");
                key.Text = Value(config, "bridgeKey");
                var list = config.ContainsKey("allowedPorts") ? config["allowedPorts"] as IEnumerable : null;
                if (list != null) chosen.AddRange(list.Cast<object>().Select(p => p.ToString()));
                full.Checked = SavedMode() == Bridge.Full;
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
                Say(notice, Quiet);
            });
        }

        async Task LoadMachines()
        {
            await Working("Loading the analyzers from Scribe…", async delegate
            {
                var config = Entered();
                ShowMachines(await Task.Run(() => bridge.Check(config)));
                Say("", Quiet);
            });
        }

        void ShowMachines(IDictionary<string, object> check)
        {
            machines.Show(((object[])check["analyzers"]).Cast<IDictionary<string, object>>());
            foreach (var port in machines.NetworkPorts())
            {
                var at = portNames.IndexOf(port.Key);
                if (at < 0) AddPort(port.Key, port.Value, false);
                else
                {
                    var ticked = ports.GetItemChecked(at);
                    ports.Items[at] = port.Value;
                    ports.SetItemChecked(at, ticked);
                }
            }
        }

        static string Value(IDictionary<string, object> from, string name)
        {
            object value;
            return from != null && from.TryGetValue(name, out value) && value != null ? value.ToString() : "";
        }

        string SavedMode() { return Value(bridge.Config(), "mode") == Bridge.Full ? Bridge.Full : Bridge.ReadOnly; }

        List<string> Ticked() { return ports.CheckedIndices.Cast<int>().Select(i => portNames[i]).ToList(); }

        async Task LoadPorts(List<string> chosen)
        {
            await Working("Looking for COM ports…", async delegate
            {
                var found = await Task.Run(() => bridge.Ports());
                ports.Items.Clear();
                portNames.Clear();
                foreach (var port in found) AddPort(port.Key, port.Value, chosen.Contains(port.Key));
                foreach (var missing in chosen.Where(p => found.All(f => f.Key != p))) AddPort(missing, missing + " (not plugged in)", true);
                Say(found.Count == 0 ? "No COM ports found. Plug in the new adapter, then press Refresh ports." : "", Quiet);
            });
        }

        void AddPort(string port, string label, bool ticked)
        {
            portNames.Add(port);
            ports.Items.Add(label, ticked);
        }

        IDictionary<string, object> Entered()
        {
            Uri uri;
            if (!Uri.TryCreate(address.Text.Trim(), UriKind.Absolute, out uri) || (uri.Scheme != "https" && !uri.IsLoopback))
            {
                throw new InvalidOperationException("Enter the full Scribe address, starting with https://");
            }
            if (!Regex.IsMatch(key.Text.Trim(), "^glb_[a-f0-9]{12}_[A-Za-z0-9_-]{43}$"))
            {
                throw new InvalidOperationException("Paste the whole bridge key from Scribe → Settings → Lab → Bridges.");
            }
            var config = bridge.Config() ?? new Dictionary<string, object>();
            config["scribeUrl"] = uri.GetLeftPart(UriPartial.Authority);
            config["bridgeKey"] = key.Text.Trim();
            config["allowedPorts"] = Ticked();
            config["mode"] = full.Checked ? Bridge.Full : Bridge.ReadOnly;
            config["lines"] = machines.Lines();
            config["settings"] = settings.Values();
            return config;
        }

        static List<string> Problems(IDictionary<string, object> check)
        {
            return ((object[])check["analyzers"]).Cast<IDictionary<string, object>>()
                .Where(a => Value(a, "problem") != "").Select(a => Value(a, "name") + ": " + Value(a, "problem")).ToList();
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
                if (problems.Count > 0) Say("Connected to Scribe, but: " + string.Join("  ", problems), Bad);
                else Say("Connected to Scribe. " + count + (count == 1 ? " analyzer is" : " analyzers are") + " set up for this PC.", Good);
            });
        }

        bool ConfirmPorts(List<string> chosen)
        {
            var saved = bridge.Config();
            var list = saved != null && saved.ContainsKey("allowedPorts") ? saved["allowedPorts"] as IEnumerable : null;
            var before = list == null ? new List<string>() : list.Cast<object>().Select(p => p.ToString()).ToList();
            var added = chosen.Except(before).ToList();
            if (added.Count == 0) return true;
            return MessageBox.Show(this,
                "This app will open " + string.Join(", ", added) + ".\n\nIs it certain that HealthRay does not use " + (added.Count == 1 ? "this port" : "any of these ports") + "?",
                "Check the ports", MessageBoxButtons.YesNo, MessageBoxIcon.Warning, MessageBoxDefaultButton.Button2) == DialogResult.Yes;
        }

        async Task SaveAndStart()
        {
            await Working("Checking the settings…", async delegate
            {
                var config = Entered();
                var chosen = Ticked();
                if (chosen.Count == 0) throw new InvalidOperationException("Tick the port of at least one analyzer on the Setup tab.");
                if (!ConfirmPorts(chosen))
                {
                    Say("Nothing was changed.", Quiet);
                    return;
                }
                if (full.Checked && SavedMode() != Bridge.Full)
                {
                    using (var dialog = new FullModeDialog())
                    {
                        if (dialog.ShowDialog(this) != DialogResult.OK)
                        {
                            readOnly.Checked = true;
                            Say("Nothing was changed. The mode is still Read only.", Quiet);
                            return;
                        }
                    }
                }
                var problems = await CheckBeforeSaving(config);
                if (problems == null)
                {
                    Say("Nothing was changed.", Quiet);
                    return;
                }
                Say("Starting…", Quiet);
                await Task.Run(delegate
                {
                    bridge.Save(config);
                    bridge.Service("start");
                });
                if (problems.Count > 0) Say("Started, but: " + string.Join("  ", problems), Bad);
                else Say("Saved and started in " + (full.Checked ? "Full" : "Read only") + " mode. You can close this window; the bridge keeps running.", Good);
            });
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
            var answer = MessageBox.Show(this,
                unreachable + ".\n\nSave these settings and start anyway? Results wait on this PC until Scribe answers.",
                "Scribe is not answering", MessageBoxButtons.YesNo, MessageBoxIcon.Warning, MessageBoxDefaultButton.Button2);
            return answer == DialogResult.Yes ? new List<string> { unreachable } : null;
        }

        async Task StopBridge()
        {
            await Working("Stopping…", async delegate
            {
                await Task.Run(() => bridge.Service("stop"));
                Say("Stopped. It stays off after a restart until you press Save and start.", Quiet);
            });
            ShowStatus();
        }

        void OpenLog()
        {
            if (!File.Exists(bridge.LogPath))
            {
                Say("There is no log yet.", Quiet);
                return;
            }
            Process.Start(new ProcessStartInfo("notepad.exe", "\"" + bridge.LogPath + "\""));
        }

        static DateTime? When(string text)
        {
            DateTime at;
            return DateTime.TryParse(text, null, System.Globalization.DateTimeStyles.RoundtripKind, out at) ? at.ToLocalTime() : (DateTime?)null;
        }

        static string Connection(string link, string mode)
        {
            switch (link)
            {
                case "connected": return "Receiving";
                case "listening": return mode == "listen" ? "Nothing heard yet" : "Waiting";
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

        void ShowStatus()
        {
            var status = bridge.Status();
            var updated = When(Value(status, "updatedAt"));
            var running = status != null && Value(status, "running") == "True" && updated != null && (DateTime.Now - updated.Value).Duration().TotalSeconds < 20;
            analyzers.BeginUpdate();
            analyzers.Items.Clear();
            if (!running)
            {
                state.ForeColor = Bad;
                state.Text = "Not running";
                detail.Text = bridge.Config() == null ? "Fill in the three steps below, then press Save and start." : "No results are being read. Press Save and start.";
                analyzers.EndUpdate();
                return;
            }
            var isFull = Value(status, "mode") == Bridge.Full;
            state.ForeColor = Good;
            state.Text = isFull ? "Running: Full mode" : "Running: Read only";
            var scribe = (IDictionary<string, object>)status["scribe"];
            var outbox = (IDictionary<string, object>)status["outbox"];
            var contact = When(Value(scribe, "contactAt"));
            var text = Value(scribe, "error") != "" ? "Scribe not reachable: " + Value(scribe, "error") : contact == null ? "Connecting to Scribe…" : "Scribe connected at " + contact.Value.ToString("h:mm tt");
            detail.ForeColor = Value(scribe, "error") != "" || Value(outbox, "dead") != "0" ? Bad : Quiet;
            detail.Text = text + "   •   Waiting to send: " + Value(outbox, "pending") + "   •   Refused by Scribe: " + Value(outbox, "dead");
            foreach (IDictionary<string, object> a in (object[])status["analyzers"])
            {
                var last = When(Value(a, "lastMessageAt"));
                var problem = Value(a, "problem");
                if (problem == "" && Value(a, "discarded") != "0") problem = Value(a, "discarded") + " message(s) missed";
                var row = new ListViewItem(new[]
                {
                    Value(a, "name"), Value(a, "port"), Doing(Value(a, "mode")),
                    Value(a, "problem") != "" ? "Port problem" : Connection(Value(a, "linkState"), Value(a, "mode")),
                    last == null ? "None yet" : last.Value.ToString("d MMM h:mm tt"), problem,
                });
                row.ToolTipText = problem;
                if (problem != "") row.ForeColor = Bad;
                analyzers.Items.Add(row);
            }
            analyzers.EndUpdate();
        }
    }
}
