using System.Diagnostics;
using System.Security.Cryptography;

namespace FdeAiYoloLauncher;

public static class Bootstrapper
{
    public static bool HasCurrentMarker(AppPaths paths)
    {
        if (!File.Exists(paths.PythonExe) || !File.Exists(paths.ReadyMarker) || !File.Exists(paths.RequirementsOnline)) return false;
        return string.Equals(File.ReadAllText(paths.ReadyMarker).Trim(), RequirementsHash(paths), StringComparison.OrdinalIgnoreCase);
    }

    public static void WriteReadyMarker(AppPaths paths)
    {
        Directory.CreateDirectory(paths.RuntimeRoot);
        File.WriteAllText(paths.ReadyMarker, RequirementsHash(paths));
    }

    public static IReadOnlyList<string> DependencyArguments(AppPaths paths) =>
        ["pip", "install", "--python", paths.PythonExe, "--requirement", paths.RequirementsOnline,
         "--torch-backend", "auto", "--link-mode", "copy", "--no-config"];

    public static async Task EnsureRuntimeAsync(AppPaths paths, Action<string> status, CancellationToken token)
    {
        if (!File.Exists(paths.UvExe)) throw new FileNotFoundException("找不到环境部署程序，请重新安装 Lite 版。", paths.UvExe);
        if (!File.Exists(paths.RequirementsOnline)) throw new FileNotFoundException("找不到在线依赖清单，请重新安装 Lite 版。", paths.RequirementsOnline);
        Directory.CreateDirectory(paths.RuntimeRoot);
        Directory.CreateDirectory(Path.GetDirectoryName(paths.BootstrapLog)!);
        NormalizePythonHome(paths);

        if (HasCurrentMarker(paths) && await ProbeAsync(paths, token))
        {
            status("本机 AI 环境已就绪，正在启动平台...");
            return;
        }

        status("首次使用：正在部署 Python 3.12...");
        await RunUvAsync(paths, ["python", "install", "3.12", "--python-preference", "only-managed"], 2, token);
        if (!File.Exists(paths.PythonExe))
        {
            status("正在建立独立 Python 环境...");
            await RunUvAsync(paths, ["venv", Path.Combine(paths.RuntimeRoot, ".venv"), "--python", "3.12", "--python-preference", "only-managed", "--link-mode", "copy"], 2, token);
            NormalizePythonHome(paths);
        }

        status("正在下载 AI 训练组件；网络中断后可重新运行继续...");
        await RunUvAsync(paths, DependencyArguments(paths), 3, token);
        if (!await ProbeAsync(paths, token))
            throw new InvalidOperationException("AI 环境安装完成但验证失败，请查看 bootstrap.log。" );
        WriteReadyMarker(paths);
        status("AI 环境部署完成，正在启动平台...");
    }

    public static bool NormalizePythonHome(AppPaths paths)
    {
        var configPath = Path.Combine(paths.RuntimeRoot, ".venv", "pyvenv.cfg");
        var pythonRoot = Path.Combine(paths.RuntimeRoot, "python");
        if (!File.Exists(configPath) || !Directory.Exists(pythonRoot)) return false;

        var lines = File.ReadAllLines(configPath);
        var homeIndex = Array.FindIndex(lines, line => line.StartsWith("home = ", StringComparison.OrdinalIgnoreCase));
        if (homeIndex < 0) return false;
        var currentHome = lines[homeIndex]["home = ".Length..].Trim();
        var currentName = Path.GetFileName(currentHome.TrimEnd(Path.DirectorySeparatorChar));
        if (!string.Equals(currentName, "cpython-3.12-windows-x86_64-none", StringComparison.OrdinalIgnoreCase)) return false;

        var installed = Directory.EnumerateDirectories(pythonRoot, "cpython-3.12.*-windows-x86_64-none")
            .Where(path => File.Exists(Path.Combine(path, "python.exe")))
            .OrderByDescending(path => Directory.GetLastWriteTimeUtc(path))
            .FirstOrDefault();
        if (installed is null) return false;

        lines[homeIndex] = $"home = {installed}";
        File.WriteAllLines(configPath, lines);
        Directory.CreateDirectory(Path.GetDirectoryName(paths.BootstrapLog)!);
        Append(paths.BootstrapLog, $"normalized Python home: {currentHome} -> {installed}");
        return true;
    }

    private static string RequirementsHash(AppPaths paths) =>
        Convert.ToHexString(SHA256.HashData(File.ReadAllBytes(paths.RequirementsOnline)));

    private static async Task<bool> ProbeAsync(AppPaths paths, CancellationToken token)
    {
        if (!File.Exists(paths.PythonExe)) return false;
        var info = new ProcessStartInfo(paths.PythonExe)
        {
            UseShellExecute = false, RedirectStandardOutput = true, RedirectStandardError = true, CreateNoWindow = true,
        };
        info.ArgumentList.Add("-c");
        info.ArgumentList.Add("import torch,ultralytics,fastapi,uvicorn,cv2;print('ok')");
        info.Environment["PYTHONDONTWRITEBYTECODE"] = "1";
        using var process = Process.Start(info)!;
        var output = await process.StandardOutput.ReadToEndAsync(token);
        var error = await process.StandardError.ReadToEndAsync(token);
        await process.WaitForExitAsync(token);
        Append(paths.BootstrapLog, $"probe exit={process.ExitCode} {output} {error}");
        return process.ExitCode == 0 && output.Contains("ok", StringComparison.Ordinal);
    }

    private static async Task RunUvAsync(AppPaths paths, IReadOnlyList<string> arguments, int attempts, CancellationToken token)
    {
        Exception? last = null;
        for (var attempt = 1; attempt <= attempts; attempt++)
        {
            try
            {
                var info = new ProcessStartInfo(paths.UvExe)
                {
                    UseShellExecute = false, RedirectStandardOutput = true, RedirectStandardError = true, CreateNoWindow = true,
                };
                foreach (var argument in arguments) info.ArgumentList.Add(argument);
                info.Environment["UV_CACHE_DIR"] = Path.Combine(paths.RuntimeRoot, "cache");
                info.Environment["UV_PYTHON_INSTALL_DIR"] = Path.Combine(paths.RuntimeRoot, "python");
                info.Environment["UV_NO_CONFIG"] = "1";
                info.Environment["UV_LINK_MODE"] = "copy";
                using var process = Process.Start(info)!;
                var stdoutTask = process.StandardOutput.ReadToEndAsync(token);
                var stderrTask = process.StandardError.ReadToEndAsync(token);
                await process.WaitForExitAsync(token);
                var stdout = await stdoutTask;
                var stderr = await stderrTask;
                Append(paths.BootstrapLog, $"uv attempt={attempt} args={string.Join(' ', arguments)} exit={process.ExitCode}\n{stdout}\n{stderr}");
                if (process.ExitCode == 0) return;
                last = new InvalidOperationException(stderr.Trim());
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                last = ex;
                Append(paths.BootstrapLog, $"uv attempt={attempt} exception={ex}");
            }
            if (attempt < attempts) await Task.Delay(TimeSpan.FromSeconds(attempt * 2), token);
        }
        var message = last?.Message ?? "未知错误";
        if (message.Contains("out of memory", StringComparison.OrdinalIgnoreCase))
            throw new InvalidOperationException("GPU 显示记忆体不足，请降低 Batch 或 imgsz。", last);
        throw new InvalidOperationException($"在线环境安装失败，已自动重试。请检查网络后重新启动。详细信息：{message}", last);
    }

    private static void Append(string path, string text) =>
        File.AppendAllText(path, $"{DateTime.Now:O} {text}{Environment.NewLine}");
}
