using System.Diagnostics;
using FdeAiYoloLauncher;
using Xunit;

namespace FdeAiYoloLauncher.Tests;

public sealed class PythonEnvironmentTests
{
    [Fact]
    public void ForcesUtf8ForWindowsTrainingSubprocessOutput()
    {
        var info = new ProcessStartInfo();

        ServiceCoordinator.ConfigurePythonEnvironment(info);

        Assert.Equal("1", info.Environment["PYTHONUTF8"]);
        Assert.Equal("utf-8", info.Environment["PYTHONIOENCODING"]);
        Assert.Equal("1", info.Environment["PYTHONDONTWRITEBYTECODE"]);
    }

    [Fact]
    public void ConfiguresServicesForLocalNetworkAccess()
    {
        var info = new ProcessStartInfo();

        ServiceCoordinator.ConfigureLanServiceEnvironment(info);

        Assert.Equal("0.0.0.0", ServiceCoordinator.ServiceBindAddress);
        Assert.Equal("*", info.Environment["YWA_CORS_ORIGINS"]);
    }
}
