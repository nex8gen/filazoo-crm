using System;
using System.ComponentModel;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

[assembly: AssemblyTitle("NewAI")]
[assembly: AssemblyProduct("NewAI")]
[assembly: AssemblyCompany("NewAI")]

internal static class NewAIApp
{
    [STAThread]
    private static void Main()
    {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);

        using (var window = new NewAIWindow())
            Application.Run(window);
    }
}

internal sealed class NewAIWindow : Form
{
    private static readonly Uri AppOrigin = new Uri("https://app.newai.xin/");
    private readonly WebView2 webView = new WebView2 { Dock = DockStyle.Fill, Visible = false };
    private readonly Label message = new Label { AutoSize = true, Margin = new Padding(0, 0, 0, 12) };
    private readonly Button retry = new Button { Text = "Try again", AutoSize = true, Visible = false };
    private readonly TableLayoutPanel loading = new TableLayoutPanel { Dock = DockStyle.Fill, ColumnCount = 1, RowCount = 1 };
    private readonly Icon windowIcon;
    private CoreWebView2Environment environment;

    internal NewAIWindow()
    {
        Text = "NewAI";
        windowIcon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        Icon = windowIcon;
        StartPosition = FormStartPosition.CenterScreen;
        ClientSize = new Size(1200, 780);
        MinimumSize = new Size(680, 520);
        BackColor = Color.White;

        var status = new FlowLayoutPanel { Anchor = AnchorStyles.None, AutoSize = true, FlowDirection = FlowDirection.TopDown, WrapContents = false };
        status.Controls.Add(message);
        status.Controls.Add(retry);
        loading.Controls.Add(status, 0, 0);
        Controls.Add(webView);
        Controls.Add(loading);

        retry.Click += async delegate { await OpenHomeAsync(); };
    }

    protected override async void OnShown(EventArgs e)
    {
        base.OnShown(e);
        if (environment == null)
            await OpenHomeAsync();
    }

    private async Task OpenHomeAsync()
    {
        ShowStatus("Opening NewAI…", false);
        try
        {
            if (environment == null)
            {
                string profile = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "NewAI", "WebView2");
                environment = await CoreWebView2Environment.CreateAsync(null, profile);
            }
            await InitializeViewAsync(environment);
            if (!IsDisposed)
                webView.CoreWebView2.Navigate(AppOrigin.AbsoluteUri);
        }
        catch (WebView2RuntimeNotFoundException)
        {
            ShowStatus("Install the Microsoft WebView2 Runtime, then try again.", true);
        }
        catch (Exception)
        {
            ShowStatus("NewAI could not open its desktop view.", true);
        }
    }

    private async Task InitializeViewAsync(CoreWebView2Environment sharedEnvironment)
    {
        environment = sharedEnvironment;
        if (webView.CoreWebView2 != null || IsDisposed)
            return;

        await webView.EnsureCoreWebView2Async(sharedEnvironment);
        if (IsDisposed)
            return;

        var core = webView.CoreWebView2;
        core.Settings.AreDevToolsEnabled = false;
        core.Settings.AreHostObjectsAllowed = false;
        core.Settings.IsWebMessageEnabled = false;
        core.Settings.IsPasswordAutosaveEnabled = false;
        core.Settings.IsGeneralAutofillEnabled = false;
        core.NavigationStarting += OnNavigationStarting;
        core.NavigationCompleted += OnNavigationCompleted;
        core.NewWindowRequested += OnNewWindowRequested;
        core.WindowCloseRequested += delegate { Close(); };
    }

    private void OnNavigationStarting(object sender, CoreWebView2NavigationStartingEventArgs e)
    {
        if (IsAppPage(e.Uri))
            return;

        e.Cancel = true;
        HandleExternalNavigation(e.Uri, e.IsUserInitiated && !e.IsRedirected);
    }

    private void OnNavigationCompleted(object sender, CoreWebView2NavigationCompletedEventArgs e)
    {
        if (e.IsSuccess)
        {
            loading.Visible = false;
            webView.Visible = true;
        }
        else if (e.WebErrorStatus != CoreWebView2WebErrorStatus.OperationCanceled)
        {
            ShowStatus("NewAI could not load. Check your internet connection and try again.", true);
        }
    }

    private async void OnNewWindowRequested(object sender, CoreWebView2NewWindowRequestedEventArgs e)
    {
        e.Handled = true;
        if (!IsAppPage(e.Uri))
        {
            HandleExternalNavigation(e.Uri, e.IsUserInitiated);
            return;
        }

        var deferral = e.GetDeferral();
        var popup = new NewAIWindow();
        try
        {
            popup.environment = environment;
            popup.ShowStatus("Opening NewAI…", false);
            popup.Show(this);
            await popup.InitializeViewAsync(environment);
            if (!popup.IsDisposed)
                e.NewWindow = popup.webView.CoreWebView2;
        }
        catch (Exception)
        {
            popup.Dispose();
            ShowNotice("NewAI could not open the requested window.");
        }
        finally
        {
            deferral.Complete();
        }
    }

    private static bool IsAppPage(string location)
    {
        if (string.IsNullOrEmpty(location))
            return false;
        if (location == "about:blank" || location.StartsWith("blob:" + AppOrigin.AbsoluteUri, StringComparison.OrdinalIgnoreCase))
            return true;

        Uri uri;
        return Uri.TryCreate(location, UriKind.Absolute, out uri)
            && uri.Scheme == AppOrigin.Scheme && uri.IdnHost == AppOrigin.IdnHost && uri.Port == AppOrigin.Port
            && string.IsNullOrEmpty(uri.UserInfo);
    }

    private void HandleExternalNavigation(string location, bool userInitiated)
    {
        Uri uri;
        if (!Uri.TryCreate(location, UriKind.Absolute, out uri))
            return;

        // Browser-based OAuth cannot share its sign-in session with the desktop profile.
        if (uri.Scheme == "https" && (uri.Host == "accounts.google.com" || uri.AbsolutePath == "/auth/v1/authorize"))
        {
            ShowNotice("Use your NewAI email and password to sign in to the desktop app.");
            return;
        }

        if (!userInitiated || !string.IsNullOrEmpty(uri.UserInfo) ||
            (uri.Scheme != "https" && uri.Scheme != "http" && uri.Scheme != "mailto" && uri.Scheme != "tel"))
            return;

        BeginInvoke(new Action(delegate
        {
            try
            {
                using (Process.Start(new ProcessStartInfo(uri.AbsoluteUri) { UseShellExecute = true })) { }
            }
            catch (Win32Exception)
            {
                ShowNotice("Windows could not open this link.");
            }
        }));
    }

    private void ShowStatus(string text, bool canRetry)
    {
        if (IsDisposed)
            return;

        message.Text = text;
        retry.Visible = canRetry;
        webView.Visible = false;
        loading.Visible = true;
    }

    private void ShowNotice(string text)
    {
        if (!IsDisposed)
            BeginInvoke(new Action(delegate { MessageBox.Show(this, text, "NewAI", MessageBoxButtons.OK, MessageBoxIcon.Information); }));
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing && windowIcon != null)
            windowIcon.Dispose();
        base.Dispose(disposing);
    }
}
