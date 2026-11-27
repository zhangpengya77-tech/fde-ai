using System.Diagnostics;

namespace FdeAiYoloLauncher;

internal static class Program
{
    private const string MutexName = @"Local\FDE-AI-YOLO-Student-Launcher-v1";

    [STAThread]
    private static void Main()
    {
        ApplicationConfiguration.Initialize();
        using var mutex = new Mutex(true, MutexName, out var firstInstance);
        if (!firstInstance)
        {
            Process.Start(new ProcessStartInfo("http://127.0.0.1:5173/") { UseShellExecute = true });
            return;
        }
        Application.Run(new LauncherForm());
    }
}

internal sealed class LauncherForm : Form
{
    private readonly Label heading = new() { Text = "FDE-AI YOLO 視覺訓練平台", AutoSize = true, Font = new Font("Microsoft JhengHei UI", 18, FontStyle.Bold), ForeColor = Color.White };
    private readonly Label status = new() { Text = "正在進行環境檢查...", AutoSize = false, Font = new Font("Microsoft JhengHei UI", 11), ForeColor = Color.White, Height = 70 };
    private readonly ProgressBar progress = new() { Style = ProgressBarStyle.Marquee, MarqueeAnimationSpeed = 25, Height = 12 };
    private readonly Button logs = new() { Text = "開啟記錄資料夾", Visible = false, AutoSize = true };

    public LauncherForm()
    {
        Text = "FDE-AI YOLO 視覺訓練平台－學員版";
        ClientSize = new Size(620, 270); BackColor = Color.FromArgb(8, 28, 56); MaximizeBox = false; FormBorderStyle = FormBorderStyle.FixedDialog; StartPosition = FormStartPosition.CenterScreen;
        heading.Location = new Point(34, 32);
        status.Location = new Point(38, 92); status.Width = 540;
        progress.Location = new Point(38, 178); progress.Width = 540;
        logs.Location = new Point(38, 210); logs.Click += (_, _) => OpenLogs();
        Controls.AddRange([heading, status, progress, logs]);
        Shown += async (_, _) => await StartAsync();
    }

    private AppPaths Paths => AppPaths.FromEnvironment(
        AppContext.BaseDirectory,
        Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments),
        Environment.GetFolderPath(Environment.SpecialFolder.UserProfile));

    private async Task StartAsync()
    {
        try
        {
            var paths = Paths;
            paths.EnsureStudentDirectories();
            Log(paths, "Launcher started.");
            await Bootstrapper.EnsureRuntimeAsync(paths, SetStatus, CancellationToken.None);
            var report = await EnvironmentCheck.RunAsync(paths, CancellationToken.None);
            foreach (var item in report.Checks) Log(paths, $"{item.Id}: {item.Status} - {item.DetailZh}");
            if (!report.CanLaunch) throw new InvalidOperationException("環境檢查失敗，請查看記錄後重新安裝。" );
            var coordinator = new ServiceCoordinator(new HttpClient { Timeout = TimeSpan.FromSeconds(3) }, SetStatus);
            var result = await coordinator.EnsureReadyAsync(paths, CancellationToken.None);
            SetStatus("環境檢查完成，可以開始使用。正在開啟瀏覽器...");
            Process.Start(new ProcessStartInfo(result.WebUri.ToString()) { UseShellExecute = true });
            await Task.Delay(1500);
            // Keep the hidden launcher alive as the service supervisor and log pipe owner.
            ShowInTaskbar = false;
            Hide();
        }
        catch (Exception ex)
        {
            Log(Paths, ex.ToString());
            progress.Style = ProgressBarStyle.Blocks;
            status.Text = $"啟動失敗：{ex.Message}\r\n請按下方按鈕開啟記錄資料夾，交給教師排查。";
            logs.Visible = true;
        }
    }

    private void SetStatus(string value) => BeginInvoke(() => status.Text = value);
    private void OpenLogs() => Process.Start(new ProcessStartInfo("explorer.exe", Paths.Logs) { UseShellExecute = true });
    private static void Log(AppPaths paths, string message)
    {
        Directory.CreateDirectory(paths.Logs);
        File.AppendAllText(paths.LauncherLog, $"{DateTime.Now:O} {message}{Environment.NewLine}");
    }
}
