using FdeAiYoloLauncher;
using Xunit;

namespace FdeAiYoloLauncher.Tests;

public sealed class BootstrapperTests
{
    [Fact]
    public void ReadyMarkerMatchesOnlyCurrentRequirementsHash()
    {
        var root = Path.Combine(Path.GetTempPath(), "FDE-Lite-" + Guid.NewGuid());
        try
        {
            Directory.CreateDirectory(Path.Combine(root, "install", "bootstrap"));
            var requirements = Path.Combine(root, "install", "bootstrap", "requirements-online.txt");
            File.WriteAllText(requirements, "fastapi==0.115.6");
            var paths = AppPaths.FromEnvironment(Path.Combine(root, "install"), Path.Combine(root, "docs"), Path.Combine(root, "local"));
            Directory.CreateDirectory(Path.GetDirectoryName(paths.ReadyMarker)!);
            Directory.CreateDirectory(Path.GetDirectoryName(paths.PythonExe)!);
            File.WriteAllText(paths.PythonExe, "test interpreter placeholder");

            Assert.False(Bootstrapper.HasCurrentMarker(paths));
            Bootstrapper.WriteReadyMarker(paths);
            Assert.True(Bootstrapper.HasCurrentMarker(paths));
            File.AppendAllText(requirements, "\nultralytics==8.4.115");
            Assert.False(Bootstrapper.HasCurrentMarker(paths));
        }
        finally
        {
            if (Directory.Exists(root)) Directory.Delete(root, true);
        }
    }

    [Fact]
    public void DependencyCommandUsesAutomaticTorchBackendAndManagedPython()
    {
        var paths = AppPaths.FromEnvironment(@"C:\FDE-AI\YoloWebAgentStarter", @"C:\Users\student\Documents", @"C:\Users\student");
        var arguments = Bootstrapper.DependencyArguments(paths);
        Assert.Contains("--torch-backend", arguments);
        Assert.Contains("auto", arguments);
        Assert.Contains(paths.PythonExe, arguments);
        Assert.Contains(paths.RequirementsOnline, arguments);
    }

    [Fact]
    public void NormalizePythonHomeReplacesUvMinorAliasWithInstalledVersionDirectory()
    {
        var root = Path.Combine(Path.GetTempPath(), "FDE-Lite-" + Guid.NewGuid());
        try
        {
            var paths = AppPaths.FromEnvironment(Path.Combine(root, "install"), Path.Combine(root, "docs"), Path.Combine(root, "profile"));
            var alias = Path.Combine(paths.RuntimeRoot, "python", "cpython-3.12-windows-x86_64-none");
            var installed = Path.Combine(paths.RuntimeRoot, "python", "cpython-3.12.13-windows-x86_64-none");
            var config = Path.Combine(paths.RuntimeRoot, ".venv", "pyvenv.cfg");
            Directory.CreateDirectory(installed);
            Directory.CreateDirectory(Path.GetDirectoryName(config)!);
            File.WriteAllText(Path.Combine(installed, "python.exe"), "python placeholder");
            File.WriteAllText(config, $"home = {alias}{Environment.NewLine}implementation = CPython{Environment.NewLine}");

            Assert.True(Bootstrapper.NormalizePythonHome(paths));
            Assert.Contains($"home = {installed}", File.ReadAllText(config));
        }
        finally
        {
            if (Directory.Exists(root)) Directory.Delete(root, true);
        }
    }
}
