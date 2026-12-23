using System;
using System.Collections.Generic;
using System.Drawing;
using System.Linq;
using System.Windows.Forms;

namespace GiniLabBridge
{
    class Tile : Card
    {
        readonly Txt value = new Txt("–", Theme.Section);

        public Tile(string title, string help) : base(6)
        {
            Padding = new Padding(Theme.Px(16), Theme.Px(12), Theme.Px(12), Theme.Px(14));
            Controls.Add(Ui.Heading(title, help, Theme.Small));
            Controls.Add(value);
        }

        public void Show(string text, Color color)
        {
            value.Text = text;
            value.ForeColor = color;
        }
    }

    class OverviewPage : Page
    {
        readonly Txt state = new Txt("", Theme.Title);
        readonly Txt detail = new Txt("", Theme.Body, Theme.Quiet);
        readonly Card hero;
        readonly Tile mode = new Tile("Mode", "Live receives results and replies to the analyzers. Listen only just listens and never replies. Change it on the Mode page.");
        readonly Tile scribe = new Tile("Scribe", "The last time this PC reached Scribe. If Scribe cannot be reached, results wait safely on this PC.");
        readonly Tile waiting = new Tile("Waiting to send", "Results saved on this PC that Scribe does not have yet. They are sent by themselves; normally this is 0.");
        readonly Tile refused = new Tile("Refused by Scribe", "Results that Scribe did not accept. They are kept on this PC. Open the log on the Help page to see why.");
        readonly Card steps;
        readonly Stack rows = new Stack(10);
        readonly Dictionary<string, Badge> marks = new Dictionary<string, Badge>();
        string shown = "";

        public OverviewPage(Action<Glyph> go) : base("Overview", "What the bridge is doing right now")
        {
            hero = new Card(4, state, detail);
            var tiles = new Row(12) { Stretch = true }.Fill(mode).Fill(scribe).Fill(waiting).Fill(refused);
            steps = new Card(12, new Txt("Get started", Theme.Section));
            AddStep("Connect to Scribe", "Enter the Scribe address and paste the bridge key.", Glyph.Connection, go);
            AddStep("Choose the ports", "Tick only the ports the analyzers are connected to.", Glyph.Ports, go);
            AddStep("Check the mode", "Live for daily use. Listen only for testing.", Glyph.Mode, go);
            steps.Controls.Add(new Txt("Then press Save and start at the bottom of this window.", Theme.Body, Theme.Quiet));
            var list = new Card(12, Ui.Heading("Analyzers", "Each analyzer set up for this PC in Scribe, the port it uses, and whether the machine is really answering. An open port alone does not mean the machine is connected.", Theme.Section), rows);
            Add(hero, tiles, steps, list);
        }

        static Stack Time(string title, string at)
        {
            return new Stack(0, new Txt(title, Theme.Small, Theme.Quiet), new Txt(at, Theme.Body));
        }

        void AddStep(string title, string about, Glyph page, Action<Glyph> go)
        {
            var open = new ActionButton("Open", Look.Link) { AccessibleName = "Open " + title };
            open.Click += delegate { go(page); };
            var mark = new Badge("To do", Theme.Warn, Theme.WarnSoft);
            marks[title] = mark;
            steps.Controls.Add(new Row(12).Fixed(mark, 64).Fill(new Stack(0, new Txt(title, Theme.Strong), new Txt(about, Theme.Small, Theme.Quiet))).Auto(open));
        }

        public void ShowSteps(bool connected, bool ports)
        {
            Mark("Connect to Scribe", connected);
            Mark("Choose the ports", ports);
            Mark("Check the mode", connected && ports);
        }

        void Mark(string step, bool done)
        {
            if (done) marks[step].Show("Done", Theme.Good, Theme.GoodSoft);
            else marks[step].Show("To do", Theme.Warn, Theme.WarnSoft);
        }

