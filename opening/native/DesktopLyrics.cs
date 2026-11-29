using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;

internal sealed class DesktopLyrics : Form {
    private const int GwlExStyle = -20, Layered = 0x80000, Transparent = 0x20;
    private const int NoActivate = 0x08000000, ToolWindow = 0x80, MouseActivate = 0x21;
    private const int DisplayChange = 0x7e, DpiChangedMessage = 0x02e0;
    [DllImport("user32.dll")] private static extern int GetWindowLong(IntPtr window, int index);
    [DllImport("user32.dll")] private static extern int SetWindowLong(IntPtr window, int index, int bits);
    [DllImport("user32.dll")] private static extern bool SetProcessDpiAwarenessContext(IntPtr context);
    [DllImport("user32.dll")] private static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll")] private static extern bool ShowWindow(IntPtr window, int command);
    [DllImport("user32.dll")] private static extern bool SetWindowPos(IntPtr window, IntPtr after, int x, int y, int w, int h, uint flags);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] private static extern bool MoveFileEx(string source, string destination, int flags);

    private readonly Label title = NewLabel("曲目", 10, FontStyle.Regular, Color.FromArgb(207, 209, 214));
    private readonly Label verse = NewLabel("当前歌词", 22, FontStyle.Bold, Color.White);
    private readonly Label translation = NewLabel("译文", 12, FontStyle.Regular, Color.FromArgb(220, 222, 226));
    private readonly Font normalVerse;
    private readonly Font compactVerse = new Font("Microsoft YaHei UI", 18, FontStyle.Bold);
    private readonly Font longVerse = new Font("Microsoft YaHei UI", 15, FontStyle.Bold);
    private readonly Font stripVerse = new Font("Microsoft YaHei UI", 12, FontStyle.Bold);
    private readonly Button dismiss = new Button();
    private readonly Button compactSwitch = ActionButton("缩小"), mute = ActionButton("静音");
    private readonly Button pick = ActionButton("选曲"), previous = ActionButton("上一首"), play = ActionButton("播放"),
        next = ActionButton("下一首"), order = ActionButton("播放模式"), fade = ActionButton("自动过渡");
    private readonly Label notice = NewLabel("操作提示", 10, FontStyle.Regular, Color.FromArgb(255, 195, 166));
    private readonly Label listTitle = NewLabel("当前播放列表", 11, FontStyle.Bold, Color.White);
    private readonly Label pageNumber = NewLabel("列表页码", 9, FontStyle.Regular, Color.Silver);
    private readonly Label empty = NewLabel("选曲状态", 11, FontStyle.Regular, Color.Gainsboro);
    private readonly Button pageBack = ActionButton("上一页"), pageNext = ActionButton("下一页");
    private readonly ListBox songs = new ListBox();
    private readonly Button[] modeButtons = new Button[4];
    private static readonly string[] ModeKeys = { "normal", "repeatPlaylist", "repeatTrack", "shuffle" };
    private static readonly string[] ModeNames = { "顺序播放", "列表循环", "单曲循环", "随机播放" };
    private readonly HashSet<string> availableModes = new HashSet<string>();
    private readonly Panel rule = new Panel();
    private readonly SliderRail seek = new SliderRail("曲目进度"), volumeRail = new SliderRail("音量");
    private readonly Label volumeReadout = NewLabel("音量数值", 9, FontStyle.Regular, Color.Gainsboro);
    private readonly Label elapsed = NewLabel("当前位置", 9, FontStyle.Regular, Color.Gainsboro);
    private readonly Label length = NewLabel("曲目时长", 9, FontStyle.Regular, Color.Gainsboro);
    private readonly Stopwatch clock = new Stopwatch();
    private readonly System.Windows.Forms.Timer progressTick = new System.Windows.Forms.Timer { Interval = 1000 };
    private double position, duration, dragDuration;
    private string trackId = "", dragTrack = "";
    private readonly ToolTip tooltip = new ToolTip();
    private const int PageSize = 20;
    private bool pickerOpen, modeOpen, available, playing, fadeOn, listPending;
    private int offset, total, requestedOffset;
    private string currentMode = "";
    private Point anchor, stripPosition;
    private bool compactWindow, hasVolume, muted;
    private int volume;
    private string songTitle = "", currentVerse = "等候歌词";
    private sealed class Row {
        public readonly string Token, Caption;
        public Row(string token, string caption) { Token = token; Caption = caption; }
        public override string ToString() { return Caption; }
    }
    private sealed class SliderRail : Control {
        public Action BeginDrag, Cancelled;
        public Action<double> Preview, Commit;
        public bool Dragging { get; private set; }
        private double fraction;
        private int Inset { get { return Math.Max(5, Height / 4); } }
        public SliderRail(string name) {
            Text = name; AccessibleName = name; AccessibleRole = AccessibleRole.Slider;
            TabStop = false; Cursor = Cursors.Hand; DoubleBuffered = true;
            SetStyle(ControlStyles.Selectable, false);
        }
        public void SetFraction(double value) {
            double next = Math.Max(0, Math.Min(1, value));
            int oldPixel = (int)Math.Round(fraction * Width);
            fraction = next;
            if ((int)Math.Round(next * Width) != oldPixel) Invalidate();
        }
        private double At(int x) { return Math.Max(0, Math.Min(1, (x - Inset) / (double)Math.Max(1, Width - Inset * 2))); }
        protected override void OnPaint(PaintEventArgs e) {
            base.OnPaint(e);
            var graphics = e.Graphics;
            graphics.SmoothingMode = System.Drawing.Drawing2D.SmoothingMode.AntiAlias;
            int y = Height / 2, r = Math.Max(3, Height / 5);
            int thumb = Inset + (int)Math.Round((Width - 2 * Inset) * fraction);
            using (var basePen = new Pen(Color.FromArgb(82, 87, 98), Math.Max(2, Height / 8)))
            using (var activePen = new Pen(Color.FromArgb(234, 167, 139), basePen.Width))
            using (var brush = new SolidBrush(Enabled ? Color.WhiteSmoke : Color.Gray)) {
                graphics.DrawLine(basePen, Inset, y, Width - Inset, y);
                if (Enabled) graphics.DrawLine(activePen, Inset, y, thumb, y);
                graphics.FillEllipse(brush, thumb-r, y-r, 2*r, 2*r);
            }
        }
        protected override void OnMouseDown(MouseEventArgs e) {
            base.OnMouseDown(e);
            if (!Enabled || e.Button != MouseButtons.Left) return;
            Dragging = true; Capture = true;
            if (BeginDrag != null) BeginDrag();
            Preview(At(e.X));
        }
        protected override void OnMouseMove(MouseEventArgs e) {
            base.OnMouseMove(e); if (Dragging) Preview(At(e.X));
        }
        protected override void OnMouseUp(MouseEventArgs e) {
            base.OnMouseUp(e);
            if (!Dragging || e.Button != MouseButtons.Left) return;
            double value = At(e.X); Dragging = false; Capture = false; Commit(value);
        }
        public void CancelDrag() {
            if (!Dragging) return;
            Dragging = false; Capture = false; Cancelled();
        }
        protected override void OnMouseCaptureChanged(EventArgs e) {
            base.OnMouseCaptureChanged(e); if (!Capture) CancelDrag();
        }
    }
    private readonly string positionFile = Environment.GetEnvironmentVariable("STRATA_LYRIC_POSITION_FILE");
    private readonly JavaScriptSerializer json = new JavaScriptSerializer { MaxJsonLength = 65536, RecursionLimit = 8 };
    private bool locked, placed, moved;
    private Point dragCursor, dragOrigin;
    private Control drag;

    private static Label NewLabel(string name, float points, FontStyle weight, Color color) {
        return new Label { AccessibleName = name, AutoEllipsis = true, UseMnemonic = false, ForeColor = color,
            TextAlign = ContentAlignment.MiddleLeft, Font = new Font("Microsoft YaHei UI", points, weight) };
    }
    private sealed class PlayerButton : Button {
        protected override void OnPaint(PaintEventArgs e) {
            if (Enabled || SystemInformation.HighContrast) { base.OnPaint(e); return; }
            e.Graphics.Clear(BackColor);
            TextRenderer.DrawText(e.Graphics,Text,Font,ClientRectangle,Color.FromArgb(156, 160, 168),
                TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter | TextFormatFlags.SingleLine | TextFormatFlags.NoPrefix);
        }
    }
    private static Button ActionButton(string text) {
        Button button = new PlayerButton { Text = text, UseMnemonic = false, TabStop = false, FlatStyle = FlatStyle.Flat,
            BackColor = Color.FromArgb(47, 50, 57), ForeColor = Color.White, Font = new Font("Microsoft YaHei UI", 9),
            Cursor = Cursors.Hand };
        button.FlatAppearance.BorderSize = 0;
        button.FlatAppearance.MouseOverBackColor = Color.FromArgb(65, 69, 78);
        return button;
    }

    private DesktopLyrics() {
        normalVerse = verse.Font;
        Text = "STRATA 桌面歌词";
        AccessibleName = Text;
        BackColor = Color.FromArgb(27, 29, 34);
        FormBorderStyle = FormBorderStyle.None;
        StartPosition = FormStartPosition.Manual;
        ShowInTaskbar = false;
        TopMost = true;
        Opacity = 0.96;
        AutoScaleMode = AutoScaleMode.None;
        DoubleBuffered = true;
        title.Text = "STRATA";
        verse.Text = "等候歌词";
        dismiss.Text = "×";
        dismiss.AccessibleName = "关闭桌面歌词";
        dismiss.ForeColor = Color.White;
        dismiss.Font = new Font("Segoe UI", 16);
        dismiss.FlatStyle = FlatStyle.Flat;
        dismiss.FlatAppearance.BorderSize = 0;
        dismiss.BackColor = BackColor;
        dismiss.TabStop = false;
        dismiss.Click += delegate { Close(); };
        compactSwitch.AccessibleName = compactSwitch.Text;
        compactSwitch.Click += delegate { SetCompact(!compactWindow); };
        Controls.AddRange(new Control[] { title, verse, translation, compactSwitch, dismiss });
        rule.BackColor = Color.FromArgb(76, 79, 86);
        songs.AccessibleName = "播放列表曲目";
        songs.Font = new Font("Microsoft YaHei UI", 10);
        songs.ForeColor = Color.White;
        songs.BackColor = Color.FromArgb(34, 37, 43);
        songs.BorderStyle = BorderStyle.None;
        songs.IntegralHeight = false;
        songs.DrawMode = DrawMode.OwnerDrawFixed;
        songs.DrawItem += DrawSong;
        songs.MouseClick += delegate(object s, MouseEventArgs e) {
            int index = songs.IndexFromPoint(e.Location);
            if (e.Button == MouseButtons.Left && index != ListBox.NoMatches) SelectSong(index);
        };
        songs.KeyDown += delegate(object s, KeyEventArgs e) {
            if (e.KeyCode == Keys.Enter) { SelectSong(songs.SelectedIndex); e.Handled = true; }
        };
        Controls.AddRange(new Control[] { rule, elapsed, seek, length, mute, volumeRail, volumeReadout, pick, previous, play, next, order, fade, notice, listTitle, pageNumber, pageBack, pageNext, songs, empty });
        elapsed.TextAlign = ContentAlignment.MiddleLeft; length.TextAlign = ContentAlignment.MiddleRight;
        volumeReadout.TextAlign = ContentAlignment.MiddleRight;
        volumeRail.Preview = fraction => PaintVolume(Percent(fraction));
        volumeRail.Cancelled = delegate { PaintVolume(volume); };
        volumeRail.Commit = delegate(double fraction) {
            if (available && hasVolume && !locked && !compactWindow) {
                int requested = Percent(fraction);
                PaintVolume(requested);
                Command("volume", requested);
            }
        };
        mute.Click += delegate {
            if (volume == 0) Command("volume", 72);
            else Command("mute", !muted);
        };
        progressTick.Tick += delegate { PaintTime(PositionNow()); };
        seek.BeginDrag = delegate { dragTrack = trackId; dragDuration = duration; progressTick.Stop(); };
        seek.Preview = fraction => PaintTime(fraction * dragDuration);
        seek.Cancelled = delegate { dragTrack = ""; UpdateClock(); };
        seek.Commit = delegate(double fraction) {
            string target = dragTrack; dragTrack = "";
            if (target.Length != 0 && target == trackId && available && !locked && !compactWindow) {
                double seconds = Math.Min(duration, Math.Max(0, fraction * dragDuration));
                Emit(new { @event = "command", action = "seek", value = seconds, trackId = target });
                position = seconds; clock.Reset(); if (playing) clock.Start();
            }
            UpdateClock();
        };
        pick.Click += delegate {
            pickerOpen = !pickerOpen; modeOpen = false;
            if (pickerOpen) ReadPage(-1);
            else RefreshLayout();
        };
        previous.Click += delegate { Command("previous"); };
        play.Click += delegate { Command(playing ? "pause" : "play"); };
        next.Click += delegate { Command("next"); };
        fade.Click += delegate { Command("crossfade", !fadeOn); };
        order.Click += delegate { modeOpen = !modeOpen; pickerOpen = false; RefreshLayout(); };
        pageBack.Click += delegate { ReadPage(Math.Max(0, offset - PageSize)); };
        pageNext.Click += delegate { ReadPage(offset + PageSize); };
        for (int i = 0; i < ModeKeys.Length; i++) {
            string mode = ModeKeys[i];
            Button button = modeButtons[i] = ActionButton(ModeNames[i]);
            button.Click += delegate {
                modeOpen = false; RefreshLayout();
                if (currentMode != mode) Command("order", mode);
            };
            Controls.Add(button);
        }
        fade.Enabled = false;
        PaintPlayer();
        foreach (Control surface in new Control[] { this, title, verse, translation }) {
            surface.MouseDown += StartDrag; surface.MouseMove += MoveDrag; surface.MouseUp += EndDrag;
            surface.MouseCaptureChanged += delegate { if (!surface.Capture && drag == surface) drag = null; };
        }
    }

    protected override bool ShowWithoutActivation { get { return true; } }
    private void Emit(object message) {
        if (locked || IsDisposed) return;
        if (notice.Text.Length != 0) { notice.Text = ""; RefreshLayout(); }
        try { Console.Out.WriteLine(json.Serialize(message)); }
        catch (IOException) { Close(); }
    }
    private void Command(string action, object value = null) {
        if (value == null) Emit(new { @event = "command", action = action });
        else Emit(new { @event = "command", action = action, value = value });
    }
    private void ReadPage(int requested) {
        requestedOffset = requested; listPending = true; empty.Text = "正在读取播放列表…"; songs.Items.Clear();
        RefreshLayout(); Command("list", requested);
    }
    private void SelectSong(int index) {
        if (locked || !pickerOpen || listPending || index < 0 || index >= songs.Items.Count) return;
        Row row = (Row)songs.Items[index]; pickerOpen = false; RefreshLayout(); Command("select", row.Token);
    }
    private void DrawSong(object sender, DrawItemEventArgs e) {
        if (e.Index < 0 || e.Index >= songs.Items.Count) return;
        bool selected = (e.State & DrawItemState.Selected) != 0;
        Color ink = e.ForeColor;
        if (!SystemInformation.HighContrast && selected) {
            using (var brush = new SolidBrush(Color.FromArgb(83, 66, 62))) e.Graphics.FillRectangle(brush,e.Bounds);
            ink = Color.White;
        } else e.DrawBackground();
        Rectangle rect = e.Bounds; rect.Inflate(-6, 0);
        TextRenderer.DrawText(e.Graphics, songs.Items[e.Index].ToString(), songs.Font, rect, ink,
            TextFormatFlags.Left | TextFormatFlags.VerticalCenter | TextFormatFlags.SingleLine | TextFormatFlags.EndEllipsis | TextFormatFlags.NoPrefix);
    }
    private void PaintPlayer() {
        play.Text = playing ? "暂停" : "播放";
        previous.Enabled = play.Enabled = next.Enabled = available;
        int index = Array.IndexOf(ModeKeys, currentMode);
        order.Text = index < 0 ? "播放模式" : "模式 · " + ModeNames[index];
        order.Enabled = available && availableModes.Count != 0;
        for (int i = 0; i < modeButtons.Length; i++) {
            modeButtons[i].Enabled = availableModes.Contains(ModeKeys[i]);
            modeButtons[i].BackColor = currentMode == ModeKeys[i] ? Color.FromArgb(99, 75, 67) : pick.BackColor;
        }
        seek.Enabled = available && trackId.Length > 0 && duration > 0;
        mute.Enabled = volumeRail.Enabled = available && hasVolume;
        string muteText = hasVolume && (muted || volume == 0) ? "取消静音" : "静音";
        if (mute.AccessibleName != muteText) mute.AccessibleName = mute.Text = muteText;
        if (!volumeRail.Dragging) PaintVolume(volume);
        UpdateClock();
    }
    private static int Percent(double fraction) { return (int)Math.Round(fraction * 100, MidpointRounding.AwayFromZero); }
    private void PaintVolume(int level) {
        string text = hasVolume && available ? "音量 " + level + "%" : "音量 —";
        if (volumeReadout.Text != text) volumeReadout.Text = text;
        volumeRail.SetFraction(hasVolume && available ? level / 100.0 : 0);
    }
    private double PositionNow() { return Math.Min(duration, Math.Max(0, position + clock.Elapsed.TotalSeconds)); }
    private static string TimeText(double value) {
        long seconds = (long)Math.Floor(Math.Max(0, value));
        return seconds >= 3600 ? String.Format("{0}:{1:00}:{2:00}", seconds / 3600, seconds / 60 % 60, seconds % 60)
                               : String.Format("{0}:{1:00}", seconds / 60, seconds % 60);
    }
    private void PaintTime(double value) {
        string stamp = duration > 0 ? TimeText(value) : "–:––";
        if (elapsed.Text != stamp) elapsed.Text = stamp;
        stamp = duration > 0 ? TimeText(duration) : "–:––";
        if (length.Text != stamp) length.Text = stamp;
        seek.SetFraction(duration > 0 ? value / duration : 0);
        if (!seek.Dragging && value >= duration) progressTick.Stop();
    }
    private void UpdateClock() {
        bool visible = !locked && !compactWindow;
        progressTick.Enabled = available && visible && playing && duration > 0 && !seek.Dragging && PositionNow() < duration;
        if (visible && !seek.Dragging) PaintTime(PositionNow());
    }
    private void RefreshLayout() { if (placed) Fit(anchor); }
    protected override CreateParams CreateParams {
        get {
            CreateParams p = base.CreateParams;
            p.ExStyle |= ToolWindow | NoActivate | Layered | 0x8; // WS_EX_TOPMOST at HWND creation
            if (locked) p.ExStyle |= Transparent;
            return p;
        }
    }
    protected override void WndProc(ref Message message) {
        if (message.Msg == MouseActivate) { message.Result = new IntPtr(3); return; } // MA_NOACTIVATE
        base.WndProc(ref message);
        if (placed && (message.Msg == DisplayChange || message.Msg == DpiChangedMessage)) BeginInvoke((Action)RefreshLayout);
    }
    private static Point Clamp(Point point, Size size, Rectangle area) {
        return new Point(Math.Max(area.Left, Math.Min(point.X, area.Right - size.Width)),
            Math.Max(area.Top, Math.Min(point.Y, area.Bottom - size.Height)));
    }
    private float DpiScale() { using (Graphics g = CreateGraphics()) return g.DpiX / 96f; }
    private static Size RegularSize(Rectangle area, float scale) {
        int width = Math.Min((int)Math.Round(720 * scale), area.Width);
        int height = (int)Math.Round((width < Math.Round(600 * scale) ? 271 : 210) * scale);
        return new Size(width, Math.Min(height, area.Height));
    }
    private static Size StripSize(Rectangle area, float scale) {
        return new Size(Math.Min((int)Math.Round(480 * scale), area.Width), Math.Min((int)Math.Round(68 * scale), area.Height));
    }
    private void Fit(Point point) {
        Rectangle area = Screen.FromPoint(compactWindow ? stripPosition : point).WorkingArea;
        float scale = DpiScale();
        Func<int, int> px = value => (int)Math.Round(value * scale);
        if (compactWindow) {
            Size strip = StripSize(area, scale);
            stripPosition = Clamp(stripPosition, strip, area);
            Bounds = new Rectangle(stripPosition, strip);
            LayoutLyrics();
            return;
        }
        Size regular = RegularSize(area, scale);
        int width = regular.Width, normalHeight = regular.Height;
        anchor = Clamp(point, regular, area);
        int height = locked ? px(142) : normalHeight;
        if (!locked && notice.Text.Length != 0) height += px(30);
        if (modeOpen) height += px(42);
        if (pickerOpen) height += px(242);
        Size size = new Size(width, Math.Min(height, area.Height));
        Bounds = new Rectangle(Clamp(new Point(anchor.X, anchor.Y + normalHeight - size.Height), size, area), size);
        LayoutLyrics();
    }
    private void LayoutLyrics(bool textOnly = false) {
        using (Graphics graphics = CreateGraphics()) {
            float scale = graphics.DpiX / 96f;
            Func<int, int> px = value => (int)Math.Round(value * scale);
            int margin = px(compactWindow ? 14 : 20), close = px(34);
            int top = compactWindow ? (ClientSize.Height - close) / 2 : 0;
            dismiss.SetBounds(ClientSize.Width - close - px(8), top, close, close);
            compactSwitch.SetBounds(dismiss.Left - px(57), top + px(3), px(54), close - px(6));
            compactSwitch.Visible = dismiss.Visible = !locked;
            title.Visible = !compactWindow;
            title.SetBounds(margin, px(8), Math.Max(1, compactSwitch.Left - 2 * margin), px(26));
            bool hasTranslation = !compactWindow && !String.IsNullOrWhiteSpace(translation.Text);
            translation.Visible = hasTranslation;
            if (compactWindow) {
                int right = locked ? ClientSize.Width - margin : compactSwitch.Left - px(8);
                verse.SetBounds(margin,px(3),Math.Max(1,right-margin),Math.Max(1,ClientSize.Height-px(6)));
            } else {
                verse.SetBounds(margin, px(34), Math.Max(1, ClientSize.Width - 2 * margin), px(hasTranslation ? 65 : 97));
                translation.SetBounds(margin, px(99), verse.Width, px(37));
            }
            Font[] sizes = compactWindow ? new Font[] { compactVerse, longVerse, stripVerse } : new Font[] { normalVerse, compactVerse, longVerse };
            foreach (Font font in sizes) {
                Size measured = TextRenderer.MeasureText(graphics, verse.Text, font, new Size(verse.Width, Int32.MaxValue),
                    TextFormatFlags.WordBreak | TextFormatFlags.NoPrefix | TextFormatFlags.TextBoxControl);
                if (measured.Height <= verse.Height || font == sizes[sizes.Length-1]) { verse.Font = font; break; }
            }
            if (textOnly) return;
            if (compactWindow) {
                foreach (Control c in Controls) {
                    if (c != verse && c != compactSwitch && c != dismiss) c.Visible = false;
                }
                return;
            }
            int inner = Math.Max(1, ClientSize.Width - 2 * margin);
            rule.SetBounds(margin, px(139), inner, 1);
            bool narrow = ClientSize.Width < px(600);
            int timeWidth = Math.Min(px(56), inner / 5);
            elapsed.SetBounds(margin, px(141), timeWidth, px(25));
            int soundWidth = narrow ? inner : px(240);
            int soundLeft = margin + inner - soundWidth;
            int soundTop = narrow ? px(169) : elapsed.Top;
            int muteWidth = Math.Min(px(78), soundWidth / 3);
            int levelWidth = Math.Min(px(76), soundWidth / 3);
            mute.SetBounds(soundLeft, soundTop, muteWidth, elapsed.Height);
            volumeReadout.SetBounds(margin + inner - levelWidth, soundTop, levelWidth, elapsed.Height);
            volumeRail.SetBounds(mute.Right + px(5), soundTop, Math.Max(1, volumeReadout.Left - mute.Right - px(8)), elapsed.Height);
            mute.Visible = volumeReadout.Visible = volumeRail.Visible = !locked;
            int timeRight = narrow ? margin + inner : soundLeft - px(16);
            length.SetBounds(timeRight - timeWidth, elapsed.Top, timeWidth, elapsed.Height);
            seek.SetBounds(elapsed.Right + px(3), elapsed.Top, Math.Max(1, length.Left - elapsed.Right - px(6)), elapsed.Height);
            int y = px(narrow ? 199 : 171), buttonHeight = px(30), gap = px(5);
            Button[] transport = { pick, previous, play, next, order, fade };
            if (narrow) {
                PlaceButtons(new Button[] { pick, previous, play, next }, margin, y, inner, buttonHeight, gap);
                y += buttonHeight + gap;
                PlaceButtons(new Button[] { order, fade }, margin, y, inner, buttonHeight, gap);
            } else {
                int small = (inner - 5 * gap) * 13 / 100, x = margin;
                foreach (Button b in new Button[] { pick, previous, play, next }) { b.SetBounds(x,y,small,buttonHeight); x += small + gap; }
                int half = (margin + inner - x - gap) / 2;
                order.SetBounds(x,y,half,buttonHeight); fade.SetBounds(x+half+gap,y,margin+inner-x-half-gap,buttonHeight);
            }
            foreach (Control c in transport) c.Visible = !locked;
            rule.Visible = elapsed.Visible = seek.Visible = length.Visible = !locked;
            y += buttonHeight + px(6);
            notice.Visible = !locked && notice.Text.Length != 0;
            if (notice.Visible) { notice.SetBounds(margin,y,inner,px(25)); y += px(30); }
            foreach (Button b in modeButtons) b.Visible = modeOpen && !locked;
            if (modeOpen) PlaceButtons(modeButtons,margin,y,inner,buttonHeight,gap);
            bool list = !locked && pickerOpen;
            listTitle.Visible = pageNumber.Visible = pageBack.Visible = pageNext.Visible = list;
            songs.Visible = list && !listPending && songs.Items.Count > 0;
            empty.Visible = list && !songs.Visible;
            if (list) {
                int pager = Math.Min(px(68), inner / 6), numbering = Math.Min(px(106), inner / 4);
                pageNext.SetBounds(margin+inner-pager,y,pager,buttonHeight);
                pageBack.SetBounds(pageNext.Left-pager-gap,y,pager,buttonHeight);
                pageNumber.SetBounds(pageBack.Left-numbering-gap,y,numbering,buttonHeight);
                listTitle.SetBounds(margin,y,Math.Max(1,pageNumber.Left-margin-gap),buttonHeight);
                pageBack.Enabled = !listPending && offset > 0;
                pageNext.Enabled = !listPending && total - offset > PageSize;
                y += buttonHeight + gap;
                songs.ItemHeight = px(28);
                songs.SetBounds(margin,y,inner,Math.Max(1,ClientSize.Height-y-px(12)));
                empty.SetBounds(margin,y,inner,px(38));
            }
            pick.Text = pickerOpen ? "收起选曲" : "选曲";
        }
    }
    private static void PlaceButtons(Button[] buttons, int left, int top, int width, int height, int gap) {
        int usable = Math.Max(buttons.Length, width - gap * (buttons.Length - 1));
        for (int i = 0; i < buttons.Length; i++) {
            int start = usable * i / buttons.Length, end = usable * (i+1) / buttons.Length;
            buttons[i].SetBounds(left + start + gap*i, top, end-start, height);
        }
    }
    private void Place() {
        Rectangle area = Screen.PrimaryScreen.WorkingArea;
        Fit(new Point(area.Left, area.Top));
        Point point = new Point(area.Left + (area.Width - Width) / 2, area.Bottom - Height - 24);
        try {
            if (File.Exists(positionFile)) {
                Dictionary<string, object> saved = json.Deserialize<Dictionary<string, object>>(File.ReadAllText(positionFile));
                if (saved["x"] is int && saved["y"] is int) point = new Point((int)saved["x"], (int)saved["y"]);
            }
        } catch (Exception) { /* A missing or unreadable preference uses the primary screen. */ }
        Fit(point);
        placed = true;
    }
    private void SavePosition() {
        if (!moved || String.IsNullOrEmpty(positionFile)) return;
        string temp = positionFile + "." + Guid.NewGuid().ToString("N") + ".tmp";
        try {
            Point save = compactWindow ? ClampRestoreAnchor() : anchor;
            File.WriteAllText(temp, json.Serialize(new { x = save.X, y = save.Y }), new UTF8Encoding(false));
            // Rename within the same directory; also works on portable volumes without NTFS replacement metadata.
            if (MoveFileEx(temp, positionFile, 1)) moved = false; // MOVEFILE_REPLACE_EXISTING
        } catch (IOException) { } catch (UnauthorizedAccessException) { }
        finally { try { File.Delete(temp); } catch (IOException) { } catch (UnauthorizedAccessException) { } }
    }
    private void StartDrag(object sender, MouseEventArgs e) {
        if (locked || e.Button != MouseButtons.Left) return;
        drag = (Control)sender; dragOrigin = Location; dragCursor = drag.PointToScreen(e.Location); drag.Capture = true;
    }
    private void MoveDrag(object sender, MouseEventArgs e) {
        if (drag != sender) return;
        Point pointer = drag.PointToScreen(e.Location);
        Point next = new Point(dragOrigin.X + pointer.X - dragCursor.X, dragOrigin.Y + pointer.Y - dragCursor.Y);
        next = Clamp(next, Size, Screen.FromPoint(pointer).WorkingArea);
        if (Location != next) {
            anchor.Offset(next.X - Left, next.Y - Top);
            if (compactWindow) stripPosition = next;
            Location = next; moved = true;
        }
    }
    private void EndDrag(object sender, MouseEventArgs e) {
        if (drag != sender) return;
        drag = null; ((Control)sender).Capture = false; SavePosition();
    }
    private Point ClampRestoreAnchor() {
        Rectangle area = Screen.FromRectangle(Bounds).WorkingArea;
        return Clamp(anchor, RegularSize(area, DpiScale()), area);
    }
    private void SetCompact(bool value) {
        if (locked || compactWindow == value) return;
        Rectangle area = Screen.FromRectangle(Bounds).WorkingArea;
        if (value) {
            float scale = DpiScale();
            Size regular = RegularSize(area, scale), strip = StripSize(area, scale);
            stripPosition = Clamp(new Point(anchor.X + (regular.Width-strip.Width)/2, anchor.Y + regular.Height-strip.Height), strip, area);
        } else anchor = ClampRestoreAnchor();
        compactWindow = value; modeOpen = false; pickerOpen = false;
        seek.CancelDrag(); volumeRail.CancelDrag();
        compactSwitch.AccessibleName = compactSwitch.Text = value ? "展开" : "缩小";
        verse.Text = VisibleVerse();
        UpdateClock(); RefreshLayout();
    }
    private string VisibleVerse() {
        if (!compactWindow || !String.IsNullOrWhiteSpace(currentVerse)) return currentVerse;
        return String.IsNullOrWhiteSpace(songTitle) ? "等候歌词" : songTitle;
    }
    private void SetLocked(bool value) {
        if (locked == value) return;
        locked = value;
        if (drag != null) { drag.Capture = false; drag = null; SavePosition(); }
        seek.CancelDrag(); volumeRail.CancelDrag();
        if (locked) { pickerOpen = false; modeOpen = false; }
        int style = GetWindowLong(Handle, GwlExStyle);
        SetWindowLong(Handle, GwlExStyle, locked ? style | Transparent : style & ~Transparent);
        dismiss.Visible = !locked;
        UpdateClock(); RefreshLayout();
    }
    private static string Field(Dictionary<string, object> data, string key) {
        object item;
        if (!data.TryGetValue(key, out item) || !(item is string)) return "";
        string value = (string)item;
        return value.Length <= 4096 ? value : value.Substring(0, 4096);
    }
    private static bool Flag(Dictionary<string, object> data, string key) {
        object value; return data.TryGetValue(key,out value) && value is bool && (bool)value;
    }
    private static double Number(Dictionary<string, object> data, string key, double fallback = 0) {
        object value;
        if (!data.TryGetValue(key,out value) || !(value is int || value is long || value is decimal || value is double)) return fallback;
        double number = Convert.ToDouble(value);
        return Double.IsNaN(number) || Double.IsInfinity(number) ? fallback : number;
    }
    private void ApplyPlayer(Dictionary<string, object> data) {
        string id = Field(data,"trackId"); bool online = Flag(data,"available");
        bool changed = trackId != id;
        double seconds = Math.Max(0,Number(data,"duration"));
        if (!online || id != trackId || seconds <= 0) seek.CancelDrag();
        trackId = id; available = online; duration = seconds;
        double level = Number(data,"volume",-1);
        hasVolume = online && level >= 0 && level <= 100;
        volume = hasVolume ? (int)Math.Round(level, MidpointRounding.AwayFromZero) : 0;
        muted = Flag(data,"muted");
        if (!hasVolume) volumeRail.CancelDrag();
        position = Math.Max(0,Math.Min(duration,Number(data,"position")));
        playing = Field(data,"playback") == "playing";
        clock.Reset(); if (playing && online) clock.Start();
        currentMode = Field(data,"mode"); availableModes.Clear();
        object values;
        if (data.TryGetValue("modes",out values) && values is IList)
            foreach (object item in (IList)values) if (Array.IndexOf(ModeKeys,item as string) >= 0) availableModes.Add((string)item);
        PaintPlayer();
        if (modeOpen && !order.Enabled) { modeOpen = false; RefreshLayout(); }
        if (pickerOpen && changed && online) ReadPage(listPending ? requestedOffset : offset);
    }
    private void ApplyList(Dictionary<string, object> data) {
        if (!pickerOpen || locked) return;
        listPending = false;
        offset = Math.Max(0,(int)Number(data,"offset")); requestedOffset = offset; total = Math.Max(0,(int)Number(data,"total"));
        int current = (int)Number(data,"current",-1);
        string name = Field(data,"title"); listTitle.Text = name.Length == 0 ? "当前播放列表" : name;
        songs.BeginUpdate();
        try {
            songs.Items.Clear();
            object items;
            if (data.TryGetValue("tracks",out items) && items is IList) {
                IList list = (IList)items;
                for (int i=0; i<Math.Min(list.Count,PageSize); i++) {
                    var track = list[i] as Dictionary<string,object>;
                    if (track == null) continue;
                    string token = Field(track,"token"), artist = Field(track,"artist"), trackTitle = Field(track,"title");
                    if (token.Length == 0) continue;
                    int index = offset + i;
                    string caption = (index == current ? "▶  " : "") + (index+1).ToString("00") + "   " +
                        (trackTitle.Length != 0 ? trackTitle : "未命名曲目") + (artist.Length == 0 ? "" : "   ·   " + artist);
                    songs.Items.Add(new Row(token,caption));
                    if (index == current) songs.SelectedIndex = songs.Items.Count - 1;
                }
            }
        } finally { songs.EndUpdate(); }
        pageNumber.TextAlign = ContentAlignment.MiddleRight;
        pageNumber.Text = total == 0 ? "0 首" : (offset+1) + "–" + Math.Min(total,offset+songs.Items.Count) + " / " + total;
        empty.Text = "播放列表为空"; RefreshLayout();
    }
    private void Apply(Dictionary<string, object> data) {
        string type = Field(data, "type");
        if (type == "lock") {
            object value;
            if (data.TryGetValue("locked", out value) && value is bool) SetLocked((bool)value);
        } else if (type == "player") ApplyPlayer(data);
        else if (type == "list") ApplyList(data);
        else if (type == "fade") {
            fadeOn = Flag(data,"enabled"); fade.Enabled = Flag(data,"available");
            fade.Text = !fade.Enabled ? "自动过渡 · 不可用" : fadeOn ? "自动过渡 · 开" : "自动过渡 · 关";
            tooltip.SetToolTip(fade,fade.Enabled ? "过渡时长 " + (Math.Max(0,Number(data,"milliseconds")) / 1000).ToString("0.##") + " 秒" : "当前播放器无法使用自动过渡");
        } else if (type == "notice") {
            notice.Text = Field(data,"message");
            if (notice.Text.Length > 0 && !volumeRail.Dragging) PaintVolume(volume);
            if (notice.Text.Length > 0 && listPending) { listPending = false; empty.Text = "请重新打开选曲重试"; }
            RefreshLayout();
        } else if (type == "text") {
            songTitle = Field(data, "title"); currentVerse = Field(data, "line");
            title.Text = songTitle.Length == 0 || songTitle == "STRATA" ? "STRATA" : "STRATA  ·  " + songTitle;
            string line = VisibleVerse(), translated = Field(data, "translation");
            if (verse.Text != line || translation.Text != translated) {
                verse.Text = line; translation.Text = translated; LayoutLyrics(true);
            }
        }
    }
    private void Post(Action action) {
        try { if (!IsDisposed && !Disposing) BeginInvoke(action); } catch (InvalidOperationException) { }
    }
    private void ReadCommands() {
        var parser = new JavaScriptSerializer { MaxJsonLength = 65536, RecursionLimit = 8 };
        try {
            using (var input = new StreamReader(Console.OpenStandardInput(), new UTF8Encoding(false, true))) {
                string line;
                while ((line = input.ReadLine()) != null) {
                    if (line.Length > parser.MaxJsonLength) continue;
                    Dictionary<string, object> message;
                    try { message = parser.Deserialize<Dictionary<string, object>>(line); }
                    catch (ArgumentException) { continue; } catch (InvalidOperationException) { continue; }
                    if (message != null) Post(delegate { Apply(message); });
                }
            }
        } catch (IOException) { } catch (DecoderFallbackException) { }
        finally { Post(Close); }
    }
    protected override void OnLoad(EventArgs e) { base.OnLoad(e); Place(); }
    protected override void OnShown(EventArgs e) {
        base.OnShown(e);
        BeginInvoke((Action)delegate {
            if (!IsWindowVisible(Handle)) ShowWindow(Handle, 4); // SW_SHOWNOACTIVATE
            if (!IsWindowVisible(Handle)) { Close(); return; }
            SetWindowPos(Handle, new IntPtr(-1), 0, 0, 0, 0, 0x13); // HWND_TOPMOST, no activation or resize
            var reader = new Thread(ReadCommands) { IsBackground = true, Name = "STRATA lyric pipe" };
            reader.Start();
            Console.Out.WriteLine(json.Serialize(new { @event = "ready", hwnd = Handle.ToInt64().ToString() }));
            Console.Out.Flush();
        });
    }
    protected override void OnFormClosed(FormClosedEventArgs e) { progressTick.Dispose(); tooltip.Dispose(); SavePosition(); base.OnFormClosed(e); }
    [STAThread]
    private static void Main() {
        try {
            try { SetProcessDpiAwarenessContext(new IntPtr(-4)); }
            catch (EntryPointNotFoundException) { SetProcessDPIAware(); }
            Console.SetOut(new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false)) { AutoFlush = true });
            Console.SetError(new StreamWriter(Console.OpenStandardError(), new UTF8Encoding(false)) { AutoFlush = true });
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            using (var window = new DesktopLyrics()) Application.Run(window);
        } catch (Exception error) { Console.Error.WriteLine(error.Message); Environment.ExitCode = 1; }
    }
}
