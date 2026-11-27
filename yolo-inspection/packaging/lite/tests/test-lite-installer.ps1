[CmdletBinding()]
param(
    [string] $Script = (Join-Path $PSScriptRoot '..\FDE-AI-YOLO-Student-Lite.iss')
)

$ErrorActionPreference = 'Stop'
$text = Get-Content -LiteralPath $Script -Raw
$liteRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$repoRoot = (Resolve-Path (Join-Path $liteRoot '..\..')).Path
$buildText = Get-Content -LiteralPath (Join-Path $liteRoot 'build-lite-setup.ps1') -Raw

foreach ($expected in @(
    'AppVersion=1.2.0',
    'DefaultDirName={localappdata}\FDE-AI-YOLO',
    'PrivilegesRequired=lowest',
    'OutputBaseFilename=FDE-AI-YOLO-Student-Lite-Setup-v1.2'
)) {
    if (-not $text.Contains($expected)) {
        throw "Lite installer is missing required v1.2 setting: $expected"
    }
}

if ($text -match '(?im)^\s*DefaultDirName\s*=\s*C:\\FDE-AI' -or $text -match '(?im)^\s*PrivilegesRequired\s*=\s*admin') {
    throw 'Lite v1.2 must install per-user without requiring administrator-owned C:\FDE-AI.'
}

if ($text -match '(?im)^\s*Filename:.*netsh\.exe') {
    throw 'Lite v1.2 is local-only and must not require elevated firewall changes.'
}

foreach ($expected in @(
    'FDE-AI-YOLO-Student-Lite-Setup-v1.2.exe',
    'FDE-AI-YOLO-Student-Lite-Setup-v1.2.sha256.txt'
)) {
    if (-not $buildText.Contains($expected)) {
        throw "Lite build does not publish required v1.2 artifact: $expected"
    }
}

$runtimeFiles = @(
    $Script,
    (Join-Path $repoRoot 'packaging\launcher\AppPaths.cs'),
    (Join-Path $repoRoot 'packaging\launcher\Bootstrapper.cs'),
    (Join-Path $repoRoot 'packaging\launcher\Program.cs'),
    (Join-Path $repoRoot 'packaging\runtime\serve_frontend.py'),
    (Join-Path $liteRoot 'requirements-online.txt')
)
foreach ($runtimeFile in $runtimeFiles) {
    $runtimeText = Get-Content -LiteralPath $runtimeFile -Raw
    if ($runtimeText -match '(?i)D:\\AI|C:\\Users\\admin') {
        throw "Runtime source contains a development-machine path: $runtimeFile"
    }
}

if ($text -notmatch '(?m)^\s*Filename:\s*"\{app\}\\FDE-AI-YOLO-Launcher\.exe";.*Flags:.*\bpostinstall\b.*\brunasoriginaluser\b') {
    throw 'Lite post-install launch must run as the original desktop user.'
}

Write-Host 'Lite installer launch-context verification passed.'