        public void ShowState(bool running, string title, string about, bool trouble)
        {
            state.Text = title;
            state.ForeColor = running ? Theme.Good : Theme.Bad;
            detail.Text = about;
            detail.ForeColor = trouble ? Theme.Bad : Theme.Quiet;
            hero.Tint(running ? Theme.GoodSoft : Theme.BadSoft, running ? Color.FromArgb(187, 231, 202) : Color.FromArgb(248, 205, 205));
            Display(steps, !running);
        }

        public void ShowTiles(string modeText, string scribeText, bool scribeWell, string waitingText, string refusedText)
        {
            mode.Show(modeText, Theme.Ink);
            scribe.Show(scribeText, scribeWell ? Theme.Ink : Theme.Bad);
            waiting.Show(waitingText, Theme.Ink);
            refused.Show(refusedText, refusedText == "0" || refusedText == "–" ? Theme.Ink : Theme.Bad);
        }

        public void ShowAnalyzers(List<string[]> analyzers, string empty)
        {
            var next = empty + string.Join("\n", analyzers.Select(a => string.Join("\t", a)));
            if (next == shown) return;
            shown = next;
            var old = rows.Controls.Cast<Control>().ToList();
            rows.Controls.Clear();
            foreach (var control in old) control.Dispose();
            if (analyzers.Count == 0) rows.Controls.Add(new Txt(empty, Theme.Body, Theme.Quiet));
            foreach (var a in analyzers)
            {
                var bad = a[5] != "";
                var well = a[3] == "Machine connected";
                var name = new Stack(0, new Txt(a[0], Theme.Strong), new Txt(a[1] + "  •  " + a[2], Theme.Small, Theme.Quiet));
                var badge = new Badge(a[3], bad ? Theme.Bad : well ? Theme.Good : Theme.Warn, bad ? Theme.BadSoft : well ? Theme.GoodSoft : Theme.WarnSoft);
                var times = new Row(12).Fill(Time("Machine last answered", a[6])).Fill(Time("Tests last sent", a[7])).Fill(Time("Last result", a[4]));
                var line = new Stack(6, new Row(12).Fill(name).Fixed(badge, 170), times);
                if (bad) line.Controls.Add(new Txt(a[5], Theme.Small, Theme.Bad));
                rows.Controls.Add(line);
            }
        }
    }

    class ActivityPage : Page
    {
        public readonly ActionButton Log = new ActionButton("Open full log", Look.Secondary);
        readonly Grid orders = new Grid("Tests sent to the machines", 290, new[] { "Time", "Machine", "Tube", "Tests", "Status" }, new[] { 17, 12, 11, 27, 33 });
        readonly Grid log = new Grid("Log", 250, new[] { "Time", "What happened" }, new[] { 17, 83 });
        readonly Txt noOrders = new Txt("No tests have been sent yet. Print a sample label in Scribe; its tests appear here within a few seconds.", Theme.Body, Theme.Quiet);
        readonly Txt noLog = new Txt("The log is empty. It fills once the bridge is running.", Theme.Body, Theme.Quiet);
        readonly Card sent;
        readonly Card happened;

        public ActivityPage() : base("Activity", "Tests sent to the machines, and what the bridge did")
        {
            sent = new Card(10, Ui.Heading("Tests sent to the machines", "Every order this PC gave to a machine in the last 7 days, newest first. Sent means the machine confirmed it received the order. Point at a line to read all of it.", Theme.Section), noOrders, orders);
            happened = new Card(10, Ui.Heading("Log", "The latest messages, newest first. Problems are in orange or red. It has no patient names and no results.", Theme.Section), noLog, log,
                new Row(8).Auto(Log).Auto(new InfoButton("Open full log", "Opens the whole log in Notepad, so you can send it to the developer.")));
            Add(sent, happened);
        }

        public void Show(List<Cell[]> orderLines, List<Cell[]> logLines)
        {
            Put(sent, orders, noOrders, orderLines);
            Put(happened, log, noLog, logLines);
            Arrange();
        }

        static void Put(Card card, Grid grid, Txt empty, List<Cell[]> lines)
        {
            card.Display(empty, lines.Count == 0);
            card.Display(grid, lines.Count > 0);
            grid.Fill(lines);
        }
    }

