using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Net;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading.Tasks;
using System.Windows.Forms;

namespace Klaxio
{
    static class Program
    {
        const string Url = "http://localhost:8765/";

        /// <summary>Log file and browser profile, kept apart from the exe so it can live anywhere.</summary>
        public static readonly string DataFolder = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Klaxio");

        [STAThread]
        static void Main()
        {
            ApplicationConfiguration.Initialize();
            OpenLog();
            AppDomain.CurrentDomain.UnhandledException += (s, e) => Console.WriteLine(e.ExceptionObject);

            Console.WriteLine(L.Get("AppTitle"));
            Console.WriteLine();

            var game   = new GameHub();
            var server = new WebSocketServer(game);
            game.WebSocketServer = server;

            try
            {
                server.Start(Url);
            }
            catch (HttpListenerException e)
            {
                Console.WriteLine(e.Message);
                if (!ShowRunningInstance())
                    MessageBox.Show(L.Get("PortInUse", Url), "Klaxio", MessageBoxButtons.OK, MessageBoxIcon.Error);
                return;
            }

            // Bluetooth may take its time, the window should not.
            Task.Run(game.InitButtons);

            Application.Run(new MainWindow(game, Url));

            // The button library keeps threads of its own running.
            Environment.Exit(0);
        }

        /// <summary>
        /// A program with a window has no console. Started from a terminal the
        /// messages go there, otherwise into a log file that starts over each time.
        /// </summary>
        static void OpenLog()
        {
            if (AttachConsole(ParentProcess))
            {
                Console.OutputEncoding = Encoding.UTF8;
                return;
            }

            try
            {
                Directory.CreateDirectory(DataFolder);
                Console.SetOut(new StreamWriter(Path.Combine(DataFolder, "klaxio.log")) { AutoFlush = true });
            }
            catch (Exception e) when (e is IOException || e is UnauthorizedAccessException)
            {
                // Klaxio works without a log, for example while another instance holds it.
            }
        }

        /// <summary>Starting Klaxio twice brings the window that is already there to the front.</summary>
        static bool ShowRunningInstance()
        {
            using var self = Process.GetCurrentProcess();
            var other = Process.GetProcessesByName(self.ProcessName).FirstOrDefault(p => p.Id != self.Id);
            if (other == null) return false;

            var window = other.MainWindowHandle;   // zero while that instance is still starting
            if (window != IntPtr.Zero)
            {
                if (IsIconic(window)) ShowWindow(window, Restore);
                SetForegroundWindow(window);
            }
            return true;
        }

        const int ParentProcess = -1;
        const int Restore       = 9;

        [DllImport("kernel32.dll")] static extern bool AttachConsole(int processId);
        [DllImport("user32.dll")]   static extern bool IsIconic(IntPtr window);
        [DllImport("user32.dll")]   static extern bool ShowWindow(IntPtr window, int command);
        [DllImport("user32.dll")]   static extern bool SetForegroundWindow(IntPtr window);
    }
}
