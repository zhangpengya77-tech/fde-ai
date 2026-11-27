using FdeAiYoloLauncher;
using Xunit;

namespace FdeAiYoloLauncher.Tests;

public sealed class ResilientLogTests
{
    [Fact]
    public void LockedLogFileNeverCrashesCallerAndRecoversAfterRelease()
    {
        var root = Path.Combine(Path.GetTempPath(), "FDE-AI-log-" + Guid.NewGuid());
        var path = Path.Combine(root, "backend.log");
        Directory.CreateDirectory(root);
        try
        {
            using (var locked = new FileStream(path, FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None))
                ResilientLog.Append(path, "temporarily blocked");

            ResilientLog.Append(path, "service ready");
            Assert.Contains("service ready", File.ReadAllText(path));
        }
        finally
        {
            Directory.Delete(root, true);
        }
    }
}
