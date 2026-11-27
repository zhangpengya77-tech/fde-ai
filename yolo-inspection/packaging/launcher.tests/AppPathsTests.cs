using FdeAiYoloLauncher;
using Xunit;

namespace FdeAiYoloLauncher.Tests;

public sealed class AppPathsTests
{
    [Fact]
    public void BuildsProgramAndStudentPathsWithChineseCharacters()
    {
        var paths = AppPaths.FromEnvironment(
            @"C:\Users\學生 A\AppData\Local\FDE-AI\YoloWebAgentStarter",
            @"C:\Users\學生 A\Documents",
            @"C:\Users\學生 A");

        Assert.Equal(@"C:\Users\學生 A\.fde-ai\YoloRuntime", paths.RuntimeRoot);
        Assert.Equal(@"C:\Users\學生 A\.fde-ai\YoloRuntime\.venv\Scripts\python.exe", paths.PythonExe);
        Assert.EndsWith(@"bootstrap\uv.exe", paths.UvExe);
        Assert.EndsWith(@"bootstrap\requirements-online.txt", paths.RequirementsOnline);
        Assert.Equal(@"C:\Users\學生 A\Documents\FDE-AI-YOLO", paths.DataRoot);
        Assert.Equal(@"C:\Users\學生 A\Documents\FDE-AI-YOLO\datasets", paths.Datasets);
        Assert.Equal(@"C:\Users\學生 A\Documents\FDE-AI-YOLO\models", paths.Models);
        Assert.Equal(@"C:\Users\學生 A\Documents\FDE-AI-YOLO\runs", paths.Runs);
        Assert.Equal(new Uri("http://127.0.0.1:8000/api/system/health"), paths.BackendHealth);
        Assert.Equal(new Uri("http://127.0.0.1:5173/__health"), paths.FrontendHealth);
    }

    [Fact]
    public void CreatesEveryPersistentStudentDirectory()
    {
        var root = Path.Combine(Path.GetTempPath(), "FDE-AI-學生-" + Guid.NewGuid());
        try
        {
            var paths = AppPaths.FromEnvironment(Path.Combine(root, "app"), Path.Combine(root, "文件"), Path.Combine(root, "local"));
            paths.EnsureStudentDirectories();
            foreach (var directory in paths.StudentDirectories)
                Assert.True(Directory.Exists(directory), directory);
        }
        finally
        {
            if (Directory.Exists(root)) Directory.Delete(root, true);
        }
    }
}
