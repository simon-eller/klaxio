using System;
using System.ComponentModel;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace Klaxio
{
    /// <summary>
    /// The program window: a frame around the frontend, which is rendered by the
    /// WebView2 runtime that Windows ships with. Everything the page would leave
    /// to a browser (links, dialogs, full screen) is handled here.
    /// </summary>
    class MainWindow : Form
    {
        // The table and its shadow from app.css
        static readonly Color Table     = Color.FromArgb(0x0F, 0x4A, 0x43);
        static readonly Color TableDeep = Color.FromArgb(0x08, 0x30, 0x2B);
        static readonly Color Ivory     = Color.FromArgb(0xFF, 0xF6, 0xE2);

        const string RuntimeDownload = "https://developer.microsoft.com/microsoft-edge/webview2/consumer/";

        readonly GameHub _game;
        readonly string  _url;

        WebView2        _web;
        bool            _fullScreen;
        FormWindowState _stateBeforeFullScreen;

        public MainWindow(GameHub game, string url)
        {
            _game = game;
            _url  = url;

            Text          = "Klaxio";
            Icon          = LoadIcon();
            BackColor     = Table;
            ForeColor     = Ivory;
            AutoScaleMode = AutoScaleMode.Dpi;
            ClientSize    = new Size(1280, 800);
            MinimumSize   = new Size(480, 480);
            StartPosition = FormStartPosition.CenterScreen;
            WindowState   = FormWindowState.Maximized;
        }

        static Icon LoadIcon()
        {
            using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("Klaxio.klaxio.ico");
            return new Icon(stream);
        }

        protected override async void OnLoad(EventArgs e)
        {
            base.OnLoad(e);
            await ShowPageAsync();
        }

        /// <summary>The host's shortcuts have to work without clicking into the page first.</summary>
        protected override void OnActivated(EventArgs e)
        {
            base.OnActivated(e);
            BeginInvoke(FocusPage);
        }

        void FocusPage()
        {
            if (_web?.CoreWebView2 != null && ActiveForm == this) _web.Focus();
        }

        protected override void OnFormClosing(FormClosingEventArgs e)
        {
            base.OnFormClosing(e);
            if (e.CloseReason == CloseReason.WindowsShutDown) return;
            if (_game.IsGameRunning && !Ask(L.Get("ConfirmQuit"))) e.Cancel = true;
        }

        /* The page */
        async Task ShowPageAsync()
        {
            try
            {
                var environment = await CoreWebView2Environment.CreateAsync(
                    null, Path.Combine(Program.DataFolder, "WebView2"));

                _web = new WebView2 { Dock = DockStyle.Fill, DefaultBackgroundColor = Table };
                _web.KeyDown += OnWindowKey;
                Controls.Add(_web);
                await _web.EnsureCoreWebView2Async(environment);
            }
            catch (Exception e)
            {
                Console.WriteLine(e);
                ShowBrowserFallback();
                return;
            }

            var core = _web.CoreWebView2;
            core.Settings.AreBrowserAcceleratorKeysEnabled = false;
            core.Settings.AreDefaultScriptDialogsEnabled   = false;
            core.Settings.AreDevToolsEnabled               = false;
            core.Settings.IsGeneralAutofillEnabled         = false;
            core.Settings.IsStatusBarEnabled               = false;
            core.Settings.IsSwipeNavigationEnabled         = false;

            core.NavigationStarting   += OnNavigationStarting;
            core.NewWindowRequested   += OnNewWindowRequested;
            core.ScriptDialogOpening  += OnScriptDialogOpening;
            core.ContextMenuRequested += OnContextMenuRequested;
            core.ProcessFailed        += OnProcessFailed;

            core.Navigate(_url);
            FocusPage();
        }

        /// <summary>Without the WebView2 runtime Klaxio still works the way it used to: in the browser.</summary>
        void ShowBrowserFallback()
        {
            Controls.Clear();
            _web?.Dispose();
            _web = null;

            var link = new LinkLabel
            {
                Dock      = DockStyle.Fill,
                Font      = new Font("Segoe UI", 14f),
                LinkColor = Color.FromArgb(0xFF, 0xC2, 0x4A),
                Padding   = new Padding(40),
                TextAlign = ContentAlignment.MiddleCenter,
                Text      = L.Get("NoWebView", _url, RuntimeDownload),
            };
            link.Links.Clear();
            foreach (var target in new[] { _url, RuntimeDownload })
                link.Links.Add(link.Text.IndexOf(target, StringComparison.Ordinal), target.Length, target);
            link.LinkClicked += (s, e) => OpenInBrowser((string)e.Link.LinkData);
            Controls.Add(link);

            OpenInBrowser(_url);
        }

        /// <summary>The window only ever shows Klaxio itself, every other address belongs in the browser.</summary>
        void OnNavigationStarting(object sender, CoreWebView2NavigationStartingEventArgs e)
        {
            if (e.Uri.StartsWith(_url, StringComparison.OrdinalIgnoreCase)) return;
            e.Cancel = true;
            OpenInBrowser(e.Uri);
        }

        void OnNewWindowRequested(object sender, CoreWebView2NewWindowRequestedEventArgs e)
        {
            e.Handled = true;
            OpenInBrowser(e.Uri);
        }

        static void OpenInBrowser(string url)
        {
            // Handing anything else to the shell could start a program.
            if (!Uri.TryCreate(url, UriKind.Absolute, out var uri)
                || (uri.Scheme != Uri.UriSchemeHttp && uri.Scheme != Uri.UriSchemeHttps)) return;
            try { Process.Start(new ProcessStartInfo(uri.AbsoluteUri) { UseShellExecute = true }); }
            catch (Win32Exception e) { Console.WriteLine(e.Message); }   // no default browser
        }

        /// <summary>The page only asks questions with confirm(). They become dialogs of this window.</summary>
        void OnScriptDialogOpening(object sender, CoreWebView2ScriptDialogOpeningEventArgs e)
        {
            // A dialog must not run its message loop inside a WebView2 event.
            var deferral = e.GetDeferral();
            BeginInvoke(() =>
            {
                using (deferral)
                    if (Ask(e.Message)) e.Accept();
            });
        }

        bool Ask(string question)
        {
            var yes = new TaskDialogButton(L.Get("Yes"));
            var no  = new TaskDialogButton(L.Get("No"));
            var page = new TaskDialogPage
            {
                Caption       = "Klaxio",
                Heading       = question,
                AllowCancel   = true,
                Buttons       = { yes, no },
                DefaultButton = yes,
            };
            return TaskDialog.ShowDialog(this, page) == yes;
        }

        /// <summary>Copy and paste stay available, "Back" and "Save as" make no sense here.</summary>
        void OnContextMenuRequested(object sender, CoreWebView2ContextMenuRequestedEventArgs e)
        {
            e.Handled = !e.ContextMenuTarget.IsEditable && !e.ContextMenuTarget.HasSelection;
        }

        /// <summary>The game itself lives in this process, so a crashed page can simply be opened again.</summary>
        void OnProcessFailed(object sender, CoreWebView2ProcessFailedEventArgs e)
        {
            Console.WriteLine(L.Get("PageCrashed", e.ProcessFailedKind));

            if (e.ProcessFailedKind == CoreWebView2ProcessFailedKind.RenderProcessExited)
                _web.Reload();
            else if (e.ProcessFailedKind == CoreWebView2ProcessFailedKind.BrowserProcessExited)
                BeginInvoke(async () =>
                {
                    Controls.Remove(_web);
                    _web.Dispose();
                    await ShowPageAsync();
                });
        }

        /* Keys that belong to the window rather than to the page */
        void OnWindowKey(object sender, KeyEventArgs e)
        {
            if (e.KeyCode == Keys.F11)                        SetFullScreen(!_fullScreen);
            else if (e.KeyCode == Keys.Escape && _fullScreen) SetFullScreen(false);
            else if (e.KeyCode == Keys.F5)                    _web.Reload();
            else return;
            e.Handled = true;
        }

        void SetFullScreen(bool on)
        {
            if (on) _stateBeforeFullScreen = WindowState;
            _fullScreen = on;

            // A window that is already maximized would keep clear of the taskbar.
            SuspendLayout();
            WindowState     = FormWindowState.Normal;
            FormBorderStyle = on ? FormBorderStyle.None : FormBorderStyle.Sizable;
            WindowState     = on ? FormWindowState.Maximized : _stateBeforeFullScreen;
            ResumeLayout();
        }

        /* Title bar in the colours of the table; Windows 10 only knows the dark one */
        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            SetAttribute(UseDarkMode, 1);
            SetAttribute(CaptionColor, ColorTranslator.ToWin32(TableDeep));
            SetAttribute(TextColor, ColorTranslator.ToWin32(Ivory));
        }

        void SetAttribute(int attribute, int value) =>
            DwmSetWindowAttribute(Handle, attribute, ref value, sizeof(int));

        const int UseDarkMode  = 20;
        const int CaptionColor = 35;
        const int TextColor    = 36;

        [DllImport("dwmapi.dll")]
        static extern int DwmSetWindowAttribute(IntPtr window, int attribute, ref int value, int size);
    }
}
