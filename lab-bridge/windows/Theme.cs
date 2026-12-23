using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Linq;
using System.Windows.Forms;

namespace GiniLabBridge
{
    static class Theme
    {
        public static readonly Color Indigo = Color.FromArgb(43, 0, 211);
        public static readonly Color IndigoDark = Color.FromArgb(33, 0, 163);
        public static readonly Color IndigoSoft = Color.FromArgb(240, 237, 255);
        public static readonly Color Orange = Color.FromArgb(242, 161, 46);
        public static readonly Color Side = Color.FromArgb(22, 11, 79);
        public static readonly Color SideActive = Color.FromArgb(47, 33, 122);
        public static readonly Color SideText = Color.FromArgb(206, 201, 238);
        public static readonly Color SideQuiet = Color.FromArgb(160, 152, 212);
        public static readonly Color Canvas = Color.FromArgb(244, 246, 249);
        public static readonly Color Ink = Color.FromArgb(15, 23, 42);
        public static readonly Color Quiet = Color.FromArgb(90, 107, 127);
        public static readonly Color Line = Color.FromArgb(226, 232, 240);
        public static readonly Color LineStrong = Color.FromArgb(203, 213, 225);
        public static readonly Color Good = Color.FromArgb(21, 128, 61);
        public static readonly Color GoodSoft = Color.FromArgb(240, 253, 244);
        public static readonly Color Bad = Color.FromArgb(185, 28, 28);
        public static readonly Color BadSoft = Color.FromArgb(254, 242, 242);
        public static readonly Color Warn = Color.FromArgb(180, 83, 9);
        public static readonly Color WarnSoft = Color.FromArgb(255, 251, 235);

        static readonly float scale = ScreenScale();
        public static readonly Font Body = new Font("Segoe UI", 9.75f);
        public static readonly Font Small = new Font("Segoe UI", 9f);
        public static readonly Font Strong = Semibold(9.75f);
        public static readonly Font Section = Semibold(11.5f);
        public static readonly Font Title = Semibold(16f);

        static float ScreenScale()
        {
            using (var graphics = Graphics.FromHwnd(IntPtr.Zero)) return Math.Max(1f, graphics.DpiX / 96f);
        }

        static Font Semibold(float size)
        {
            var font = new Font("Segoe UI Semibold", size);
            return font.Name == "Segoe UI Semibold" ? font : new Font("Segoe UI", size, FontStyle.Bold);
        }

        public static int Px(int value) { return (int)Math.Round(value * scale); }

        public static GraphicsPath Round(RectangleF box, float radius)
        {
            var path = new GraphicsPath();
            var size = Math.Min(radius * 2, Math.Min(box.Width, box.Height));
            path.AddArc(box.X, box.Y, size, size, 180, 90);
            path.AddArc(box.Right - size, box.Y, size, size, 270, 90);
            path.AddArc(box.Right - size, box.Bottom - size, size, size, 0, 90);
            path.AddArc(box.X, box.Bottom - size, size, size, 90, 90);
            path.CloseFigure();
            return path;
        }

        public static void Plate(Graphics graphics, Control control, Color fill, Color border, int radius, float thickness = 1f)
        {
            graphics.Clear(InfoButton.Surface(control));
            graphics.SmoothingMode = SmoothingMode.AntiAlias;
            var inset = thickness / 2f;
            var box = new RectangleF(inset, inset, control.Width - thickness - 0.5f, control.Height - thickness - 0.5f);
            using (var path = Round(box, Px(radius)))
            using (var brush = new SolidBrush(fill))
            using (var pen = new Pen(border, thickness))
            {
                graphics.FillPath(brush, path);
                graphics.DrawPath(pen, path);
            }
        }

        public static void FocusRing(Graphics graphics, Control control, Color color, int radius)
        {
            using (var path = Round(new RectangleF(Px(3), Px(3), control.Width - Px(6) - 1, control.Height - Px(6) - 1), Px(radius)))
            using (var pen = new Pen(color, Px(1))) graphics.DrawPath(pen, path);
        }

        public static void Write(Graphics graphics, string text, Font font, Rectangle box, Color color, TextFormatFlags flags)
        {
            TextRenderer.DrawText(graphics, text, font, box, color, flags | TextFormatFlags.NoPrefix);
        }

        public static Size Measure(string text, Font font, int width)
        {
            return TextRenderer.MeasureText(text == "" ? " " : text, font, new Size(Math.Max(1, width), int.MaxValue), TextFormatFlags.WordBreak | TextFormatFlags.NoPrefix);
        }

        public static void Tick(Graphics graphics, Rectangle box, Color color)
        {
            graphics.SmoothingMode = SmoothingMode.AntiAlias;
            using (var pen = new Pen(color, Px(2)) { StartCap = LineCap.Round, EndCap = LineCap.Round, LineJoin = LineJoin.Round })
            {
                graphics.DrawLines(pen, new[]
                {
                    new PointF(box.X + box.Width * 0.26f, box.Y + box.Height * 0.52f),
                    new PointF(box.X + box.Width * 0.44f, box.Y + box.Height * 0.70f),
                    new PointF(box.X + box.Width * 0.75f, box.Y + box.Height * 0.32f),
                });
            }
        }
    }

    interface IFit
    {
        int Fit(int width);
    }

    class Txt : Label, IFit
    {
        public Txt(string text, Font font = null, Color? color = null)
        {
            AutoSize = false;
            UseMnemonic = false;
            Margin = Padding.Empty;
            Text = text;
            Font = font ?? Theme.Body;
            ForeColor = color ?? Theme.Ink;
        }

        public int Natural { get { return Theme.Measure(Text, Font, int.MaxValue / 4).Width + Theme.Px(4); } }
        public int Fit(int width) { return Theme.Measure(Text, Font, width - Theme.Px(4)).Height + Theme.Px(1); }
    }

    class Stack : Panel, IFit
    {
        readonly HashSet<Control> hidden = new HashSet<Control>();
        protected int Gap;

        public Stack(int gap, params Control[] children)
        {
            Gap = Theme.Px(gap);
            Margin = Padding.Empty;
            DoubleBuffered = true;
            Controls.AddRange(children);
        }

        public void Display(Control child, bool shown)
        {
            if (shown) hidden.Remove(child);
            else hidden.Add(child);
            child.Visible = shown;
        }