    class ConnectionPage : Page
    {
        public readonly TextBox Address = new TextBox { BorderStyle = BorderStyle.None, Text = "https://scribe.ginihealth.com" };
        public readonly TextBox Key = new TextBox { BorderStyle = BorderStyle.None, UseSystemPasswordChar = true };
        public readonly ActionButton Test = new ActionButton("Test connection", Look.Secondary);

        public ConnectionPage() : base("Connection", "Where the results are sent")
        {
            Add(new Card(16,
                Ui.Field("Scribe address", "The website that your team opens for Scribe, starting with https://. Results are sent here and nowhere else.", Address),
                Ui.Field("Bridge key", "The password that lets this PC send results. Get it in Scribe → Settings → Lab → Bridges → Issue key. Scribe shows it only once. Never share it in a chat or email.", Key),
                new Row(8).Auto(Test).Auto(new InfoButton("Test connection", "Checks the address and the key, and lists the analyzers set up for this PC. It opens no COM port, so it cannot disturb an analyzer."))));
        }
    }

    class PortsPage : Page
    {
        public readonly ActionButton Rescan = new ActionButton("Refresh ports", Look.Secondary);
        readonly Stack rows = new Stack(8);
        readonly Txt empty = new Txt("No COM ports found. Plug in the new adapter, then press Refresh ports.", Theme.Body, Theme.Quiet);
        public event EventHandler Changed = delegate { };

        public PortsPage() : base("Ports", "Which ports this app is allowed to open")
        {
            rows.Controls.Add(empty);
            Add(Ui.Notice("Tick only the ports the analyzers are connected to. Only one program can open a port, so close any other lab program that uses it first.", Theme.Warn, Theme.WarnSoft),
                new Card(14,
                    Ui.Heading("Ports on this PC", "Each cable or USB adapter has a COM number. To find yours, look at this list, plug in the new adapter and press Refresh ports. The port that was not there before is yours.", Theme.Section),
                    rows,
                    new Row(8).Auto(Rescan).Auto(new InfoButton("Refresh ports", "Looks again for ports after you plug in an adapter. It only reads the list and opens nothing."))));
        }

        IEnumerable<PortRow> Rows { get { return rows.Controls.OfType<PortRow>(); } }
        public List<string> Ticked { get { return Rows.Where(r => r.Checked).Select(r => r.Port).ToList(); } }

        public void Clear()
        {
            foreach (var row in Rows.ToList())
            {
                rows.Controls.Remove(row);
                row.Dispose();
            }
            rows.Display(empty, true);
            Arrange();
        }

        public void Put(string port, string label, bool ticked, bool missing = false)
        {
            var row = Rows.FirstOrDefault(r => r.Port == port);
            if (row != null)
            {
                var at = rows.Controls.GetChildIndex(row);
                ticked = row.Checked;
                rows.Controls.Remove(row);
                row.Dispose();
                row = Make(port, label, ticked, missing);
                rows.Controls.Add(row);
                rows.Controls.SetChildIndex(row, at);
            }
            else rows.Controls.Add(Make(port, label, ticked, missing));
            rows.Display(empty, false);
            Arrange();
        }

        PortRow Make(string port, string label, bool ticked, bool missing)
        {
            var row = new PortRow(port, label, ticked, missing);
            row.CheckedChanged += delegate { Changed(this, EventArgs.Empty); };
            return row;
        }
    }

    class ModePage : Page
    {
        public readonly ModeOption Full = new ModeOption("Live", "For daily use",
            "Receives results and replies to the analyzers. Each analyzer follows its mode in Scribe. Needs a normal two-way cable.") { Checked = true };
        public readonly ModeOption ReadOnly = new ModeOption("Listen only (testing)", "For testing a cable or an analyzer",
            "Only listens. It never replies to an analyzer, whatever is chosen in Scribe. Values are view only in Scribe. Needs a listen-only tap cable.");

