using System;
using System.IO;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

internal sealed class WidgetBridgeFixture : Form
{
    private readonly WebView2 web = new WebView2();
    private readonly Timer timer = new Timer();
    private readonly string bundle;
    private readonly string profile;
    private bool ready;
    private bool probed;
    private bool failed;
    private int ticks;
    private int completed;
    internal int Result = 1;

    private static bool TrustedSource(string source)
    {
        Uri uri;
        return Uri.TryCreate(source, UriKind.Absolute, out uri) && uri.Scheme == "https"
            && uri.IdnHost == "inlife-widget-test.example" && uri.IsDefaultPort && String.IsNullOrEmpty(uri.UserInfo)
            && (uri.AbsolutePath == "/" || uri.AbsolutePath == "/index.html");
    }

    private WidgetBridgeFixture(string bundle, string profile)
    {
        this.bundle = bundle;
        this.profile = profile;
        ShowInTaskbar = false;
        Opacity = 0;
        Width = 480;
        Height = 400;
        web.Dock = DockStyle.Fill;
        Controls.Add(web);
        timer.Interval = 200;
        timer.Tick += delegate
        {
            ticks++;
            if (ready && probed && ++completed >= 5)
            {
                Result = failed ? 1 : 0;
                Close();
            }
            else if (ticks > 120 || failed) Close();
        };
        Shown += Start;
        FormClosed += delegate { timer.Dispose(); web.Dispose(); };
    }

    private async void Start(object sender, EventArgs e)
    {
        timer.Start();
        try
        {
            var environment = await CoreWebView2Environment.CreateAsync(null, profile, null);
            await web.EnsureCoreWebView2Async(environment);
            web.CoreWebView2.Settings.IsWebMessageEnabled = true;
            web.CoreWebView2.Settings.AreHostObjectsAllowed = false;
            web.CoreWebView2.SetVirtualHostNameToFolderMapping("inlife-widget-test.example", bundle,
                CoreWebView2HostResourceAccessKind.Deny);
            await web.CoreWebView2.AddScriptToExecuteOnDocumentCreatedAsync(
                "if (window.top === window) { window.inlifePortableUpdates = true; }");
            web.CoreWebView2.WebMessageReceived += Receive;
            web.CoreWebView2.Navigate("https://inlife-widget-test.example/index.html");
        }
        catch (Exception error) { Console.Error.WriteLine(error); failed = true; }
    }

    private void Receive(object sender, CoreWebView2WebMessageReceivedEventArgs message)
    {
        string value;
        try { value = message.TryGetWebMessageAsString(); }
        catch { failed = true; return; }
        bool trusted = TrustedSource(message.Source);
        Console.WriteLine("Sender: " + message.Source + ", accepted: " + trusted + ", value: " + value);
        if (value == "widget-untrusted")
        {
            if (trusted) failed = true;
            return;
        }
        if (!trusted) { failed = true; return; }
        if (value == "trusted-ready") ready = true;
        else if (value.StartsWith("probe:true:true:true:", StringComparison.Ordinal))
        {
            // The final fields report the child's API visibility/attempt, not host acceptance.
            probed = true;
        }
        else failed = true;
    }

    [STAThread]
    private static int Main(string[] args)
    {
        if (args.Length != 2) return 2;
        Application.EnableVisualStyles();
        using (var form = new WidgetBridgeFixture(Path.GetFullPath(args[0]), Path.GetFullPath(args[1])))
        {
            Application.Run(form);
            if (form.Result == 0) Console.WriteLine("PASS trusted main-frame bridge and isolated widget sender");
            return form.Result;
        }
    }
}