        public int Fit(int width)
        {
            var y = Padding.Top;
            var first = true;
            foreach (Control child in Controls)
            {
                if (hidden.Contains(child)) continue;
                if (!first) y += Gap;
                first = false;
                var inner = width - Padding.Horizontal;
                var fit = child as IFit;
                var height = fit == null ? child.Height : fit.Fit(inner);
                child.SetBounds(Padding.Left, y, fit == null ? Math.Min(child.Width, inner) : inner, height);
                y += height;
            }
            return y + Padding.Bottom;
        }
    }

    class Row : Panel, IFit
    {
        readonly List<int> widths = new List<int>();
        readonly int gap;
        public bool Stretch;
        public bool AlignTop;

        public Row(int gap)
        {
            this.gap = Theme.Px(gap);
            Margin = Padding.Empty;
            DoubleBuffered = true;
        }

        public Row Fill(Control child) { return Add(child, 0); }
        public Row Auto(Control child) { return Add(child, -1); }
        public Row Fixed(Control child, int width) { return Add(child, Theme.Px(width)); }

        Row Add(Control child, int width)
        {
            widths.Add(width);
            Controls.Add(child);
            return this;
        }

        public int Fit(int width)
        {
            var sizes = new int[widths.Count];
            for (var i = 0; i < sizes.Length; i++)
            {
                var text = Controls[i] as Txt;
                sizes[i] = widths[i] > 0 ? widths[i] : widths[i] == 0 ? 0 : text != null ? text.Natural : Controls[i].Width;
            }
            var shares = widths.Count(w => w == 0);
            var spare = width - sizes.Sum() - gap * Math.Max(0, sizes.Length - 1);
            var heights = new int[sizes.Length];
            for (var i = 0; i < sizes.Length; i++)
            {
                if (widths[i] == 0) sizes[i] = Math.Max(Theme.Px(20), spare / shares);
                var fit = Controls[i] as IFit;
                heights[i] = fit == null ? Controls[i].Height : fit.Fit(sizes[i]);
            }
            var height = heights.DefaultIfEmpty(0).Max();
            var x = 0;
            for (var i = 0; i < sizes.Length; i++)
            {
                Controls[i].SetBounds(x, Stretch || AlignTop ? 0 : (height - heights[i]) / 2, sizes[i], Stretch ? height : heights[i]);
                x += sizes[i] + gap;
            }
            return height;
        }
    }

    class Card : Stack
    {
        Color border = Theme.Line;

        public Card(int gap, params Control[] children) : base(gap, children)
        {
            BackColor = Color.White;
            Padding = new Padding(Theme.Px(20), Theme.Px(16), Theme.Px(20), Theme.Px(18));
            ResizeRedraw = true;
        }

        public void Tint(Color fill, Color line)
        {
            if (BackColor == fill && border == line) return;
            BackColor = fill;
            border = line;
            Invalidate(true);
        }

        protected override void OnPaintBackground(PaintEventArgs e) { Theme.Plate(e.Graphics, this, BackColor, border, 12); }
    }

    static class Motion
    {
        class Tween
        {
            public object Key;
            public Control Owner;
            public DateTime Start;
            public double Duration;
            public bool Repeat;
            public Action<float> Step;
            public Action Done;
        }

        static readonly Timer clock = new Timer { Interval = 15 };
        static readonly List<Tween> tweens = new List<Tween>();

        static Motion() { clock.Tick += delegate { Advance(); }; }

        public static bool On { get { return SystemInformation.UIEffectsEnabled; } }

        public static void Run(object key, Control owner, int ms, Action<float> step, Action done)
        {
            Stop(key);
            if (!On || !owner.IsHandleCreated)
            {
                step(1f);
                if (done != null) done();
                return;
            }
            tweens.Add(new Tween { Key = key, Owner = owner, Start = DateTime.UtcNow, Duration = ms, Step = step, Done = done });
            clock.Start();
        }

        public static void Loop(object key, Control owner, int ms, Action<float> step)
        {
            Stop(key);
            if (!On) return;
            tweens.Add(new Tween { Key = key, Owner = owner, Start = DateTime.UtcNow, Duration = ms, Repeat = true, Step = step });
            clock.Start();
        }

        public static void Stop(object key) { tweens.RemoveAll(t => t.Key == key); }

        static void Advance()
        {
            var now = DateTime.UtcNow;
            foreach (var tween in tweens.ToList())
            {
                if (tween.Owner.IsDisposed)
                {
                    tweens.Remove(tween);
                    continue;
                }
                var t = (float)((now - tween.Start).TotalMilliseconds / tween.Duration);
                if (tween.Repeat)
                {
                    tween.Step(t - (float)Math.Floor(t));
                    continue;
                }
                if (t < 1f)
                {
                    tween.Step(t);
                    continue;
                }
                tweens.Remove(tween);
                tween.Step(1f);
                if (tween.Done != null) tween.Done();
            }
            if (tweens.Count == 0) clock.Stop();
        }

        public static float Ease(float t)
        {
            var rest = 1f - Math.Min(Math.Max(t, 0f), 1f);
            return 1f - rest * rest * rest;
        }

        public static Color Mix(Color from, Color to, float t)
        {
            t = Math.Min(Math.Max(t, 0f), 1f);
            return Color.FromArgb(
                (int)Math.Round(from.A + (to.A - from.A) * t),
                (int)Math.Round(from.R + (to.R - from.R) * t),
                (int)Math.Round(from.G + (to.G - from.G) * t),
                (int)Math.Round(from.B + (to.B - from.B) * t));
        }

        public static void FadeIn(Control text, Color from, Color to, int ms)
        {
            Run(text, text, ms, t => text.ForeColor = Mix(from, to, Ease(t)), null);
        }
    }

    class Fader
    {
        readonly Control owner;
        float level;

        public Fader(Control owner) { this.owner = owner; }

        public float Level { get { return level; } }

        public void To(bool on, int ms)
        {
            var from = level;
            var target = on ? 1f : 0f;
            if (from == target) return;
            Motion.Run(this, owner, ms, t =>
            {
                level = from + (target - from) * Motion.Ease(t);
                owner.Invalidate();
            }, null);
        }
    }

    class Page : Panel
    {
        readonly Stack stack;
        int offset;
        public readonly string Title;
        public readonly string About;

