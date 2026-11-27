[CmdletBinding()]
param(
    [string] $Script = (Join-Path $PSScriptRoot '..\FDE-AI-YOLO-Student.iss'),
    [string] $Setup
)

$ErrorActionPreference = 'Stop'
$text = Get-Content -LiteralPath $Script -Raw
foreach ($required in @(
    'AppName=FDE-AI YOLO 視覺訓練平台－學員版',
    'DefaultDirName={localappdata}\FDE-AI\YoloWebAgentStarter',
    'PrivilegesRequired=lowest',
    'OutputBaseFilename=FDE-AI-YOLO-Student-Setup-v1.0',
    '{autoprograms}', '{autodesktop}', 'postinstall', 'Uninstallable=yes'
)) {
    if (-not $text.Contains($required)) { throw "Installer definition missing: $required" }
}
if ($text -match 'Documents\\FDE-AI-YOLO') { throw 'Installer must never own the student Documents data root.' }
if ($Setup) {
    if (-not (Test-Path -LiteralPath $Setup -PathType Leaf)) { throw "Setup missing: $Setup" }
    if ((Get-Item -LiteralPath $Setup).Length -lt 1MB) { throw 'Setup is unexpectedly small.' }
    $hash = Get-FileHash -Algorithm SHA256 $Setup
    Write-Host "Setup verified: $($hash.Hash) $Setup"
} else { Write-Host 'Installer definition verified.' }