        public ModePage() : base("Mode", "What this app may do with the analyzers")
        {
            Add(new Stack(12, Ui.Heading("Mode on this PC", "This applies to every analyzer on this PC and wins over the mode chosen in Scribe. Turning on Live asks you to confirm.", Theme.Section), Full, ReadOnly),
                new Card(10,
                    Ui.Heading("Modes in Scribe", "Each analyzer also has its own mode in Scribe → Settings → Lab → Analyzers. This page is the safety lock for the whole PC.", Theme.Section),
                    Line("Off", "The port stays closed. Use it while setting up."),
                    Line("Listen only", "Receives results and never replies. Use it for testing."),
                    Line("Results only", "Receives results and replies. Works only in Live mode."),
                    Line("Host query", "Also tells the analyzer which tests to run. Works only in Live mode.")));
        }

        static Row Line(string name, string about)
        {
            return new Row(12) { AlignTop = true }.Fixed(new Txt(name, Theme.Strong), 110).Fill(new Txt(about, Theme.Body, Theme.Quiet));
        }
    }

    class LineField
    {
        public string Name;
        public string Label;
        public string Help;
        public Control Input;
        public Txt Note;
        public string FromScribe;

        public string Entered { get { return Input.Text.Trim(); } }
        public bool Changed { get { return Entered != "" && Entered != FromScribe; } }
    }

    class Machine
    {
        public string Id;
        public string Name;
        public string Transport;
        public Card Card;
        public Badge Badge;
        public List<LineField> Fields = new List<LineField>();
        public LineField Field(string name) { return Fields.FirstOrDefault(f => f.Name == name); }
    }

    class MachinesPage : Page
    {
        static readonly string[][] Known =
        {
            new[] { "host", "Address", "The analyzer's network address, such as 192.168.1.40. Used only when this PC connects to the analyzer over the network." },
            new[] { "port", "Port", "The COM port of this analyzer's new adapter, such as COM7. It must also be ticked on the Ports page." },
            new[] { "baud", "Speed", "How fast the analyzer sends, also called the baud rate. It must match the analyzer's own setting. Usually 9600." },
            new[] { "dataBits", "Data bits", "How many bits make up each character. It must match the analyzer's own setting. Usually 8." },
            new[] { "parity", "Parity", "A simple error check on each character. It must match the analyzer's own setting. Usually none." },
            new[] { "stopBits", "Stop bits", "The gap after each character. It must match the analyzer's own setting. Usually 1." },
        };
        readonly List<Machine> machines = new List<Machine>();
        readonly Card empty;
        readonly Row tools;
        IDictionary<string, object> choices = new Dictionary<string, object>();
        IDictionary<string, object> saved = new Dictionary<string, object>();

        public MachinesPage() : base("Machines", "How each analyzer is connected to this PC")
        {
            var reset = new ActionButton("Use Scribe's values for all", Look.Secondary);
            reset.Click += delegate { Fill(new Dictionary<string, object>()); };
            empty = new Card(4, new Txt("No analyzers yet", Theme.Section),
                new Txt("Add them in Scribe → Settings → Lab → Analyzers, then press Test connection on the Connection page.", Theme.Body, Theme.Quiet));
            tools = new Row(8).Auto(reset).Auto(new InfoButton("Use Scribe's values for all", "Undoes every change made on this page, for all analyzers. It takes effect after Save and start."));
            Add(Ui.Notice("These values come from Scribe. Change one only if this PC needs something different; the change is used on this PC only.", Theme.Ink, Theme.IndigoSoft), empty, tools);
            Display(tools, false);
        }

        public void Prepare(IDictionary<string, object> lineChoices, IDictionary<string, object> savedLines)
        {
            choices = lineChoices;
            saved = savedLines;
        }

        public void Show(IEnumerable<IDictionary<string, object>> analyzers)
        {
            var current = machines.Count == 0 ? saved : Lines();
            foreach (var machine in machines) Remove(machine.Card);
            machines.Clear();
            foreach (var analyzer in analyzers) machines.Add(Build(analyzer));
            Add(machines.Select(m => (Control)m.Card).ToArray());
            Display(empty, machines.Count == 0);
            Display(tools, machines.Count > 0);
            Fill(current);
            Arrange();
        }

        static string Read(IDictionary<string, object> from, string name)
        {
            object value;
            return from.TryGetValue(name, out value) && value != null ? value.ToString() : "";
        }

