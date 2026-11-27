using System.Diagnostics;
using System.Net.Sockets;
using System.Text.Json;

namespace FdeAiYoloLauncher;

public sealed class ServiceCoordinator
{
    public const string ServiceBindAddress = "0.0.0.0";
    private readonly ProductHealthProbe probe;
    private readonly HttpClient http;
    private readonly Action<string> status;
    private readonly List<Process> children = [];

    public ServiceCoordinator(HttpClient http, Action<string>? status = null)
    {
        this.http = http;
        probe = new ProductHealthProbe(http);
        this.status = status ?? (_ => { });
    }

    public async Task<LaunchResult> EnsureReadyAsync(AppPaths paths, CancellationToken token)
    {
        paths.EnsureStudentDirectories();
        var backendHealthy = await probe.IsBackendHealthyAsync(paths.BackendHealth, paths.BackendInfo, token);
        var frontendHealthy = await probe.IsFrontendHealthyAsync(paths.FrontendHealth, token);
        if (!backendHealthy && await IsPortOpenAsync(8000, token))
            throw new InvalidOperationException("連接埠 8000 已被其他程式占用。請關閉該程式後再試。" );
        if (!frontendHealthy && await IsPortOpenAsync(5173, token))
            throw new InvalidOperationException("連接埠 5173 已被其他程式占用。請關閉該程式後再試。" );

        var backendStarted = false;
        var frontendStarted = false;
        try
        {
            if (!backendHealthy)
            {
                status("正在啟動後端服務...");
                StartBackend(paths);
                backendStarted = true;
                await WaitUntilAsync(() => probe.IsBackendHealthyAsync(paths.BackendHealth, paths.BackendInfo, token), "後端服務啟動逾時。", token);
            }
            if (!frontendHealthy)
            {
                status("正在啟動前端服務...");
                StartFrontend(paths);
                frontendStarted = true;
                await WaitUntilAsync(() => probe.IsFrontendHealthyAsync(paths.FrontendHealth, token), "前端服務啟動逾時。", token);
            }
            File.WriteAllText(paths.PidState, JsonSerializer.Serialize(children.Where(p => !p.HasExited).Select(p => p.Id)));
            return new(backendStarted, frontendStarted, paths.WebUri);
        }
        catch
        {
            foreach (var child in children.Where(process => !process.HasExited))
                try { child.Kill(true); } catch { }
            throw;
        }
    }

    private void StartBackend(AppPaths paths)
    {
        var info = BaseProcess(paths, Path.Combine(paths.Logs, "backend.log"));
        info.WorkingDirectory = paths.BackendRoot;
        info.ArgumentList.Add("-m"); info.ArgumentList.Add("uvicorn");
        info.ArgumentList.Add("app.main:app"); info.ArgumentList.Add("--host"); info.ArgumentList.Add(ServiceBindAddress);
        info.ArgumentList.Add("--port"); info.ArgumentList.Add("8000");
        ConfigureLanServiceEnvironment(info);
        info.Environment["PYTHONPATH"] = paths.BackendRoot;
        info.Environment["YWA_DATA_DIR"] = paths.DataRoot;
        info.Environment["YWA_IMPORT_ROOT"] = paths.Imports;
        info.Environment["MPLCONFIGDIR"] = Path.Combine(paths.Cache, "matplotlib");
        info.Environment["YOLO_CONFIG_DIR"] = Path.Combine(paths.Cache, "ultralytics");
        StartCaptured(info, Path.Combine(paths.Logs, "backend.log"));
    }

    private void StartFrontend(AppPaths paths)
    {
        var info = BaseProcess(paths, Path.Combine(paths.Logs, "frontend.log"));
        info.WorkingDirectory = paths.InstallRoot;
        info.ArgumentList.Add(paths.FrontendServer); info.ArgumentList.Add("--root"); info.ArgumentList.Add(paths.FrontendRoot);
        info.ArgumentList.Add("--host"); info.ArgumentList.Add(ServiceBindAddress); info.ArgumentList.Add("--port"); info.ArgumentList.Add("5173");
        StartCaptured(info, Path.Combine(paths.Logs, "frontend.log"));
    }

    private static ProcessStartInfo BaseProcess(AppPaths paths, string _)
    {
        var info = new ProcessStartInfo(paths.PythonExe)
        {
            UseShellExecute = false, RedirectStandardOutput = true, RedirectStandardError = true, CreateNoWindow = true,
        };
        ConfigurePythonEnvironment(info);
        return info;
    }

    public static void ConfigurePythonEnvironment(ProcessStartInfo info)
    {
        info.Environment["PYTHONDONTWRITEBYTECODE"] = "1";
        info.Environment["PYTHONUTF8"] = "1";
        info.Environment["PYTHONIOENCODING"] = "utf-8";
    }

    public static void ConfigureLanServiceEnvironment(ProcessStartInfo info)
    {
        info.Environment["YWA_CORS_ORIGINS"] = "*";
    }

    private void StartCaptured(ProcessStartInfo info, string logPath)
    {
        var process = new Process { StartInfo = info, EnableRaisingEvents = true };
        process.OutputDataReceived += (_, e) => Append(logPath, e.Data);
        process.ErrorDataReceived += (_, e) => Append(logPath, e.Data);
        if (!process.Start()) throw new InvalidOperationException("無法啟動服務程序。" );
        process.BeginOutputReadLine(); process.BeginErrorReadLine();
        children.Add(process);
    }

    private static void Append(string path, string? line)
    {
        ResilientLog.Append(path, line);
    }

    private static async Task<bool> IsPortOpenAsync(int port, CancellationToken token)
    {
        using var client = new TcpClient();
        try { await client.ConnectAsync("127.0.0.1", port, token); return true; }
        catch { return false; }
    }

    private static async Task WaitUntilAsync(Func<Task<bool>> condition, string error, CancellationToken token)
    {
        var end = DateTime.UtcNow.AddSeconds(120);
        while (DateTime.UtcNow < end)
        {
            token.ThrowIfCancellationRequested();
            if (await condition()) return;
            await Task.Delay(750, token);
        }
        throw new TimeoutException(error);
    }
}