        public Page(string title, string about)
        {
            Title = title;
            About = about;
            Dock = DockStyle.Fill;
            AutoScroll = true;
            BackColor = Theme.Canvas;
            AccessibleName = title;
            stack = new Stack(16) { Padding = new Padding(Theme.Px(28), Theme.Px(4), Theme.Px(12), Theme.Px(24)) };
            Controls.Add(stack);
        }

        public void Add(params Control[] children) { stack.Controls.AddRange(children); }
        public void Display(Control child, bool shown) { stack.Display(child, shown); }

        public void Remove(Control child)
        {
            stack.Controls.Remove(child);
            child.Dispose();
        }

        public void Arrange()
        {
            var width = Width - SystemInformation.VerticalScrollBarWidth;
            if (width < Theme.Px(200)) return;
            stack.SuspendLayout();
            var height = stack.Fit(width);
            stack.ResumeLayout(false);
            stack.SetBounds(AutoScrollPosition.X, AutoScrollPosition.Y + offset, width, height);
        }

        public void SlideIn()
        {
            var shift = Theme.Px(10);
            Motion.Run(this, this, 170, t =>
            {
                offset = (int)Math.Round(shift * (1f - Motion.Ease(t)));
                stack.Top = AutoScrollPosition.Y + offset;
            }, null);
        }

        public void Wheel(int delta)
        {
            AutoScrollPosition = new Point(0, -AutoScrollPosition.Y - delta);
        }

        public static void PassWheel(Control from, MouseEventArgs e)
        {
            var handled = e as HandledMouseEventArgs;
            if (handled != null) handled.Handled = true;
            for (var parent = from.Parent; parent != null; parent = parent.Parent)
            {
                var page = parent as Page;
                if (page == null) continue;
                page.Wheel(e.Delta);
                return;
            }
        }

        protected override void OnResize(EventArgs e)
        {
            base.OnResize(e);
            Arrange();
        }
    }

    enum Look { Primary, Secondary, Danger, Link }

    class ActionButton : Button, IFit
    {
        readonly Look look;
        readonly Fader hover;
        readonly Fader press;
        bool busy;
        float turn;

        public ActionButton(string text, Look look)
        {
            this.look = look;
            hover = new Fader(this);
            press = new Fader(this);
            SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw, true);
            Text = text;
            Font = Theme.Strong;
            Cursor = Cursors.Hand;
            Margin = Padding.Empty;
            Size = new Size(Theme.Measure(text, Font, int.MaxValue / 4).Width + Theme.Px(look == Look.Link ? 14 : 32), Theme.Px(look == Look.Link ? 28 : 38));
        }

        public int Fit(int width) { return Height; }

        public bool Busy
        {
            get { return busy; }
            set
            {
                if (busy == value) return;
                busy = value;
                AccessibleDescription = value ? "Working" : "";
                if (value) Motion.Loop(this, this, 900, t => { turn = t; Invalidate(); });
                else Motion.Stop(this);
                Invalidate();
            }
        }

        protected override void OnMouseEnter(EventArgs e) { hover.To(true, 120); base.OnMouseEnter(e); }
        protected override void OnMouseLeave(EventArgs e) { hover.To(false, 160); press.To(false, 120); base.OnMouseLeave(e); }
        protected override void OnMouseDown(MouseEventArgs e) { press.To(true, 80); base.OnMouseDown(e); }
        protected override void OnMouseUp(MouseEventArgs e) { press.To(false, 140); base.OnMouseUp(e); }
        protected override void OnEnabledChanged(EventArgs e) { base.OnEnabledChanged(e); Invalidate(); }