        static bool Used(string transport, string field)
        {
            if (field == "port") return true;
            return field == "host" ? transport == "tcp-client" : transport == "serial";
        }

        Machine Build(IDictionary<string, object> analyzer)
        {
            var line = (IDictionary<string, object>)analyzer["scribeLine"];
            var machine = new Machine { Id = analyzer["id"].ToString(), Name = analyzer["name"].ToString(), Transport = Read(line, "transport") };
            foreach (var known in Known.Where(k => Used(machine.Transport, k[0])))
            {
                var field = new LineField { Name = known[0], Label = known[1], Help = known[2], FromScribe = Read(line, known[0]), Note = new Txt("From Scribe", Theme.Small, Theme.Quiet) };
                field.Input = choices.ContainsKey(field.Name) ? (Control)Choice(field) : new TextBox { BorderStyle = BorderStyle.None };
                field.Input.TextChanged += delegate { Mark(machine); };
                var list = field.Input as ChoiceInput;
                if (list != null) list.SelectedIndexChanged += delegate { Mark(machine); };
                machine.Fields.Add(field);
            }
            machine.Badge = new Badge("Changed on this PC", Theme.Warn, Theme.WarnSoft);
            var reset = new ActionButton("Use Scribe's values", Look.Link) { AccessibleName = "Use Scribe's values for " + machine.Name };
            reset.Click += delegate { Fill(machine, new Dictionary<string, object>()); };
            var kind = machine.Transport == "serial" ? "Serial cable" : machine.Transport == "tcp-server" ? "Network: the analyzer connects to this PC" : "Network: this PC connects to the analyzer";
            var card = new Card(14, new Row(10).Fill(new Stack(0, new Txt(machine.Name, Theme.Section), new Txt(kind, Theme.Small, Theme.Quiet))).Auto(machine.Badge).Auto(reset));
            for (var at = 0; at < machine.Fields.Count; at += 3)
            {
                var row = new Row(16) { AlignTop = true };
                for (var i = at; i < at + 3; i++)
                {
                    if (i >= machine.Fields.Count) row.Fill(new Txt(""));
                    else
                    {
                        var field = Ui.Field(machine.Fields[i].Label, machine.Fields[i].Help, machine.Fields[i].Input);
                        machine.Fields[i].Input.AccessibleName = machine.Name + ", " + machine.Fields[i].Label;
                        field.Controls.Add(machine.Fields[i].Note);
                        row.Fill(field);
                    }
                }
                card.Controls.Add(row);
            }
            var problem = Read(analyzer, "problem");
            if (problem != "") card.Controls.Add(new Txt("Needs attention: " + problem, Theme.Body, Theme.Bad));
            machine.Card = card;
            return machine;
        }

        ChoiceInput Choice(LineField field)
        {
            var input = new ChoiceInput();
            foreach (var choice in (object[])choices[field.Name]) input.Items.Add(choice.ToString());
            if (field.FromScribe != "" && !input.Items.Contains(field.FromScribe)) input.Items.Add(field.FromScribe);
            return input;
        }

        void Fill(IDictionary<string, object> lines)
        {
            foreach (var machine in machines)
            {
                object found;
                Fill(machine, lines.TryGetValue(machine.Id, out found) ? (IDictionary<string, object>)found : new Dictionary<string, object>());
            }
        }

        void Fill(Machine machine, IDictionary<string, object> changed)
        {
            foreach (var field in machine.Fields)
            {
                var value = Read(changed, field.Name);
                if (value == "") value = field.FromScribe;
                var list = field.Input as ChoiceInput;
                if (list == null) field.Input.Text = value;
                else list.SelectedIndex = list.Items.IndexOf(value);
            }
            Mark(machine);
        }

        static void Mark(Machine machine)
        {
            foreach (var field in machine.Fields)
            {
                field.Note.Text = field.Changed ? "Changed. Scribe: " + (field.FromScribe == "" ? "empty" : field.FromScribe) : "From Scribe";
                field.Note.ForeColor = field.Changed ? Theme.Warn : Theme.Quiet;
            }
            machine.Badge.Visible = machine.Fields.Any(f => f.Changed);
        }

