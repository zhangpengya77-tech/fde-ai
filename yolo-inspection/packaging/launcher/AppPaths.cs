namespace FdeAiYoloLauncher;

public sealed record AppPaths
{
    public required string InstallRoot { get; init; }
    public required string RuntimeRoot { get; init; }
    public required string PythonExe { get; init; }
    public required string UvExe { get; init; }
    public required string RequirementsOnline { get; init; }
    public required string ReadyMarker { get; init; }
    public required string BootstrapLog { get; init; }
    public required string BackendRoot { get; init; }
    public required string FrontendRoot { get; init; }
    public required string FrontendServer { get; init; }
    public required string DataRoot { get; init; }
    public required string Datasets { get; init; }
    public required string Models { get; init; }
    public required string Runs { get; init; }
    public required string Exports { get; init; }
    public required string Logs { get; init; }
    public required string Imports { get; init; }
    public required string Temp { get; init; }
    public required string Cache { get; init; }
    public required string Database { get; init; }
    public required string LauncherLog { get; init; }
    public required string PidState { get; init; }
    public Uri BackendHealth { get; } = new("http://127.0.0.1:8000/api/system/health");
    public Uri BackendInfo { get; } = new("http://127.0.0.1:8000/api/system/info");
    public Uri FrontendHealth { get; } = new("http://127.0.0.1:5173/__health");
    public Uri WebUri { get; } = new("http://127.0.0.1:5173/");

    public IReadOnlyList<string> StudentDirectories =>
        [DataRoot, Datasets, Models, Runs, Exports, Logs, Imports, Temp, Cache];

    public static AppPaths FromEnvironment(string installRoot, string documentsRoot, string userProfileRoot)
    {
        installRoot = Path.GetFullPath(installRoot);
        var dataRoot = Path.Combine(Path.GetFullPath(documentsRoot), "FDE-AI-YOLO");
        var runtimeRoot = Path.Combine(Path.GetFullPath(userProfileRoot), ".fde-ai", "YoloRuntime");
        return new AppPaths
        {
            InstallRoot = installRoot,
            RuntimeRoot = runtimeRoot,
            PythonExe = Path.Combine(runtimeRoot, ".venv", "Scripts", "python.exe"),
            UvExe = Path.Combine(installRoot, "bootstrap", "uv.exe"),
            RequirementsOnline = Path.Combine(installRoot, "bootstrap", "requirements-online.txt"),
            ReadyMarker = Path.Combine(runtimeRoot, ".fde-ready"),
            BootstrapLog = Path.Combine(dataRoot, "logs", "bootstrap.log"),
            BackendRoot = Path.Combine(installRoot, "app", "backend"),
            FrontendRoot = Path.Combine(installRoot, "app", "frontend"),
            FrontendServer = Path.Combine(installRoot, "bootstrap", "serve_frontend.py"),
            DataRoot = dataRoot,
            Datasets = Path.Combine(dataRoot, "datasets"),
            Models = Path.Combine(dataRoot, "models"),
            Runs = Path.Combine(dataRoot, "runs"),
            Exports = Path.Combine(dataRoot, "exports"),
            Logs = Path.Combine(dataRoot, "logs"),
            Imports = Path.Combine(dataRoot, "imports"),
            Temp = Path.Combine(dataRoot, "temp"),
            Cache = Path.Combine(dataRoot, "cache"),
            Database = Path.Combine(dataRoot, "app.db"),
            LauncherLog = Path.Combine(dataRoot, "logs", "launcher.log"),
            PidState = Path.Combine(dataRoot, "service-pids.json"),
        };
    }

    public static AppPaths FromEnvironment(string installRoot, string documentsRoot) =>
        FromEnvironment(installRoot, documentsRoot, Environment.GetFolderPath(Environment.SpecialFolder.UserProfile));

    public void EnsureStudentDirectories()
    {
        foreach (var directory in StudentDirectories) Directory.CreateDirectory(directory);
        Directory.CreateDirectory(Path.Combine(Cache, "matplotlib"));
        Directory.CreateDirectory(Path.Combine(Cache, "ultralytics"));
    }
}