        protected override void OnPaint(PaintEventArgs e)
        {
            var level = hover.Level;
            var fill = look == Look.Primary ? Motion.Mix(Theme.Indigo, Theme.IndigoDark, level) : look == Look.Link ? Motion.Mix(Parent.BackColor, Theme.IndigoSoft, level) : Motion.Mix(Color.White, Theme.Canvas, level);
            fill = Motion.Mix(fill, Theme.Ink, 0.12f * press.Level);
            var text = look == Look.Primary ? Color.White : look == Look.Danger ? Theme.Bad : look == Look.Link ? Theme.Indigo : Theme.Ink;
            var line = look == Look.Primary || look == Look.Link ? fill : Theme.LineStrong;
            if (!Enabled)
            {
                fill = look == Look.Link ? Parent.BackColor : Theme.Line;
                line = fill;
                text = Theme.Quiet;
            }
            Theme.Plate(e.Graphics, this, fill, line, 8);
            if (Focused && ShowFocusCues) Theme.FocusRing(e.Graphics, this, look == Look.Primary ? Color.White : Theme.Indigo, 6);
            if (!busy || !Motion.On)
            {
                Theme.Write(e.Graphics, Text, Font, ClientRectangle, text, TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter);
                return;
            }
            var size = Theme.Px(13);
            var gap = Theme.Px(7);
            var words = Theme.Measure(Text, Font, int.MaxValue / 4).Width;
            var start = (Width - size - gap - words) / 2;
            e.Graphics.SmoothingMode = SmoothingMode.AntiAlias;
            using (var ring = new Pen(Motion.Mix(fill, text, 0.3f), Theme.Px(2)))
            using (var arc = new Pen(text, Theme.Px(2)) { StartCap = LineCap.Round, EndCap = LineCap.Round })
            {
                var box = new RectangleF(start, (Height - size) / 2f, size, size);
                e.Graphics.DrawEllipse(ring, box);
                e.Graphics.DrawArc(arc, box, turn * 360f, 100f);
            }
            Theme.Write(e.Graphics, Text, Font, new Rectangle(start + size + gap, 0, words + Theme.Px(4), Height), text, TextFormatFlags.Left | TextFormatFlags.VerticalCenter);
        }
    }

    class InfoButton : Button
    {
        public readonly string Topic;
        public readonly string Explanation;
        bool hover;

        public InfoButton(string topic, string explanation)
        {
            Topic = topic;
            Explanation = explanation;
            SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer, true);
            Size = new Size(Theme.Px(20), Theme.Px(20));
            Margin = Padding.Empty;
            Cursor = Cursors.Help;
            AccessibleName = "About " + topic;
            AccessibleDescription = explanation;
        }

        HelpCard Help
        {
            get
            {
                var form = FindForm() as MainForm;
                return form == null ? null : form.Help;
            }
        }

        protected override void OnMouseEnter(EventArgs e)
        {
            hover = true;
            base.OnMouseEnter(e);
            Invalidate();
            if (Help != null) Help.Open(this, false);
        }

        protected override void OnMouseLeave(EventArgs e)
        {
            hover = false;
            base.OnMouseLeave(e);
            Invalidate();
            if (Help != null) Help.Unhover(this);
        }

        protected override void OnClick(EventArgs e)
        {
            base.OnClick(e);
            if (Help != null) Help.Open(this, true);
        }

        protected override void OnLostFocus(EventArgs e)
        {
            base.OnLostFocus(e);
            Invalidate();
            if (Help != null) Help.Close();
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            var graphics = e.Graphics;
            graphics.Clear(Surface(this));
            graphics.SmoothingMode = SmoothingMode.AntiAlias;
            var active = hover || (Focused && ShowFocusCues);
            var box = new RectangleF(Theme.Px(2), Theme.Px(2), Width - Theme.Px(4) - 1, Height - Theme.Px(4) - 1);
            using (var fill = new SolidBrush(active ? Theme.Indigo : Theme.IndigoSoft)) graphics.FillEllipse(fill, box);
            using (var ink = new SolidBrush(active ? Color.White : Theme.Indigo))
            {
                var middle = box.X + box.Width / 2f;
                var dot = box.Width * 0.15f;
                graphics.FillEllipse(ink, middle - dot / 2f, box.Y + box.Height * 0.21f, dot, dot);
                graphics.FillRectangle(ink, middle - dot / 2f, box.Y + box.Height * 0.43f, dot, box.Height * 0.36f);
            }
        }

        public static Color Surface(Control control)
        {
            var parent = control.Parent;
            while (parent != null && parent.BackColor.A < 255) parent = parent.Parent;
            return parent == null ? Theme.Canvas : parent.BackColor;
        }
    }

    class HelpCard : Control, IMessageFilter
    {
        InfoButton source;
        bool pinned;
        int titleHeight;

        public HelpCard()
        {
            SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer, true);
            SetStyle(ControlStyles.Selectable, false);
            Visible = false;
            TabStop = false;
            BackColor = Theme.Ink;
            AccessibleRole = AccessibleRole.HelpBalloon;
            Application.AddMessageFilter(this);
        }

        public bool PreFilterMessage(ref Message message)
        {
            const int keyDown = 0x100, leftDown = 0x201, rightDown = 0x204, wheel = 0x20A;
            if (source == null) return false;
            var escape = message.Msg == keyDown && (Keys)message.WParam.ToInt64() == Keys.Escape;
            var pressed = (message.Msg == leftDown || message.Msg == rightDown) && message.HWnd != source.Handle;
            if (escape || pressed || message.Msg == wheel) Close();
            return false;
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing) Application.RemoveMessageFilter(this);
            base.Dispose(disposing);
        }

        public void Open(InfoButton from, bool pin)
        {
            if (pin && pinned && source == from)
            {
                Close();
                return;
            }
            source = from;
            pinned = pin;
            var inner = Theme.Px(300);
            titleHeight = Theme.Measure(from.Topic, Theme.Strong, inner).Height;
            var height = titleHeight + Theme.Px(4) + Theme.Measure(from.Explanation, Theme.Small, inner).Height + Theme.Px(26);
            Size = new Size(inner + Theme.Px(32), height);
            var at = Parent.PointToClient(from.PointToScreen(Point.Empty));
            var left = Math.Max(Theme.Px(8), Math.Min(at.X - Theme.Px(16), Parent.ClientSize.Width - Width - Theme.Px(8)));
            var below = at.Y + from.Height + Theme.Px(6);
            var top = below + height < Parent.ClientSize.Height - Theme.Px(8) ? below : Math.Max(Theme.Px(8), at.Y - height - Theme.Px(6));
            Location = new Point(left, top);
            AccessibleName = from.Topic + ". " + from.Explanation;
            using (var shape = Theme.Round(new RectangleF(0, 0, Width, Height), Theme.Px(8))) Region = new Region(shape);
            BringToFront();
            Visible = true;
            Invalidate();
        }

        public void Unhover(InfoButton from)
        {
            if (!pinned && source == from) Close();
        }

        public void Close()
        {
            if (source == null) return;
            pinned = false;
            source = null;
            Visible = false;
            Parent.Invalidate(Bounds, true);
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            e.Graphics.Clear(BackColor);
            if (source == null) return;
            var inner = Width - Theme.Px(32);
            using (var accent = new SolidBrush(Theme.Orange)) e.Graphics.FillRectangle(accent, 0, 0, Theme.Px(4), Height);
            Theme.Write(e.Graphics, source.Topic, Theme.Strong, new Rectangle(Theme.Px(17), Theme.Px(12), inner + Theme.Px(4), titleHeight), Color.White, TextFormatFlags.WordBreak);
            Theme.Write(e.Graphics, source.Explanation, Theme.Small, new Rectangle(Theme.Px(17), Theme.Px(16) + titleHeight, inner + Theme.Px(4), Height), Color.FromArgb(221, 226, 236), TextFormatFlags.WordBreak);
        }
    }

    enum Glyph { Overview, Activity, Connection, Ports, Mode, Machines, Settings, Help }

    class NavButton : Button
    {
        readonly Glyph glyph;
        readonly Fader hover;
        readonly Fader shown;
        bool active;

        public NavButton(string text, Glyph glyph)
        {
            this.glyph = glyph;
            hover = new Fader(this);
            shown = new Fader(this);
            SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw, true);
            Text = text;
            Font = Theme.Strong;
            Cursor = Cursors.Hand;
        }

        public bool Active
        {
            get { return active; }
            set
            {
                active = value;
                AccessibleDescription = value ? "Current page" : "";
                shown.To(value, 200);
            }
        }

        protected override void OnMouseEnter(EventArgs e) { hover.To(true, 120); base.OnMouseEnter(e); }
        protected override void OnMouseLeave(EventArgs e) { hover.To(false, 180); base.OnMouseLeave(e); }

        protected override void OnPaint(PaintEventArgs e)
        {
            var on = shown.Level;
            var fill = Motion.Mix(Theme.Side, Theme.SideActive, Math.Max(on, hover.Level));
            Theme.Plate(e.Graphics, this, fill, fill, 8);
            if (Focused && ShowFocusCues) Theme.FocusRing(e.Graphics, this, Color.White, 6);
            if (on > 0.01f)
            {
                var tall = Height * 0.5f * on;
                using (var accent = new SolidBrush(Motion.Mix(fill, Theme.Orange, on)))
                using (var bar = Theme.Round(new RectangleF(Theme.Px(1), (Height - tall) / 2f, Theme.Px(4), Math.Max(tall, 1f)), Theme.Px(2))) e.Graphics.FillPath(accent, bar);
            }
            var color = Motion.Mix(Theme.SideText, Color.White, on);
            Draw(e.Graphics, color);
            Theme.Write(e.Graphics, Text, Font, new Rectangle(Theme.Px(42), 0, Width - Theme.Px(44), Height), color, TextFormatFlags.Left | TextFormatFlags.VerticalCenter);
        }

        void Draw(Graphics graphics, Color color)
        {
            var saved = graphics.Save();
            graphics.TranslateTransform(Theme.Px(16), (Height - Theme.Px(17)) / 2f);
            graphics.ScaleTransform(Theme.Px(17) / 16f, Theme.Px(17) / 16f);
            using (var pen = new Pen(color, 1.5f) { StartCap = LineCap.Round, EndCap = LineCap.Round, LineJoin = LineJoin.Round })
            using (var brush = new SolidBrush(color))
            {
                switch (glyph)
                {
                    case Glyph.Overview:
                        foreach (var box in new[] { new Rectangle(1, 1, 5, 5), new Rectangle(10, 1, 5, 5), new Rectangle(1, 10, 5, 5), new Rectangle(10, 10, 5, 5) }) graphics.DrawRectangle(pen, box);
                        break;
                    case Glyph.Activity:
                        graphics.DrawLines(pen, new[] { new PointF(1, 9), new PointF(4, 9), new PointF(6, 3), new PointF(9.5f, 13), new PointF(11.5f, 9), new PointF(15, 9) });
                        break;
                    case Glyph.Connection:
                        graphics.DrawArc(pen, 1, 4, 8, 8, 60, 240);
                        graphics.DrawArc(pen, 7, 4, 8, 8, 240, 240);
                        graphics.DrawLine(pen, 5, 8, 11, 8);
                        break;
                    case Glyph.Ports:
                        graphics.DrawLines(pen, new[] { new PointF(3, 6), new PointF(13, 6), new PointF(13, 9), new PointF(10, 12), new PointF(6, 12), new PointF(3, 9), new PointF(3, 6) });
                        graphics.DrawLine(pen, 6, 2, 6, 6);
                        graphics.DrawLine(pen, 10, 2, 10, 6);
                        graphics.DrawLine(pen, 8, 12, 8, 15);
                        break;
                    case Glyph.Mode:
                        graphics.DrawLines(pen, new[] { new PointF(8, 1), new PointF(14, 3.5f), new PointF(14, 8), new PointF(11.5f, 12.5f), new PointF(8, 15), new PointF(4.5f, 12.5f), new PointF(2, 8), new PointF(2, 3.5f), new PointF(8, 1) });
                        graphics.DrawLines(pen, new[] { new PointF(5.5f, 8), new PointF(7.3f, 9.8f), new PointF(10.7f, 6.2f) });
                        break;
                    case Glyph.Machines:
                        graphics.DrawLines(pen, new[] { new PointF(6, 1), new PointF(6, 6), new PointF(2, 13), new PointF(3, 15), new PointF(13, 15), new PointF(14, 13), new PointF(10, 6), new PointF(10, 1) });
                        graphics.DrawLine(pen, 5, 1, 11, 1);
                        graphics.DrawLine(pen, 4.5f, 10, 11.5f, 10);
                        break;
                    case Glyph.Settings:
                        for (var i = 0; i < 3; i++)
                        {
                            graphics.DrawLine(pen, 1, 3 + i * 5, 15, 3 + i * 5);
                            graphics.FillEllipse(brush, i == 1 ? 9 : 3, 1 + i * 5, 4, 4);
                        }
                        break;
                    default:
                        graphics.DrawEllipse(pen, 1, 1, 14, 14);
                        graphics.DrawArc(pen, 5.5f, 4, 5, 4.5f, 180, 250);
                        graphics.DrawLine(pen, 8, 8.8f, 8, 9.6f);
                        graphics.FillEllipse(brush, 7.1f, 11.2f, 1.8f, 1.8f);
                        break;
                }
            }
            graphics.Restore(saved);
        }
    }

    class Cell
    {
        public readonly string Text;
        public readonly Color Ink;

        public Cell(string text, Color? ink = null)
        {
            Text = text;
            Ink = ink ?? Theme.Ink;
        }
    }

    class Grid : ListView, IFit
    {
        readonly int[] shares;
        readonly int tall;
        string shown;

        public Grid(string name, int height, string[] titles, int[] shares)
        {
            this.shares = shares;
            tall = Theme.Px(height);
            AccessibleName = name;
            View = View.Details;
            FullRowSelect = true;
            MultiSelect = false;
            HideSelection = false;
            ShowItemToolTips = true;
            HeaderStyle = ColumnHeaderStyle.Nonclickable;
            BorderStyle = BorderStyle.None;
            BackColor = Color.White;
            Font = Theme.Body;
            DoubleBuffered = true;
            SmallImageList = new ImageList { ImageSize = new Size(1, Theme.Px(24)) };
            foreach (var title in titles) Columns.Add(title);
        }

        public int Fit(int width)
        {
            var room = width - SystemInformation.VerticalScrollBarWidth - Theme.Px(4);
            var total = shares.Sum();
            for (var i = 0; i < shares.Length; i++)
            {
                var wanted = room * shares[i] / total;
                if (Columns[i].Width != wanted) Columns[i].Width = wanted;
            }
            return tall;
        }

        public void Fill(List<Cell[]> lines)
        {
            var next = string.Join("\n", lines.Select(line => string.Join("\t", line.Select(cell => cell.Text))));
            if (next == shown) return;
            shown = next;
            var top = Items.Count > 0 && TopItem != null ? TopItem.Index : 0;
            BeginUpdate();
            Items.Clear();
            foreach (var line in lines)
            {
                var item = new ListViewItem(line[0].Text) { UseItemStyleForSubItems = false, ForeColor = line[0].Ink };
                foreach (var cell in line.Skip(1)) item.SubItems.Add(new ListViewItem.ListViewSubItem(item, cell.Text) { ForeColor = cell.Ink });
                item.ToolTipText = string.Join("\n", line.Select(cell => cell.Text));
                Items.Add(item);
            }
            EndUpdate();
            if (top > 0 && top < Items.Count) TopItem = Items[top];
        }
    }

    class Badge : Control, IFit
    {
        Color ink = Theme.Quiet;
        Color fill = Theme.Canvas;
        bool breathing;
        float breath;

        public Badge(string text, Color ink, Color fill)
        {
            SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw, true);
            TabStop = false;
            Font = Theme.Small;
            Show(text, ink, fill);
        }

        public void Show(string text, Color inkColor, Color fillColor)
        {
            Text = text;
            AccessibleName = text;
            ink = inkColor;
            fill = fillColor;
            Size = new Size(Theme.Measure(text, Font, int.MaxValue / 4).Width + Theme.Px(breathing ? 32 : 18), Theme.Px(25));
            Invalidate();
        }

        public bool Breathing
        {
            get { return breathing; }
            set
            {
                if (breathing == value) return;
                breathing = value;
                if (value) Motion.Loop(this, this, 1600, t => { breath = t; Invalidate(); });
                else Motion.Stop(this);
                Show(Text, ink, fill);
            }
        }

        public int Fit(int width) { return Theme.Px(25); }

        protected override void OnPaint(PaintEventArgs e)
        {
            e.Graphics.Clear(InfoButton.Surface(this));
            e.Graphics.SmoothingMode = SmoothingMode.AntiAlias;
            using (var path = Theme.Round(new RectangleF(0, 0, Width - 1, Height - 1), Height / 2f))
            using (var brush = new SolidBrush(fill)) e.Graphics.FillPath(brush, path);
            var words = ClientRectangle;
            if (breathing)
            {
                var dot = Theme.Px(7);
                var middle = new PointF(Theme.Px(14), Height / 2f);
                var glow = Motion.On ? breath : 0f;
                var halo = dot + Theme.Px(8) * glow;
                using (var soft = new SolidBrush(Color.FromArgb((int)(110 * (1f - glow)), ink))) e.Graphics.FillEllipse(soft, middle.X - halo / 2f, middle.Y - halo / 2f, halo, halo);
                using (var solid = new SolidBrush(ink)) e.Graphics.FillEllipse(solid, middle.X - dot / 2f, middle.Y - dot / 2f, dot, dot);
                words = new Rectangle(Theme.Px(14), 0, Width - Theme.Px(14), Height);
            }
            Theme.Write(e.Graphics, Text, Font, words, ink, TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter | TextFormatFlags.EndEllipsis);
        }
    }

    class InputFrame : Panel, IFit
    {
        readonly Control input;
        protected Control Input { get { return input; } }
        protected virtual int Trailing { get { return 0; } }

        public InputFrame(Control input, string name)
        {
            this.input = input;
            DoubleBuffered = true;
            ResizeRedraw = true;
            Margin = Padding.Empty;
            BackColor = Color.White;
            Height = Theme.Px(38);
            input.Font = Theme.Body;
            input.AccessibleName = name;
            input.Enter += delegate { Invalidate(); };
            input.Leave += delegate { Invalidate(); };
            Controls.Add(input);
        }

        public int Fit(int width)
        {
            var height = Theme.Px(38);
            input.SetBounds(Theme.Px(10), (height - input.Height) / 2, width - Theme.Px(16) - Trailing, input.Height);
            return height;
        }

        protected override void OnMouseDown(MouseEventArgs e)
        {
            base.OnMouseDown(e);
            input.Focus();
        }

        protected override void OnPaintBackground(PaintEventArgs e)
        {
            e.Graphics.Clear(InfoButton.Surface(this));
            e.Graphics.SmoothingMode = SmoothingMode.AntiAlias;
            var active = ContainsFocus;
            var thickness = active ? Theme.Px(2) : 1f;
            using (var path = Theme.Round(new RectangleF(thickness / 2f, thickness / 2f, Width - thickness - 0.5f, Height - thickness - 0.5f), Theme.Px(8)))
            using (var brush = new SolidBrush(Color.White))
            using (var pen = new Pen(active ? Theme.Indigo : Theme.LineStrong, thickness))
            {
                e.Graphics.FillPath(brush, path);
                e.Graphics.DrawPath(pen, path);
            }
        }
    }

    class NumberInput : InputFrame
    {
        readonly TextBox box;
        readonly System.Windows.Forms.Timer repeat = new System.Windows.Forms.Timer();
        readonly int minimum;
        readonly int maximum;
        int value;
        int hover;
        int held;

        public NumberInput(string name, int minimum, int maximum) : base(new TextBox { BorderStyle = BorderStyle.None, MaxLength = 9 }, name)
        {
            this.minimum = minimum;
            this.maximum = maximum;
            value = minimum;
            box = (TextBox)Input;
            box.KeyPress += delegate(object sender, KeyPressEventArgs e) { e.Handled = !char.IsControl(e.KeyChar) && !char.IsDigit(e.KeyChar); };
            box.KeyDown += delegate(object sender, KeyEventArgs e)
            {
                if (e.KeyCode != Keys.Up && e.KeyCode != Keys.Down) return;
                Step(e.KeyCode == Keys.Up ? 1 : -1);
                e.Handled = true;
            };
            box.Leave += delegate { Value = Typed; };
            box.TextChanged += delegate { Invalidate(); };
            repeat.Tick += delegate
            {
                repeat.Interval = 60;
                Step(held);
            };
        }

        protected override int Trailing { get { return Theme.Px(28); } }

        int Typed
        {
            get
            {
                int typed;
                return int.TryParse(box.Text, out typed) ? Math.Min(maximum, Math.Max(minimum, typed)) : value;
            }
        }

        public int Value
        {
            get { return Typed; }
            set
            {
                this.value = Math.Min(maximum, Math.Max(minimum, value));
                box.Text = this.value.ToString();
                Invalidate();
            }
        }

        void Step(int direction)
        {
            Value = Typed + direction;
            box.SelectionStart = box.TextLength;
        }

        int Zone(Point at)
        {
            if (at.X < Width - Trailing) return 0;
            return at.Y < Height / 2 ? 1 : -1;
        }

        void Hover(int zone)
        {
            if (hover == zone) return;
            hover = zone;
            Invalidate();
        }

        protected override void OnMouseDown(MouseEventArgs e)
        {
            base.OnMouseDown(e);
            held = Zone(e.Location);
            if (held == 0 || e.Button != MouseButtons.Left) return;
            Step(held);
            repeat.Interval = 400;
            repeat.Start();
        }

        protected override void OnMouseUp(MouseEventArgs e)
        {
            base.OnMouseUp(e);
            repeat.Stop();
        }

        protected override void OnMouseMove(MouseEventArgs e)
        {
            base.OnMouseMove(e);
            Hover(Zone(e.Location));
        }

        protected override void OnMouseLeave(EventArgs e)
        {
            base.OnMouseLeave(e);
            repeat.Stop();
            Hover(0);
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            base.OnPaint(e);
            e.Graphics.SmoothingMode = SmoothingMode.AntiAlias;
            var left = Width - Trailing;
            using (var line = new Pen(Theme.Line)) e.Graphics.DrawLine(line, left, Theme.Px(7), left, Height - Theme.Px(7));
            Arrow(e.Graphics, 1, Typed < maximum);
            Arrow(e.Graphics, -1, Typed > minimum);
        }

        void Arrow(Graphics graphics, int direction, bool usable)
        {
            var half = Height / 2f;
            var top = direction == 1 ? 0 : half;
            var inset = Theme.Px(4);
            if (usable && hover == direction)
            {
                using (var path = Theme.Round(new RectangleF(Width - Trailing + inset, top + (direction == 1 ? inset : 1), Trailing - inset * 2, half - inset - 1), Theme.Px(4)))
                using (var fill = new SolidBrush(Theme.IndigoSoft)) graphics.FillPath(fill, path);
            }
            var x = Width - Trailing / 2f;
            var y = top + half / 2f + (direction == 1 ? Theme.Px(2) : -Theme.Px(2));
            var reach = Theme.Px(4);
            var rise = Theme.Px(2) * direction;
            using (var pen = new Pen(!usable ? Theme.LineStrong : hover == direction ? Theme.Indigo : Theme.Quiet, Math.Max(1.5f, Theme.Px(3) / 2f)) { StartCap = LineCap.Round, EndCap = LineCap.Round, LineJoin = LineJoin.Round })
            {
                graphics.DrawLines(pen, new[] { new PointF(x - reach, y + rise), new PointF(x, y - rise), new PointF(x + reach, y + rise) });
            }
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing) repeat.Dispose();
            base.Dispose(disposing);
        }
    }

    class ChoiceInput : ComboBox
    {
        public ChoiceInput()
        {
            DropDownStyle = ComboBoxStyle.DropDownList;
            FlatStyle = FlatStyle.Flat;
        }

        protected override void OnMouseWheel(MouseEventArgs e)
        {
            if (DroppedDown) base.OnMouseWheel(e);
            else Page.PassWheel(this, e);
        }
    }

    class Toggle : CheckBox, IFit
    {
        readonly Fader slide;

        public Toggle(string name)
        {
            slide = new Fader(this);
            SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer, true);
            AutoSize = false;
            Size = new Size(Theme.Px(84), Theme.Px(38));
            Cursor = Cursors.Hand;
            AccessibleName = name;
        }

        public int Fit(int width) { return Theme.Px(38); }

        protected override void OnCheckedChanged(EventArgs e)
        {
            base.OnCheckedChanged(e);
            slide.To(Checked, 150);
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            e.Graphics.Clear(InfoButton.Surface(this));
            e.Graphics.SmoothingMode = SmoothingMode.AntiAlias;
            var level = slide.Level;
            var box = new RectangleF(Theme.Px(2), (Height - Theme.Px(22)) / 2f, Theme.Px(40), Theme.Px(22));
            using (var path = Theme.Round(box, box.Height / 2f))
            using (var fill = new SolidBrush(Motion.Mix(Theme.LineStrong, Theme.Indigo, level))) e.Graphics.FillPath(fill, path);
            var knob = Theme.Px(16);
            var left = box.X + Theme.Px(3);
            var right = box.Right - knob - Theme.Px(3);
            using (var white = new SolidBrush(Color.White)) e.Graphics.FillEllipse(white, left + (right - left) * level, box.Y + Theme.Px(3), knob, knob);
            if (Focused && ShowFocusCues)
            {
                using (var ring = new Pen(Theme.Orange, Theme.Px(2)))
                using (var path = Theme.Round(box, box.Height / 2f)) e.Graphics.DrawPath(ring, path);
            }
            Theme.Write(e.Graphics, Checked ? "On" : "Off", Theme.Body, new Rectangle(Theme.Px(48), 0, Width - Theme.Px(48), Height), Theme.Ink, TextFormatFlags.Left | TextFormatFlags.VerticalCenter);
        }
    }

    class PortRow : CheckBox, IFit
    {
        public readonly string Port;
        readonly bool missing;

        public PortRow(string port, string label, bool ticked, bool missing)
        {
            Port = port;
            this.missing = missing;
            SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw, true);
            AutoSize = false;
            Text = label;
            AccessibleName = label + (missing ? ", not plugged in" : "");
            Cursor = Cursors.Hand;
            Checked = ticked;
        }

        public int Fit(int width) { return Theme.Px(48); }

        protected override void OnPaint(PaintEventArgs e)
        {
            e.Graphics.Clear(InfoButton.Surface(this));
            e.Graphics.SmoothingMode = SmoothingMode.AntiAlias;
            using (var path = Theme.Round(new RectangleF(0.5f, 0.5f, Width - 1.5f, Height - 1.5f), Theme.Px(8)))
            using (var fill = new SolidBrush(Checked ? Theme.IndigoSoft : Color.White))
            using (var pen = new Pen(Checked || (Focused && ShowFocusCues) ? Theme.Indigo : Theme.Line, Focused && ShowFocusCues ? Theme.Px(2) : 1f))
            {
                e.Graphics.FillPath(fill, path);
                e.Graphics.DrawPath(pen, path);
            }
            var box = new Rectangle(Theme.Px(14), (Height - Theme.Px(20)) / 2, Theme.Px(20), Theme.Px(20));
            using (var path = Theme.Round(box, Theme.Px(5)))
            using (var fill = new SolidBrush(Checked ? Theme.Indigo : Color.White))
            using (var pen = new Pen(Checked ? Theme.Indigo : Theme.LineStrong, 1.5f))
            {
                e.Graphics.FillPath(fill, path);
                e.Graphics.DrawPath(pen, path);
            }
            if (Checked) Theme.Tick(e.Graphics, box, Color.White);
            var note = missing ? "Not plugged in" : Checked ? "This app may open it" : "Not used by this app";
            var noteWidth = Theme.Px(170);
            Theme.Write(e.Graphics, Text, Theme.Strong, new Rectangle(Theme.Px(46), 0, Width - noteWidth - Theme.Px(60), Height), Theme.Ink, TextFormatFlags.Left | TextFormatFlags.VerticalCenter | TextFormatFlags.EndEllipsis);
            Theme.Write(e.Graphics, note, Theme.Small, new Rectangle(Width - noteWidth - Theme.Px(14), 0, noteWidth, Height), missing ? Theme.Warn : Checked ? Theme.Indigo : Theme.Quiet, TextFormatFlags.Right | TextFormatFlags.VerticalCenter);
        }
    }

    class ModeOption : RadioButton, IFit
    {
        readonly string when;
        readonly string about;

        public ModeOption(string title, string when, string about)
        {
            this.when = when;
            this.about = about;
            SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw, true);
            AutoSize = false;
            Text = title;
            AccessibleName = title;
            AccessibleDescription = when + ". " + about;
            Cursor = Cursors.Hand;
        }

        int Inner(int width) { return width - Theme.Px(52) - Theme.Px(18); }

        public int Fit(int width) { return Theme.Px(62) + Theme.Measure(about, Theme.Body, Inner(width)).Height; }

        protected override void OnPaint(PaintEventArgs e)
        {
            var cue = Focused && ShowFocusCues;
            e.Graphics.Clear(InfoButton.Surface(this));
            e.Graphics.SmoothingMode = SmoothingMode.AntiAlias;
            var thickness = Checked || cue ? Theme.Px(2) : 1f;
            using (var path = Theme.Round(new RectangleF(thickness / 2f, thickness / 2f, Width - thickness - 0.5f, Height - thickness - 0.5f), Theme.Px(12)))
            using (var fill = new SolidBrush(Checked ? Theme.IndigoSoft : Color.White))
            using (var pen = new Pen(cue ? Theme.Orange : Checked ? Theme.Indigo : Theme.Line, thickness))
            {
                e.Graphics.FillPath(fill, path);
                e.Graphics.DrawPath(pen, path);
            }
            var box = new RectangleF(Theme.Px(19), Theme.Px(19), Theme.Px(18), Theme.Px(18));
            using (var white = new SolidBrush(Color.White)) e.Graphics.FillEllipse(white, box);
            using (var pen = new Pen(Checked ? Theme.Indigo : Theme.LineStrong, Theme.Px(2))) e.Graphics.DrawEllipse(pen, box);
            if (Checked)
            {
                using (var dot = new SolidBrush(Theme.Indigo)) e.Graphics.FillEllipse(dot, box.X + Theme.Px(5), box.Y + Theme.Px(5), box.Width - Theme.Px(10), box.Height - Theme.Px(10));
            }
            var left = Theme.Px(52);
            var titleWidth = Theme.Measure(Text, Theme.Section, int.MaxValue / 4).Width;
            Theme.Write(e.Graphics, Text, Theme.Section, new Rectangle(left, Theme.Px(14), titleWidth + Theme.Px(6), Theme.Px(28)), Theme.Ink, TextFormatFlags.Left | TextFormatFlags.VerticalCenter);
            Theme.Write(e.Graphics, when, Theme.Small, new Rectangle(left + titleWidth + Theme.Px(10), Theme.Px(14), Width - left - titleWidth - Theme.Px(24), Theme.Px(28)), Theme.Indigo, TextFormatFlags.Left | TextFormatFlags.VerticalCenter | TextFormatFlags.EndEllipsis);
            Theme.Write(e.Graphics, about, Theme.Body, new Rectangle(left, Theme.Px(44), Inner(Width) + Theme.Px(4), Height - Theme.Px(44)), Theme.Quiet, TextFormatFlags.WordBreak);
        }
    }

    static class Ui
    {
        public static Row Heading(string text, string help, Font font = null)
        {
            return new Row(4).Auto(new Txt(text, font ?? Theme.Strong)).Auto(new InfoButton(text, help));
        }

        public static Stack Field(string label, string help, Control input)
        {
            return new Stack(6, Heading(label, help), new InputFrame(input, label));
        }

        public static Card Notice(string text, Color ink, Color fill)
        {
            var card = new Card(0, new Txt(text, Theme.Body, ink)) { Padding = new Padding(Theme.Px(16), Theme.Px(12), Theme.Px(16), Theme.Px(12)) };
            card.Tint(fill, fill);
            return card;
        }
    }

    class ThemedDialog : Form
    {
        protected readonly Stack Content = new Stack(14) { Padding = new Padding(Theme.Px(24), Theme.Px(20), Theme.Px(24), Theme.Px(20)), BackColor = Color.White };
        protected readonly ActionButton Accept;
        readonly ActionButton cancel;

        public ThemedDialog(string title, string text, string accept, string cancelText)
        {
            Text = title;
            Font = Theme.Body;
            BackColor = Color.White;
            AutoScaleMode = AutoScaleMode.None;
            FormBorderStyle = FormBorderStyle.FixedDialog;
            StartPosition = FormStartPosition.CenterParent;
            MinimizeBox = MaximizeBox = ShowInTaskbar = false;
            Accept = new ActionButton(accept, Look.Primary) { DialogResult = DialogResult.OK };
            cancel = new ActionButton(cancelText, Look.Secondary) { DialogResult = DialogResult.Cancel };
            Content.Controls.Add(new Txt(title, Theme.Section));
            Content.Controls.Add(new Txt(text, Theme.Body, Theme.Quiet));
            CancelButton = cancel;
        }

        protected override void OnLoad(EventArgs e)
        {
            var width = Theme.Px(500);
            Content.Controls.Add(new Row(10).Fill(new Txt("")).Auto(cancel).Auto(Accept));
            Controls.Add(Content);
            var height = Content.Fit(width);
            Content.SetBounds(0, 0, width, height);
            ClientSize = new Size(width, height);
            CenterToParent();
            base.OnLoad(e);
            ActiveControl = cancel;
        }

        public static bool Ask(IWin32Window owner, string title, string text, string accept, string cancel)
        {
            using (var dialog = new ThemedDialog(title, text, accept, cancel)) return dialog.ShowDialog(owner) == DialogResult.OK;
        }
    }
}