        public IDictionary<string, object> Lines()
        {
            if (machines.Count == 0) return saved;
            var lines = new Dictionary<string, object>();
            foreach (var machine in machines)
            {
                var line = new Dictionary<string, object>();
                foreach (var field in machine.Fields.Where(f => f.Changed))
                {
                    int number;
                    line[field.Name] = choices.ContainsKey(field.Name) && int.TryParse(field.Entered, out number) ? (object)number : field.Entered;
                }
                if (line.Count > 0) lines[machine.Id] = line;
            }
            return lines;
        }

        public IEnumerable<KeyValuePair<string, string>> NetworkPorts()
        {
            return machines.Where(m => m.Transport == "tcp-server" && IsNetworkPort(m.Field("port").Entered))
                .Select(m => new KeyValuePair<string, string>(m.Field("port").Entered, NetworkLabel(m.Field("port").Entered, m.Name)));
        }

        public static bool IsNetworkPort(string port)
        {
            int number;
            return int.TryParse(port, out number) && number > 0 && number <= 65535;
        }

        public static string NetworkLabel(string port, string machine)
        {
            return "Network port " + port + (machine == "" ? "" : " (" + machine + ")");
        }
    }

    class SettingsPage : Page
    {
        readonly Dictionary<string, Control> inputs = new Dictionary<string, Control>();
        readonly Dictionary<string, object> defaults = new Dictionary<string, object>();
        IDictionary<string, object> saved = new Dictionary<string, object>();

        public SettingsPage() : base("Settings", "Fine tuning. The defaults suit most labs")
        {
            var reset = new ActionButton("Reset all to defaults", Look.Secondary);
            reset.Click += delegate { Fill(new Dictionary<string, object>()); };
            Add(new Row(8).Auto(reset).Auto(new InfoButton("Reset all to defaults", "Puts every setting on this page back to its default. It does not touch the connection, ports, mode or machines. It takes effect after Save and start.")));
        }

        public void Prepare(object[] groups, IDictionary<string, object> savedSettings)
        {
            saved = savedSettings;
            foreach (IDictionary<string, object> group in groups)
            {
                var card = new Card(10, new Stack(0, new Txt(group["group"].ToString(), Theme.Section), new Txt(group["about"].ToString(), Theme.Small, Theme.Quiet)));
                foreach (IDictionary<string, object> item in (object[])group["items"]) card.Controls.Add(Line(item));
                Add(card);
            }
            Fill(saved);
            Arrange();
        }

        Row Line(IDictionary<string, object> item)
        {
            var key = item["key"].ToString();
            var label = item["label"].ToString();
            var isSwitch = item["type"].ToString() == "boolean";
            var note = isSwitch
                ? "Default " + ((bool)item["default"] ? "on" : "off")
                : "Default " + item["default"] + "  •  " + item["min"] + " to " + item["max"];
            var input = isSwitch ? (Control)new Toggle(label) : new NumberInput(label, Convert.ToInt32(item["min"]), Convert.ToInt32(item["max"]));
            defaults[key] = item["default"];
            inputs[key] = input;
            return new Row(12)
                .Fill(new Stack(1, Ui.Heading(label, item["help"].ToString(), Theme.Body), new Txt(note, Theme.Small, Theme.Quiet)))
                .Fixed(input, 104)
                .Fixed(new Txt(isSwitch ? "" : item["unit"].ToString(), Theme.Body, Theme.Quiet) { TextAlign = ContentAlignment.MiddleLeft }, 64);
        }

        void Fill(IDictionary<string, object> values)
        {
            foreach (var key in inputs.Keys)
            {
                var value = values.ContainsKey(key) ? values[key] : defaults[key];
                var toggle = inputs[key] as Toggle;
                if (toggle != null)
                {
                    toggle.Checked = Convert.ToBoolean(value);
                    continue;
                }
                ((NumberInput)inputs[key]).Value = Convert.ToInt32(value);
            }
        }

