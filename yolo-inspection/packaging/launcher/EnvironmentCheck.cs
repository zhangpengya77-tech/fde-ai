using System.Diagnostics;
using System.Text.Json;

namespace FdeAiYoloLauncher;

public static class EnvironmentCheck
{
    public static async Task<CheckReport> RunAsync(AppPaths paths, CancellationToken token)
    {
        var checks = new List<CheckItem>();
        checks.Add(FileCheck("python", "內建 Python", paths.PythonExe));
        checks.Add(FileCheck("backend", "後端程式", Path.Combine(paths.BackendRoot, "app", "main.py")));
        checks.Add(FileCheck("frontend", "前端程式", Path.Combine(paths.FrontendRoot, "index.html")));
        checks.Add(FileCheck("frontend-server", "前端服務", paths.FrontendServer));
        try
        {
            paths.EnsureStudentDirectories();
            checks.Add(new("data", "學生資料目錄", CheckStatus.Ok, paths.DataRoot));
        }
        catch (Exception ex)
        {
            checks.Add(new("data", "學生資料目錄", CheckStatus.Failed, ex.Message, "請確認文件資料夾可寫入。"));
        }

        if (checks.Any(item => item.Status == CheckStatus.Failed)) return new(checks);
        var probe = new ProcessStartInfo(paths.PythonExe,
            "-c \"import json,torch,ultralytics;print(json.dumps({'torch':torch.__version__,'yolo':ultralytics.__version__,'cuda':torch.cuda.is_available(),'gpu':torch.cuda.get_device_name(0) if torch.cuda.is_available() else 'CPU'}))\"")
        {
            UseShellExecute = false,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            CreateNoWindow = true,
        };
        probe.Environment["PYTHONDONTWRITEBYTECODE"] = "1";
        using var process = Process.Start(probe)!;
        var stdout = await process.StandardOutput.ReadToEndAsync(token);
        var stderr = await process.StandardError.ReadToEndAsync(token);
        await process.WaitForExitAsync(token);
        if (process.ExitCode != 0)
        {
            checks.Add(new("ai", "YOLO / PyTorch", CheckStatus.Failed, stderr.Trim(), "請重新安裝本平台。"));
        }
        else
        {
            using var result = JsonDocument.Parse(stdout);
            var cuda = result.RootElement.GetProperty("cuda").GetBoolean();
            var gpu = result.RootElement.GetProperty("gpu").GetString();
            checks.Add(new("ai", "YOLO / PyTorch", CheckStatus.Ok,
                $"PyTorch {result.RootElement.GetProperty("torch").GetString()} / YOLO {result.RootElement.GetProperty("yolo").GetString()}"));
            checks.Add(new("gpu", "GPU / CPU", cuda ? CheckStatus.Ok : CheckStatus.Warning,
                cuda ? $"CUDA 可用：{gpu}" : "未偵測到可用 CUDA，訓練將自動使用 CPU。",
                "GPU 顯示記憶體不足時，請降低 Batch 或 imgsz。"));
        }
        return new(checks);
    }

    private static CheckItem FileCheck(string id, string name, string path) => File.Exists(path)
        ? new(id, name, CheckStatus.Ok, path)
        : new(id, name, CheckStatus.Failed, $"找不到：{path}", "請重新安裝本平台。" );
}
