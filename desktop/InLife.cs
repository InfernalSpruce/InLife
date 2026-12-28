using System.Net.Http;
using System.Text.RegularExpressions;
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Drawing;
using System.IO;
using System.Windows.Forms;
using System.Collections.Generic;
using System.Web.Script.Serialization;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

[assembly: System.Runtime.Versioning.TargetFramework(".NETFramework,Version=v4.7")]

internal sealed class InLifeWindow : Form
{
    private static readonly Uri RemoteHome = new Uri("https://inlife-notes.vercel.app/");
    private static readonly string Bundle = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "site");
    private static readonly bool Offline = File.Exists(Path.Combine(Bundle, "index.html"));
    private static readonly Uri Home = Offline ? new Uri("https://inlife.example/") : RemoteHome;
#if INLIFE_LOCAL_PREVIEW
    private static readonly bool Preview = true;
#else
    private static readonly bool Preview = false;
#endif
    private static readonly string ProfileRoot = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "InLife");
    private static readonly bool UseMainProfile = Preview && Offline &&
        String.Equals(Path.GetFullPath(AppDomain.CurrentDomain.BaseDirectory).TrimEnd(Path.DirectorySeparatorChar),
            Path.Combine(ProfileRoot, "Updates", "Current Vesrion"), StringComparison.OrdinalIgnoreCase) &&
        File.Exists(Path.Combine(ProfileRoot, "PreviewUseMainProfile.enabled"));

    private static bool AnotherInLifeIsRunning()
    {
        using (var own = Process.GetCurrentProcess())
        {
            foreach (var other in Process.GetProcessesByName(own.ProcessName))
                using (other)
                    try { if (other.Id != own.Id && other.SessionId == own.SessionId && !other.HasExited) return true; }
                    catch (InvalidOperationException) { }
        }
        return false;
    }
    private static readonly HttpClient updates = new HttpClient { Timeout = TimeSpan.FromSeconds(8) };
    private static readonly Regex EntryAsset = new Regex("/assets/index-[A-Za-z0-9_-]+[.]js");
    private readonly Timer timer = new Timer { Interval = 120000 };
    private readonly Timer smokeDeadline = new Timer { Interval = 18000 };
    private readonly Button refresh = new Button { Dock = DockStyle.Top, Height = 39, Visible = false,
        FlatStyle = FlatStyle.Flat, BackColor = Color.FromArgb(224, 238, 255), ForeColor = Color.FromArgb(19, 61, 110),
        Text = "↓  Доступно обновление InLife  ·  Перезагрузить" };
    [DllImport("user32.dll")] private static extern int GetWindowLong(IntPtr handle, int index);
    [DllImport("user32.dll")] private static extern int SetWindowLong(IntPtr handle, int index, int style);
    [DllImport("user32.dll")] private static extern bool SetWindowPos(IntPtr handle, IntPtr after, int x, int y, int cx, int cy, uint flags);
    [DllImport("user32.dll")] private static extern bool IsZoomed(IntPtr handle);
    [DllImport("dwmapi.dll")] private static extern int DwmSetWindowAttribute(IntPtr handle, int attribute, ref uint value, int size);
    [DllImport("dwmapi.dll")] private static extern int DwmGetWindowAttribute(IntPtr handle, int attribute, out uint value, int size);
    private const int CaptionStyle = 0x00C00000;
    private const int DwmBorderColor = 34;
    [StructLayout(LayoutKind.Sequential)]
    private struct WindowLimits
    {
        public Point Reserved, MaxSize, MaxPosition, MinTrackSize, MaxTrackSize;
    }

    protected override void WndProc(ref Message message)
    {
        // A maximized custom frame should fill the working area, not reserve a native resize border.
        if (message.Msg == 0x0083 && windowChromeActive && IsZoomed(message.HWnd))
        {
            message.Result = IntPtr.Zero;
            return;
        }
        base.WndProc(ref message);
        if (message.Msg != 0x0024 || !windowChromeActive || !IsHandleCreated) return;
        var screen = Screen.FromHandle(Handle);
        var work = screen.WorkingArea;
        var limits = (WindowLimits)Marshal.PtrToStructure(message.LParam, typeof(WindowLimits));
        limits.MaxPosition = new Point(work.Left - screen.Bounds.Left, work.Top - screen.Bounds.Top);
        limits.MaxSize = new Point(work.Width, work.Height);
        Marshal.StructureToPtr(limits, message.LParam, false);
    }

    private bool WindowFitsWorkArea()
    {
        var work = Screen.FromHandle(Handle).WorkingArea;
        return WindowState == FormWindowState.Maximized && work == RectangleToScreen(ClientRectangle);
    }

    private bool windowChromeSupported;
    private bool windowChromeActive;

    private void SetWindowChrome(bool active)
    {
        if (windowChromeActive == active || IsDisposed || !IsHandleCreated) return;
        var style = GetWindowLong(Handle, -16);
        SetWindowLong(Handle, -16, active ? style & ~CaptionStyle : style | CaptionStyle);
        windowChromeActive = active;
        // Keep the normal window's native resize handles without the visible DWM outline.
        uint border = active ? 0xFFFFFFFEu : 0xFFFFFFFFu;
        DwmSetWindowAttribute(Handle, DwmBorderColor, ref border, sizeof(uint));
        if (active && WindowState == FormWindowState.Maximized)
        {
            // Removing the caption can make Windows extend the maximized frame over the taskbar.
            var work = Screen.FromHandle(Handle).WorkingArea;
            SetWindowPos(Handle, IntPtr.Zero, work.Left, work.Top, work.Width, work.Height, 0x0034);
        }
        else SetWindowPos(Handle, IntPtr.Zero, 0, 0, 0, 0, 0x0037);
        ReportWindowState();
    }

    private void ReportWindowState()
    {
        if (windowChromeActive && !IsDisposed && web.CoreWebView2 != null && web.Source != null && OnSite(web.Source.AbsoluteUri))
            web.CoreWebView2.PostWebMessageAsString("inlife:window:state:" + (WindowState == FormWindowState.Maximized ? "maximized" : "normal"));
    }

    private bool ReceiveWindowChrome(string command)
    {
        if (!windowChromeSupported || !command.StartsWith("inlife:window:", StringComparison.Ordinal)) return false;
        switch (command)
        {
            case "inlife:window:ready": SetWindowChrome(true); ReportWindowState(); break;
            case "inlife:window:unready": SetWindowChrome(false); break;
            case "inlife:window:minimize": if (windowChromeActive) WindowState = FormWindowState.Minimized; break;
            case "inlife:window:maximize": if (windowChromeActive) WindowState = WindowState == FormWindowState.Maximized ? FormWindowState.Normal : FormWindowState.Maximized; break;
            case "inlife:window:close": if (windowChromeActive) Close(); break;
        }
        return true;
    }

    private bool checking;
    private readonly bool smoke;
    private readonly bool smokeWindow;
    private readonly WebView2 web = new WebView2 { Dock = DockStyle.Fill };
    private readonly Panel startup = new Panel { Dock = DockStyle.Fill, BackColor = Color.FromArgb(248, 250, 253) };
    private readonly PictureBox startupMark = new PictureBox { Size = new Size(62, 62), SizeMode = PictureBoxSizeMode.Zoom };
    private readonly Label status = new Label { Height = 105, TextAlign = ContentAlignment.TopCenter, ForeColor = Color.FromArgb(37, 50, 71) };
    private readonly Timer startupMotion = new Timer { Interval = 36 };
    private int startupPhase;
    private bool downloading;
    private string stagedUpdate;
    private Form usageWindow;
    private readonly BuildinConnection buildin = new BuildinConnection();
    private readonly ChatGPTConnection chatGPT = new ChatGPTConnection(Path.Combine(ProfileRoot, Preview ? "AI-Preview" : "AI"));

    [STAThread]
    private static int Main(string[] args)
    {
        int previous;
        if (args.Length == 2 && args[0] == "--after-update" && Int32.TryParse(args[1], out previous))
        {
            try { using (var running = Process.GetProcessById(previous)) if (!running.WaitForExit(20000)) return 4; }
            catch (ArgumentException) { }
        }
        if (args.Length == 1 && args[0] == "--check-runtime")
        {
            try { return String.IsNullOrEmpty(CoreWebView2Environment.GetAvailableBrowserVersionString()) ? 2 : 0; }
            catch { return 2; }
        }

        if (args.Length == 1 && args[0] == "--check-preview") return Preview && Offline ? 0 : 2;
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        if (args.Length == 2 && args[0] == "--check-preview-profile")
            return Preview && args[1] == (UseMainProfile ? "main" : "isolated") ? 0 : 2;
        var smokeWindow = args.Length == 1 && args[0] == "--smoke-window";
        var smoke = smokeWindow || (args.Length == 1 && args[0] == "--smoke");
        if (!smoke && UseMainProfile && AnotherInLifeIsRunning())
        {
            MessageBox.Show("Закройте обычный InLife, затем снова запустите тестовую сборку. Они используют один профиль.",
                "InLife", MessageBoxButtons.OK, MessageBoxIcon.Information);
            return 5;
        }
        if (!smoke && Offline && !Preview && PortableUpdate.LaunchCurrent()) return 0;
        using (var app = new InLifeWindow(smoke, smokeWindow))
            Application.Run(app);
        return smoke ? Environment.ExitCode : 0;
    }

    private InLifeWindow(bool smoke, bool smokeWindow)
    {
        this.smoke = smoke;
        this.smokeWindow = smokeWindow;
        buildin.CoolingDown += until =>
        {
            if (!IsDisposed && web.CoreWebView2 != null && web.Source != null && OnSite(web.Source.AbsoluteUri))
                web.CoreWebView2.PostWebMessageAsJson(new JavaScriptSerializer().Serialize(new {
                    type = "inlife:buildin-cooldown", until = until.ToUnixTimeMilliseconds()
                }));
        };
        if (smoke)
        {
            Opacity = 0;
            ShowInTaskbar = false;
            Environment.ExitCode = 3;
            smokeDeadline.Tick += delegate { Close(); };
            smokeDeadline.Start();
        }
        Text = Preview ? "InLife (Local Preview)" : "InLife";
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        StartPosition = FormStartPosition.CenterScreen;
        AutoScaleDimensions = new SizeF(96, 96);
        AutoScaleMode = AutoScaleMode.Dpi;
        WindowState = FormWindowState.Maximized;
        Size = new Size(1240, 850);
        MinimumSize = new Size(435, 400);
        SizeChanged += delegate { ReportWindowState(); };
        status.Text = "InLife\r\n\r\nОткрываем пространство…";
        status.Font = new Font("Segoe UI", 13F);
        refresh.FlatAppearance.BorderSize = 0;
        startupMark.Image = Icon.ToBitmap();
        startup.Controls.Add(startupMark);
        startup.Controls.Add(status);
        startup.Resize += delegate { PositionStartup(); };
        startupMotion.Tick += delegate { startupPhase++; PositionStartup(); };
        if (SystemInformation.IsMenuAnimationEnabled && !smoke) startupMotion.Start();
        Controls.Add(startup);
        Controls.Add(web);
        Controls.Add(refresh);
        startup.BringToFront();
        refresh.Click += delegate { web.CoreWebView2.Reload(); };
        timer.Tick += async delegate { await CheckForUpdates(); };
        FormClosed += delegate { timer.Dispose(); startupMotion.Dispose(); smokeDeadline.Dispose(); };
        Shown += async delegate
        {
            try
            {
                var shared = !smoke && UseMainProfile;
                var profile = Path.Combine(ProfileRoot, smokeWindow ? "SmokeWindowWebView2" : smoke ? "SmokeWebView2" : Preview && !shared ? "AuditPreviewWebView2" : "WebView2");
                var options = shared ? new CoreWebView2EnvironmentOptions { ExclusiveUserDataFolderAccess = true } : null;
                var environment = await CoreWebView2Environment.CreateAsync(null, profile, options);
                if (IsDisposed) return;
                await web.EnsureCoreWebView2Async(environment);
                if (IsDisposed) return;
                web.CoreWebView2.Settings.IsWebMessageEnabled = Offline && (!smoke || smokeWindow);
                web.CoreWebView2.Settings.AreHostObjectsAllowed = false;
                if (Offline)
                {
                    web.CoreWebView2.SetVirtualHostNameToFolderMapping(Home.IdnHost, Bundle, CoreWebView2HostResourceAccessKind.Deny);
                    if (!smoke || smokeWindow)
                    {
                        try
                        {
                            web.CoreWebView2.Settings.IsNonClientRegionSupportEnabled = true;
                            windowChromeSupported = true;
                        }
                        catch (NotImplementedException) { }
                        catch (COMException) { }
                        await web.CoreWebView2.AddScriptToExecuteOnDocumentCreatedAsync(
                            "if (window.top === window) { window.inlifePortableUpdates = location.origin === 'https://inlife.example';" +
                            "window.inlifeLocalPreview = " + (Preview ? "true" : "false") + ";" +
                            "window.inlifeWindowChrome = " + (windowChromeSupported ? "true" : "false") + ";" +
                            "window.inlifeSupabaseUsage = window.inlifePortableUpdates && !window.inlifeLocalPreview; }");
                        web.CoreWebView2.WebMessageReceived += ReceiveUpdate;
                    }
                    if (smoke)
                    {
                        web.CoreWebView2.AddWebResourceRequestedFilter("*", CoreWebView2WebResourceContext.All);
                        web.CoreWebView2.WebResourceRequested += delegate(object sender, CoreWebView2WebResourceRequestedEventArgs e)
                        {
                            var uri = new Uri(e.Request.Uri);
                            if (!OnSite(e.Request.Uri) && (uri.Scheme == "http" || uri.Scheme == "https"))
                                e.Response = environment.CreateWebResourceResponse(null, 503, "Offline test", "");
                        };
                    }
                }
                web.CoreWebView2.NavigationStarting += delegate(object sender, CoreWebView2NavigationStartingEventArgs e)
                {
                    if (OnSite(e.Uri)) return;
                    e.Cancel = true;
                    if (e.IsUserInitiated) OpenExternal(e.Uri);
                };
                web.CoreWebView2.NewWindowRequested += delegate(object sender, CoreWebView2NewWindowRequestedEventArgs e)
                {
                    e.Handled = true;
                    if (e.IsUserInitiated && OnSite(e.Uri)) web.CoreWebView2.Navigate(e.Uri);
                    else if (e.IsUserInitiated) OpenExternal(e.Uri);
                };
                web.CoreWebView2.ContentLoading += delegate { SetWindowChrome(false); };
                web.CoreWebView2.ProcessFailed += delegate { SetWindowChrome(false); };
                web.CoreWebView2.NavigationCompleted += async delegate(object sender, CoreWebView2NavigationCompletedEventArgs e)
                {
                    startup.Visible = !e.IsSuccess && e.WebErrorStatus != CoreWebView2WebErrorStatus.OperationCanceled;
                    if (!startup.Visible) startupMotion.Stop();
                    if (startup.Visible) status.Text = "Не удалось открыть InLife. Проверьте подключение и нажмите Ctrl+R.";
                    if (e.IsSuccess)
                    {
                        refresh.Visible = false;
                        if (!smoke && !Offline) timer.Start();
                    }
                    if (smoke)
                    {
                        try
                        {
                            Console.Error.WriteLine("WebView navigation: " + e.IsSuccess + " " + e.WebErrorStatus);
                            for (var attempt = 0; e.IsSuccess && attempt < 50 && !IsDisposed; attempt++)
                            {
                                var ready = await web.CoreWebView2.ExecuteScriptAsync("!!document.querySelector('.sync-button')");
                                if (ready == "true")
                                {
                                    if (smokeWindow)
                                    {
                                        if (!windowChromeActive) { await System.Threading.Tasks.Task.Delay(160); continue; }
                                        var nativeReady = await TestWindowChrome();
                                        if (nativeReady) Environment.ExitCode = 0;
                                        break;
                                    }
                                    if (Offline)
                                    {
                                        await web.CoreWebView2.ExecuteScriptAsync("document.querySelector('.sync-button').click()");
                                        await System.Threading.Tasks.Task.Delay(300);
                                        ready = await web.CoreWebView2.ExecuteScriptAsync("!!document.querySelector('dialog[open]')");
                                    }
                                    if (ready == "true") Environment.ExitCode = 0;
                                    break;
                                }
                                await System.Threading.Tasks.Task.Delay(160);
                            }
                        }
                        catch (Exception error) { Console.Error.WriteLine(error); }
                        finally { if (!IsDisposed) Close(); }
                    }
                };
                web.CoreWebView2.Navigate(Offline ? new Uri(Home, "index.html").AbsoluteUri : Home.AbsoluteUri);
            }
            catch (Exception error)
            {
                if (smoke) { Console.Error.WriteLine(error); Close(); return; }
                status.Text = "Для запуска InLife нужен Microsoft Edge WebView2 Runtime.\r\n\r\n"
                    + "Установите его с сайта Microsoft или откройте InLife в браузере.";
                status.Cursor = Cursors.Hand;
                status.Click += delegate { OpenExternal("https://developer.microsoft.com/microsoft-edge/webview2/"); };
            }
        };
    }

    private void PositionStartup()
    {
        int y = Math.Max(20, (startup.Height - 145) / 2);
        startupMark.Location = new Point(Math.Max(0, (startup.Width - startupMark.Width) / 2),
            y - (int)(3 + 3 * Math.Sin(startupPhase * .14)));
        status.SetBounds(18, y + 75, Math.Max(0, startup.Width - 36), status.Height);
    }

    private async void ReceiveUpdate(object sender, CoreWebView2WebMessageReceivedEventArgs message)
    {
        if (!OnSite(message.Source) || !Offline) return;
        var source = new Uri(message.Source);
        if (source.AbsolutePath != "/" && source.AbsolutePath != "/index.html") return;
        string value;
        try { value = message.TryGetWebMessageAsString(); }
        catch (ArgumentException) { return; }
        if (ReceiveWindowChrome(value)) return;
        if (smoke) return;
        var usage = Regex.Match(value, @"\Ainlife:supabase-usage:(connect|refresh):([a-z0-9]{20}):([a-f0-9-]{36}):([a-f0-9-]{36})\z");
        if (usage.Success)
        {
            if (Preview) return;
            ShowSupabaseUsage(usage.Groups[2].Value, usage.Groups[3].Value, usage.Groups[4].Value, usage.Groups[1].Value == "connect");
            return;
        }
        if (value.StartsWith("inlife:bookmark-preview:", StringComparison.Ordinal))
        {
            await ReceiveBookmarkPreview(value.Substring("inlife:bookmark-preview:".Length));
            return;
        }
        if (value.StartsWith("inlife:chatgpt:", StringComparison.Ordinal))
        {
            await ReceiveChatGPT(value.Substring("inlife:chatgpt:".Length));
            return;
        }
        if (value.StartsWith("inlife:buildin:", StringComparison.Ordinal))
        {
            await ReceiveBuildin(value.Substring("inlife:buildin:".Length));
            return;
        }
        if (Preview) return;
        if (value == "inlife:apply-update" && stagedUpdate != null)
        {
            try { PortableUpdate.Restart(stagedUpdate); Close(); }
            catch { ReportUpdate("failed"); }
            return;
        }
        var match = Regex.Match(value, @"\Ainlife:download-update:(v[0-9]{1,5}\.[0-9]{1,5}\.[0-9]{1,5})\z");
        if (!match.Success || downloading) return;
        downloading = true;
        stagedUpdate = null;
        try
        {
            await PortableUpdate.Stage(match.Groups[1].Value);
            stagedUpdate = match.Groups[1].Value;
            ReportUpdate("ready");
        }
        catch { ReportUpdate("failed"); }
        finally { downloading = false; }
    }

    private async System.Threading.Tasks.Task<bool> TestWindowChrome()
    {
        if ((GetWindowLong(Handle, -16) & CaptionStyle) != 0 || !WindowFitsWorkArea()) return false;
        var ready = await web.CoreWebView2.ExecuteScriptAsync("!!document.querySelector('.native-titlebar .workspace-tabs')");
        if (ready != "true") return false;
        await web.CoreWebView2.ExecuteScriptAsync("document.querySelectorAll('.sidebar .tree-page')[1]?.click()");
        await System.Threading.Tasks.Task.Delay(250);
        if (!windowChromeActive || (GetWindowLong(Handle, -16) & CaptionStyle) != 0) return false;
        var initial = WindowState;
        await web.CoreWebView2.ExecuteScriptAsync("document.querySelectorAll('.native-window-controls button')[1].click()");
        await System.Threading.Tasks.Task.Delay(250);
        if (WindowState == initial) return false;
        uint border;
        if (DwmGetWindowAttribute(Handle, DwmBorderColor, out border, sizeof(uint)) == 0 && border != 0xFFFFFFFEu) return false;
        await web.CoreWebView2.ExecuteScriptAsync("document.querySelectorAll('.native-window-controls button')[1].click()");
        await System.Threading.Tasks.Task.Delay(250);
        if (WindowState != initial || !WindowFitsWorkArea()) return false;
        await web.CoreWebView2.ExecuteScriptAsync("document.querySelector('.native-window-controls button').click()");
        await System.Threading.Tasks.Task.Delay(250);
        if (WindowState != FormWindowState.Minimized) return false;
        WindowState = initial;
        SetWindowChrome(false);
        var restored = (GetWindowLong(Handle, -16) & CaptionStyle) == CaptionStyle;
        return restored;
    }

    private void ReportUpdate(string stage)
    {
        if (!IsDisposed && web.CoreWebView2 != null) web.CoreWebView2.PostWebMessageAsString("inlife:update:" + stage);
    }

    private sealed class UsageForm : Form
    {
        internal bool BackgroundLoad;
        protected override bool ShowWithoutActivation { get { return BackgroundLoad; } }
    }

    private static readonly string[] UsageLabels = {
        "Storage Size", "Egress", "Database Size", "Log Ingestion", "Log Query", "Monthly Active Users",
        "Cached Egress", "Monthly Active Third-Party Users", "Realtime Concurrent Peak Connections",
        "Realtime Messages", "Edge Function Invocations", "Monthly Active SSO Users", "Storage Image Transformations"
    };

    private const string ReadUsageCards = @"((labels) => {
        const refs = ['storageSize','egress','dbSize','logIngestion','logQuery','mau','cachedEgress','',
            'realtimePeakConnections','realtimeMessageCount','funcInvocations','mauSso','storageImageTransformations'];
        const lines = node => (node?.innerText || '').split('\n').map(line => line.trim()).filter(Boolean);
        const metrics = {};
        for (const [i, label] of labels.entries()) {
            const ref = refs[i];
            const node = ref ? [...document.querySelectorAll('a[href$=""#' + ref + '""]')].find(a => lines(a)[0] === label)
                : [...document.querySelectorAll('span,p')].find(a => a.innerText === label)?.parentElement?.parentElement;
            const [heading, value] = lines(node);
            if (heading !== label || !value) continue;
            metrics[label] = i >= 11 && node.parentElement?.querySelector('a[href*=""billingBreakdownUsage""]') ? 'Unavailable' : value;
        }
        return { projectOnly: document.body?.innerText.includes('This project only.') || false, metrics };
    })";

    private void ShowSupabaseUsage(string project, string owner, string request, bool interactive)
    {
        if (usageWindow != null && !usageWindow.IsDisposed)
        {
            if (!interactive) { ReportSupabaseUsage(request, "pending"); return; }
            usageWindow.Close();
        }
        var profile = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "InLife", "SupabaseDashboard", owner);
        var binding = Path.Combine(profile, "usage-org-" + project);
        string org = null;
        try { if (File.Exists(binding)) org = File.ReadAllText(binding); }
        catch (IOException) { }
        if (org == null || !Regex.IsMatch(org, @"\A[a-z0-9-]{1,64}\z")) org = null;
        if (!interactive && org == null) { ReportSupabaseUsage(request, "connect"); return; }
        var url = "https://supabase.com/dashboard/org/" + (interactive ? "_" : org) + "/usage?projectRef=" + project;
        var window = new UsageForm { Text = "Подключение квоты Supabase", StartPosition = FormStartPosition.CenterParent,
            Size = new Size(1080, 770), MinimumSize = new Size(465, 420), ShowInTaskbar = false,
            BackgroundLoad = !interactive, Opacity = interactive ? 1 : 0 };
        usageWindow = window;
        var view = new WebView2 { Dock = DockStyle.Fill };
        var toolbar = new Panel { Dock = DockStyle.Top, Height = 38 };
        var locationLabel = new Label { Text = "supabase.com", Dock = DockStyle.Fill, TextAlign = ContentAlignment.MiddleLeft, Padding = new Padding(12, 0, 0, 0) };
        var retry = new Button { Text = "Начать заново", Width = 140, Dock = DockStyle.Right };
        toolbar.Controls.Add(locationLabel);
        toolbar.Controls.Add(retry);
        window.Controls.Add(view);
        window.Controls.Add(toolbar);
        var poll = new Timer { Interval = 750 };
        var timeout = new Timer { Interval = interactive ? 240000 : 30000 };
        var codec = new JavaScriptSerializer { MaxJsonLength = 8192 };
        var reading = false;
        var delivered = false;
        var organizationReport = false;
        var returnedToReport = false;
        Form authWindow = null;
        retry.Click += delegate
        {
            if (authWindow != null && !authWindow.IsDisposed) authWindow.Close();
            organizationReport = false;
            returnedToReport = false;
            timeout.Stop();
            timeout.Start();
            if (view.CoreWebView2 != null) view.CoreWebView2.Navigate(url);
        };
        timeout.Tick += delegate { window.Close(); };
        poll.Tick += async delegate
        {
            var address = view.Source;
            if (reading || address == null || !DashboardHost(address.AbsoluteUri) || address.IdnHost != "supabase.com") return;
            var route = Regex.Match(address.AbsolutePath, @"\A/dashboard/org/([a-z0-9-]{1,64})/usage/?\z");
            if (!route.Success || (!organizationReport && address.Query != "?projectRef=" + project) ||
                (organizationReport && (address.Query.Length != 0 || route.Groups[1].Value != org))) return;
            reading = true;
            try
            {
                var inspected = await view.CoreWebView2.ExecuteScriptAsync(ReadUsageCards + "(" + codec.Serialize(UsageLabels) + ")");
                if (window.IsDisposed || view.Source != address || inspected.Length > 8192 || inspected == "null") return;
                var snapshot = codec.Deserialize<UsageSnapshot>(inspected);
                if (snapshot == null || snapshot.metrics == null || !snapshot.metrics.ContainsKey("Storage Size")) return;
                if (!organizationReport)
                {
                    if (!snapshot.projectOnly) return;
                    org = route.Groups[1].Value;
                    organizationReport = true;
                    view.CoreWebView2.Navigate("https://supabase.com/dashboard/org/" + org + "/usage");
                    return;
                }
                if (snapshot.projectOnly) return;
                var metrics = new Dictionary<string, string>();
                foreach (var label in UsageLabels)
                {
                    string metric;
                    if (snapshot.metrics.TryGetValue(label, out metric) && metric != null && metric.Length <= 80 &&
                        (metric == "Unavailable" || Regex.IsMatch(metric, @"\A[0-9][0-9.,\s/()<>%A-Za-z-]*\z")) &&
                        (metric == "Unavailable" || metric.Contains("/")))
                        metrics[label] = metric;
                }
                if (!metrics.ContainsKey("Storage Size") || !metrics.ContainsKey("Database Size")) return;
                try { File.WriteAllText(binding, org); } catch (IOException) { }
                delivered = true;
                ReportSupabaseUsage(request, "ready", metrics);
                window.Close();
            }
            catch (InvalidOperationException) { }
            catch (ArgumentException) { }
            catch (System.Runtime.InteropServices.COMException) { }
            finally { reading = false; }
        };
        window.Shown += async delegate
        {
            try
            {
                var environment = await CoreWebView2Environment.CreateAsync(null, profile);
                if (window.IsDisposed) return;
                await view.EnsureCoreWebView2Async(environment);
                if (window.IsDisposed) return;
                ConfigureDashboardView(view, () => locationLabel.Text = "Supabase не смог продолжить вход. Нажмите «Начать заново».");
                view.CoreWebView2.SourceChanged += delegate
                {
                    locationLabel.Text = view.Source == null ? "supabase.com" : view.Source.IdnHost;
                };
                view.CoreWebView2.NavigationCompleted += delegate(object sender, CoreWebView2NavigationCompletedEventArgs e)
                {
                    if (!e.IsSuccess)
                    {
                        if (interactive && e.WebErrorStatus != CoreWebView2WebErrorStatus.OperationCanceled)
                            locationLabel.Text = "Не удалось загрузить страницу входа. Нажмите «Начать заново».";
                        return;
                    }
                    var source = view.Source;
                    if (interactive && !returnedToReport && !organizationReport && source != null &&
                        source.IdnHost == "supabase.com" && Regex.IsMatch(source.AbsolutePath,
                            @"\A/dashboard(?:/organizations|/org/[a-z0-9-]+|/project/[a-z0-9]+)?/?\z"))
                    {
                        returnedToReport = true;
                        view.CoreWebView2.Navigate(url);
                    }
                };
                view.CoreWebView2.NewWindowRequested += async delegate(object sender, CoreWebView2NewWindowRequestedEventArgs e)
                {
                    e.Handled = true;
                    if (!interactive || (e.Uri != "about:blank" && !DashboardHost(e.Uri)) ||
                        (authWindow != null && !authWindow.IsDisposed)) return;
                    using (var deferral = e.GetDeferral())
                    {
                        var popup = new Form { Text = "Вход в Supabase", StartPosition = FormStartPosition.CenterParent,
                            Size = new Size(780, 720), ShowInTaskbar = false };
                        authWindow = popup;
                        var auth = new WebView2 { Dock = DockStyle.Fill };
                        var authLocation = new Label { Text = "Вход через Supabase", Dock = DockStyle.Top,
                            Height = 30, TextAlign = ContentAlignment.MiddleLeft, Padding = new Padding(12, 0, 0, 0) };
                        popup.Controls.Add(auth);
                        popup.Controls.Add(authLocation);
                        try
                        {
                            popup.Show(window);
                            await auth.EnsureCoreWebView2Async(environment);
                            if (popup.IsDisposed || window.IsDisposed) return;
                            ConfigureDashboardView(auth, () => authLocation.Text = "Переход остановлен. Закройте это окно и начните вход заново.");
                            auth.CoreWebView2.SourceChanged += delegate
                            {
                                if (auth.Source != null && DashboardHost(auth.Source.AbsoluteUri)) authLocation.Text = auth.Source.IdnHost;
                            };
                            auth.CoreWebView2.NewWindowRequested += delegate(object source, CoreWebView2NewWindowRequestedEventArgs args)
                            {
                                args.Handled = true;
                                if (args.IsUserInitiated && DashboardHost(args.Uri)) auth.CoreWebView2.Navigate(args.Uri);
                            };
                            auth.CoreWebView2.WindowCloseRequested += delegate { popup.Close(); };
                            e.NewWindow = auth.CoreWebView2;
                        }
                        catch
                        {
                            if (!popup.IsDisposed) popup.Close();
                            if (!window.IsDisposed) locationLabel.Text = "Не удалось открыть окно входа Supabase.";
                        }
                    }
                };
                view.CoreWebView2.Navigate(url);
                poll.Start();
                timeout.Start();
            }
            catch
            {
                if (!window.IsDisposed) window.Close();
            }
        };
        window.FormClosed += delegate
        {
            usageWindow = null;
            if (authWindow != null && !authWindow.IsDisposed) authWindow.Close();
            poll.Dispose();
            timeout.Dispose();
            if (!delivered) ReportSupabaseUsage(request, interactive ? "unavailable" : "connect");
        };
        window.Show(this);
    }

    private static void ConfigureDashboardView(WebView2 view, Action onBlocked)
    {
        view.CoreWebView2.Settings.IsWebMessageEnabled = false;
        view.CoreWebView2.Settings.AreHostObjectsAllowed = false;
        view.CoreWebView2.Settings.AreDevToolsEnabled = false;
        view.CoreWebView2.NavigationStarting += delegate(object sender, CoreWebView2NavigationStartingEventArgs e)
        {
            if (e.Uri == "about:blank" || DashboardHost(e.Uri)) return;
            e.Cancel = true;
            onBlocked();
        };
        view.CoreWebView2.PermissionRequested += delegate(object sender, CoreWebView2PermissionRequestedEventArgs e)
        { e.State = CoreWebView2PermissionState.Deny; };
        view.CoreWebView2.DownloadStarting += delegate(object sender, CoreWebView2DownloadStartingEventArgs e)
        { e.Cancel = true; };
    }

    public sealed class UsageSnapshot
    {
        public bool projectOnly { get; set; }
        public Dictionary<string, string> metrics { get; set; }
    }

    private void ReportSupabaseUsage(string request, string status, Dictionary<string, string> metrics = null)
    {
        if (!IsDisposed && web.CoreWebView2 != null && web.Source != null && OnSite(web.Source.AbsoluteUri))
            web.CoreWebView2.PostWebMessageAsJson(new JavaScriptSerializer().Serialize(new { type = "inlife:usage", request, status, metrics }));
    }

    private static bool DashboardHost(string address)
    {
        Uri uri;
        if (!Uri.TryCreate(address, UriKind.Absolute, out uri) || uri.Scheme != "https" ||
            !uri.IsDefaultPort || !String.IsNullOrEmpty(uri.UserInfo)) return false;
        return uri.IdnHost == "supabase.com" || uri.IdnHost == "api.supabase.com" || uri.IdnHost == "auth.supabase.io" ||
            uri.IdnHost == "github.com" || uri.IdnHost == "accounts.google.com";
    }

    private async System.Threading.Tasks.Task ReceiveBookmarkPreview(string value)
    {
        if (value.Length > 8192) return;
        var codec = new JavaScriptSerializer { MaxJsonLength = 8192 };
        BookmarkPreview.Request request;
        try { request = codec.Deserialize<BookmarkPreview.Request>(value); }
        catch (ArgumentException) { return; }
        if (request == null || request.id == null || !Regex.IsMatch(request.id, "^[a-f0-9-]{36}$")) return;
        var data = await BookmarkPreview.Get(RemoteHome, request.url);
        if (!IsDisposed && web.CoreWebView2 != null && web.Source != null && OnSite(web.Source.AbsoluteUri))
            web.CoreWebView2.PostWebMessageAsJson(codec.Serialize(new { type = "inlife:bookmark-preview", id = request.id, data }));
    }

    private void ReturnFromBrowser()
    {
        if (IsDisposed || !IsHandleCreated || smoke) return;
        if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
        Show();
        // Windows may deny foreground activation after a browser has taken focus.
        bool topMost = TopMost;
        try { TopMost = true; BringToFront(); Activate(); }
        finally { TopMost = topMost; }
        Activate();
        web.Focus();
    }

    private async System.Threading.Tasks.Task ReceiveChatGPT(string value)
    {
        if (value.Length > 380000) return;
        var codec = new JavaScriptSerializer { MaxJsonLength = 4000000 };
        BuildinRequest request;
        try { request = codec.Deserialize<BuildinRequest>(value); }
        catch (ArgumentException) { return; }
        if (request == null || request.action == null || request.id == null || !Regex.IsMatch(request.id, "^[a-f0-9-]{36}$")) return;
        object response;
        try {
            response = new { type = "inlife:chatgpt", id = request.id, data = await chatGPT.Execute(request.action, request.args) };
            if (request.action == "connect" || request.action == "reconnect") ReturnFromBrowser();
        }
        catch (InvalidOperationException error) { response = new { type = "inlife:chatgpt", id = request.id, error = error.Message }; }
        catch (Exception) { response = new { type = "inlife:chatgpt", id = request.id, error = "Не удалось выполнить запрос ChatGPT. Проверьте подключение и повторите." }; }
        if (!IsDisposed && web.CoreWebView2 != null && web.Source != null && OnSite(web.Source.AbsoluteUri))
            web.CoreWebView2.PostWebMessageAsJson(codec.Serialize(response));
    }

    private async System.Threading.Tasks.Task ReceiveBuildin(string value)
    {
        if (value.Length > 8192) return;
        var codec = new JavaScriptSerializer { MaxJsonLength = 16 * 1024 * 1024 };
        BuildinRequest request;
        try { request = codec.Deserialize<BuildinRequest>(value); }
        catch (ArgumentException) { return; }
        if (request == null || request.action == null || request.id == null || !Regex.IsMatch(request.id, "^[a-f0-9-]{36}$")) return;
        object response;
        try {
            response = new { id = request.id, data = await buildin.Execute(request.action, request.args) };
            if (request.action == "connect") ReturnFromBrowser();
        }
        catch (BuildinConnection.BuildinReadException error) { response = new { id = request.id, error = error.Message, status = error.Status }; }
        catch (Exception error) { response = new { id = request.id, error = error.Message }; }
        if (!IsDisposed && web.CoreWebView2 != null)
            web.CoreWebView2.PostWebMessageAsJson(codec.Serialize(response));
    }

    public sealed class BuildinRequest
    {
        public string id { get; set; }
        public string action { get; set; }
        public Dictionary<string, object> args { get; set; }
    }

    private async System.Threading.Tasks.Task CheckForUpdates()
    {
        if (checking || IsDisposed || web.CoreWebView2 == null || refresh.Visible || !OnSite(web.Source.AbsoluteUri)) return;
        checking = true;
        try
        {
            var loaded = EntryAsset.Match(await web.CoreWebView2.ExecuteScriptAsync(
                "document.querySelector('script[type=module][src]')?.getAttribute('src') || ''"));
            using (var request = new HttpRequestMessage(HttpMethod.Get, Home))
            {
                request.Headers.CacheControl = new System.Net.Http.Headers.CacheControlHeaderValue { NoCache = true };
                using (var response = await updates.SendAsync(request))
                {
                    if (!response.IsSuccessStatusCode) return;
                    var published = EntryAsset.Match(await response.Content.ReadAsStringAsync());
                    if (!IsDisposed && loaded.Success && published.Success && loaded.Value != published.Value)
                    {
                        var usesWebBanner = await web.CoreWebView2.ExecuteScriptAsync(
                            "document.documentElement.dataset.inlifeUpdateUi === 'true'");
                        if (usesWebBanner == "true")
                            await web.CoreWebView2.ExecuteScriptAsync("window.dispatchEvent(new Event('inlife-update'))");
                        else
                        {
                            refresh.Visible = true;
                            refresh.BringToFront();
                        }
                    }
                }
            }
        }
        catch (HttpRequestException) { }
        catch (System.Threading.Tasks.TaskCanceledException) { }
        catch (InvalidOperationException) { }
        finally { checking = false; }
    }

    protected override bool ProcessCmdKey(ref Message message, Keys keys)
    {
        if ((keys == (Keys.Control | Keys.R) || keys == Keys.F5) && web.CoreWebView2 != null)
        {
            web.CoreWebView2.Reload();
            return true;
        }
        return base.ProcessCmdKey(ref message, keys);
    }

    private static bool OnSite(string value)
    {
        Uri uri;
        return Uri.TryCreate(value, UriKind.Absolute, out uri) && uri.Scheme == "https"
            && uri.IdnHost == Home.IdnHost && uri.IsDefaultPort && String.IsNullOrEmpty(uri.UserInfo);
    }

    private static void OpenExternal(string value)
    {
        Uri uri;
        if (!Uri.TryCreate(value, UriKind.Absolute, out uri) || (uri.Scheme != "https" && uri.Scheme != "http"
            && uri.Scheme != "mailto" && uri.Scheme != "tel")) return;
        try { Process.Start(new ProcessStartInfo(uri.AbsoluteUri) { UseShellExecute = true }); }
        catch (System.ComponentModel.Win32Exception) { }
    }
}