        public IDictionary<string, object> Values()
        {
            if (inputs.Count == 0) return saved;
            var values = new Dictionary<string, object>();
            foreach (var key in inputs.Keys)
            {
                var toggle = inputs[key] as Toggle;
                var value = toggle != null ? (object)toggle.Checked : ((NumberInput)inputs[key]).Value;
                if (!value.Equals(defaults[key])) values[key] = value;
            }
            return values;
        }
    }

    class HelpPage : Page
    {
        public readonly ActionButton Log = new ActionButton("Open log", Look.Secondary);

        public HelpPage() : base("Help", "Step by step, and what to do when something is wrong")
        {
            Add(Guide("Set up this PC",
                    "In Scribe → Settings → Lab, add a bridge and issue its key. Add each analyzer on its COM port with mode Off.",
                    "On the Connection page, enter the address and the key, then press Test connection.",
                    "On the Ports page, tick the analyzers' ports. Choose Live on the Mode page.",
                    "Press Save and start.",
                    "In Scribe, change each analyzer to Results only or Host query, one at a time.",
                    "Run one QC and one patient sample, and check each value in Lab station → Analyzer results against the analyzer screen."),
                Guide("Every day",
                    "Keep this PC on and online. The bridge runs in the background, also after a restart.",
                    "Run QC on each analyzer before patient samples. Scribe warns when no QC has run today.",
                    "Check and verify results in Lab station → Analyzer results. Link tubes with outside labels to their patient there."),
                Guide("After the internet or this PC was down",
                    "Results received while Scribe was unreachable are kept on this PC and sent by themselves when it is back.",
                    "If this PC itself was off, re-send the missed results from the analyzer's own result list.",
                    "Check Lab station → Analyzer results → Messages that need attention for anything that could not be read."),
                new Card(10, new Txt("When something is wrong", Theme.Section),
                    Fix("Machine not answering", "The port is open but the machine did not reply. Check that Host Communication is on at the machine, the cable is in place at both ends, and the speed and parity match on the Machines page."),
                    Fix("Not heard yet", "The machine has not spoken since the bridge started. Print one label: the Activity page then shows whether the machine took it. Check that the analyzer is not Off in Scribe, that its port is ticked, and that the cable is firmly in place at both ends."),
                    Fix("Port problem", "The adapter is unplugged, or another program uses the port. Close the other program, then press Save and start."),
                    Fix("Unreadable bytes in the log", "Speed, data bits, parity or stop bits do not match the analyzer. Check them on the Machines page."),
                    Fix("Scribe not reachable", "Check the internet on this PC. Results wait here and are sent by themselves."),
                    new Row(8).Auto(Log).Auto(new InfoButton("Open log", "Shows what the bridge did and any errors, in Notepad. It has no patient names and no results, so you can send it to the developer."))));
        }

        static Card Guide(string title, params string[] steps)
        {
            var card = new Card(10, new Txt(title, Theme.Section));
            for (var i = 0; i < steps.Length; i++)
            {
                card.Controls.Add(new Row(12) { AlignTop = true }.Fixed(new Badge((i + 1).ToString(), Theme.Indigo, Theme.IndigoSoft), 30).Fill(new Txt(steps[i])));
            }
            return card;
        }

        static Stack Fix(string problem, string answer)
        {
            return new Stack(0, new Txt(problem, Theme.Strong), new Txt(answer, Theme.Body, Theme.Quiet));
        }
    }

    class FullModeDialog : ThemedDialog
    {
        public FullModeDialog() : base("Turn on Live mode?",
            "In Live mode this app replies to the analyzers on the ticked ports. No other program may be connected to these analyzers at the same time, or results can be lost.\n\nEach analyzer needs a normal two-way cable, and Results only or Host query chosen in Scribe.",
            "Turn on Live mode", "Keep Listen only")
        {
            var alone = new CheckBox { Font = Theme.Body, Height = Theme.Px(44), Width = Theme.Px(452), Text = "No other program is connected to these analyzers" };
            alone.CheckedChanged += delegate { Accept.Enabled = alone.Checked; };
            Accept.Enabled = false;
            Content.Controls.Add(alone);
        }
    }
}
