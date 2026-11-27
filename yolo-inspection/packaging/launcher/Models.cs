namespace FdeAiYoloLauncher;

public enum CheckStatus { Ok, Warning, Failed }

public sealed record CheckItem(
    string Id,
    string DisplayNameZh,
    CheckStatus Status,
    string DetailZh,
    string RepairZh = "");

public sealed record CheckReport(IReadOnlyList<CheckItem> Checks)
{
    public bool CanLaunch => Checks.All(item => item.Status != CheckStatus.Failed);
}

public sealed record LaunchResult(bool BackendStarted, bool FrontendStarted, Uri WebUri);
