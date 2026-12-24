using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Text;
using System.Windows.Forms;

namespace WibecoderBridgeTray
{
    static class Program
    {
        private static NotifyIcon trayIcon;
        private static Process bridgeProc;
        private static Form logForm;
        private static TextBox logBox;
        private static StringBuilder logBuffer = new StringBuilder();
        private static string baseDir;

        [STAThread]
        static void Main()
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);

            baseDir = AppDomain.CurrentDomain.BaseDirectory;

            // Log window (hidden by default, minimizes/closes to tray)
            logForm = new Form
            {
                Text = "Wibecoder PC Bridge — Logs",
                Size = new Size(720, 420),
                StartPosition = FormStartPosition.CenterScreen,
                BackColor = Color.FromArgb(19, 19, 20),
                ForeColor = Color.FromArgb(227, 227, 227)
            };
            logBox = new TextBox
            {
                Multiline = true,
                ReadOnly = true,
                Dock = DockStyle.Fill,
                ScrollBars = ScrollBars.Vertical,
                BackColor = Color.FromArgb(30, 31, 32),
                ForeColor = Color.FromArgb(227, 227, 227),
                Font = new Font("Consolas", 9.5f),
                BorderStyle = BorderStyle.None
            };
            logForm.Controls.Add(logBox);
            logForm.FormClosing += (s, e) =>
            {
                if (e.CloseReason == CloseReason.UserClosing)
                {
                    e.Cancel = true;
                    logForm.Hide();
                }
            };

            // Context menu
            var menu = new ContextMenuStrip();
            menu.Items.Add("Wibecoder PC Bridge (127.0.0.1:47821)").Enabled = false;
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add("Copy Auth Token", null, (s, e) => CopyToken());
            menu.Items.Add("Show Logs", null, (s, e) => ShowLogs());
            menu.Items.Add("Restart Bridge", null, (s, e) => { StopBridge(); StartBridge(); });
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add("Exit", null, (s, e) => ExitApp());

            trayIcon = new NotifyIcon
            {
                Icon = SystemIcons.Application,
                Text = "Wibecoder PC Bridge (127.0.0.1:47821)",
                ContextMenuStrip = menu,
                Visible = true
            };
            trayIcon.DoubleClick += (s, e) => ShowLogs();

            StartBridge();
            Application.Run();
        }

        private static void AppendLog(string line)
        {
            if (string.IsNullOrEmpty(line)) return;
            lock (logBuffer)
            {
                logBuffer.AppendLine(line);
                if (logBuffer.Length > 32000) logBuffer.Remove(0, 8000);
            }
            if (logForm != null && logForm.Visible && !logForm.IsDisposed)
            {
                try
                {
                    logForm.BeginInvoke((Action)(() =>
                    {
                        logBox.Text = logBuffer.ToString();
                        logBox.SelectionStart = logBox.Text.Length;
                        logBox.ScrollToCaret();
                    }));
                }
                catch { }
            }
        }

        private static void StartBridge()
        {
            string serverPath = Path.Combine(baseDir, "bridge-server.js");
            if (!File.Exists(serverPath))
            {
                MessageBox.Show("bridge-server.js not found in:\n" + baseDir, "Wibecoder PC Bridge", MessageBoxButtons.OK, MessageBoxIcon.Error);
                return;
            }

            try
            {
                var psi = new ProcessStartInfo
                {
                    FileName = "node.exe",
                    Arguments = "\"" + serverPath + "\"",
                    WorkingDirectory = baseDir,
                    UseShellExecute = false,
                    CreateNoWindow = true,
                    RedirectStandardOutput = true,
                    RedirectStandardError = true
                };
                bridgeProc = new Process { StartInfo = psi, EnableRaisingEvents = true };
                bridgeProc.OutputDataReceived += (s, e) => AppendLog(e.Data);
                bridgeProc.ErrorDataReceived += (s, e) => AppendLog("[ERR] " + e.Data);
                bridgeProc.Start();
                bridgeProc.BeginOutputReadLine();
                bridgeProc.BeginErrorReadLine();
                AppendLog("[Tray] Started bridge-server.js (PID " + bridgeProc.Id + ")");
            }
            catch (Exception ex)
            {
                AppendLog("[Tray] Failed to start node.exe: " + ex.Message);
                MessageBox.Show("Failed to start Node.js:\n" + ex.Message, "Wibecoder PC Bridge", MessageBoxButtons.OK, MessageBoxIcon.Error);
            }
        }

        private static void StopBridge()
        {
            try
            {
                if (bridgeProc != null && !bridgeProc.HasExited)
                {
                    bridgeProc.Kill();
                    bridgeProc.WaitForExit(2000);
                }
            }
            catch { }
            bridgeProc = null;
        }

        private static void CopyToken()
        {
            string tokenFile = Path.Combine(baseDir, ".bridge-token");
            if (File.Exists(tokenFile))
            {
                string tok = File.ReadAllText(tokenFile).Trim();
                Clipboard.SetText(tok);
                trayIcon.ShowBalloonTip(2000, "Wibecoder PC Bridge", "Auth Token copied to clipboard.", ToolTipIcon.Info);
            }
            else
            {
                trayIcon.ShowBalloonTip(2000, "Wibecoder PC Bridge", ".bridge-token not found yet.", ToolTipIcon.Warning);
            }
        }

        private static void ShowLogs()
        {
            lock (logBuffer) { logBox.Text = logBuffer.ToString(); }
            logBox.SelectionStart = logBox.Text.Length;
            logBox.ScrollToCaret();
            logForm.Show();
            logForm.BringToFront();
        }

        private static void ExitApp()
        {
            StopBridge();
            trayIcon.Visible = false;
            trayIcon.Dispose();
            Application.Exit();
        }
    }
}
