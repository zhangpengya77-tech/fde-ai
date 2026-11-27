[CmdletBinding()]
param([switch]$SkipTests)

$ErrorActionPreference = 'Stop'
$env:DOTNET_CLI_TELEMETRY_OPTOUT = '1'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$payload = Join-Path $repo 'build\student_lite'
$release = Join-Path $repo 'release\student_lite'
$publish = Join-Path $repo 'build\student_lite_launcher'
$baseline = Join-Path $repo 'build\baseline\yolo11n.pt'

function Invoke-Checked([scriptblock]$Command, [string]$Message) {
    & $Command
    if ($LASTEXITCODE -ne 0) { throw $Message }
}
function Copy-Tree([string]$Source, [string]$Destination) {
    New-Item -ItemType Directory -Force -Path $Destination | Out-Null
    & robocopy $Source $Destination /E /MT:16 /NFL /NDL /NJH /NJS /NP | Out-Null
    if ($LASTEXITCODE -ge 8) { throw "robocopy failed ($LASTEXITCODE): $Source" }
}
function Remove-Caches([string]$Root) {
    $resolved = (Resolve-Path -LiteralPath $Root).Path.TrimEnd('\') + '\'
    $targets = Get-ChildItem -LiteralPath $Root -Recurse -Directory -Force | Where-Object { $_.Name -in @('__pycache__','test','tests') } | Sort-Object { $_.FullName.Length } -Descending
    foreach ($target in $targets) {
        if (-not $target.FullName.StartsWith($resolved, [StringComparison]::OrdinalIgnoreCase)) { throw "Unsafe cleanup target: $($target.FullName)" }
        Remove-Item -LiteralPath $target.FullName -Recurse -Force -ErrorAction SilentlyContinue
    }
    Get-ChildItem -LiteralPath $Root -Recurse -File -Include '*.pyc','*.pyo','*.log' | Remove-Item -Force
}

if (-not $SkipTests) {
    Invoke-Checked { npm --prefix (Join-Path $repo 'frontend') test } 'Frontend tests failed.'
    Invoke-Checked { dotnet test (Join-Path $repo 'packaging\launcher.tests\FdeAiYoloLauncher.Tests.csproj') -c Release --nologo } 'Launcher tests failed.'
    & (Join-Path $repo 'packaging\lite\tests\test-lite-payload.ps1')
}
Invoke-Checked { npm --prefix (Join-Path $repo 'frontend') run build } 'Frontend build failed.'
if (Test-Path -LiteralPath $publish) { Remove-Item -LiteralPath $publish -Recurse -Force }
Invoke-Checked {
    dotnet publish (Join-Path $repo 'packaging\launcher\FdeAiYoloLauncher.csproj') -c Release -r win-x64 `
        --self-contained true -p:PublishSingleFile=true -p:PublishTrimmed=false -p:DebugType=None -o $publish --nologo
} 'Lite launcher publish failed.'

if (-not (Test-Path -LiteralPath $baseline)) {
    New-Item -ItemType Directory -Force -Path (Split-Path $baseline) | Out-Null
    Invoke-WebRequest -Uri 'https://github.com/ultralytics/assets/releases/download/v8.4.0/yolo11n.pt' -OutFile $baseline
}
$uv = (Get-Command uv -ErrorAction Stop).Source
if (Test-Path -LiteralPath $payload) { Remove-Item -LiteralPath $payload -Recurse -Force }
New-Item -ItemType Directory -Force -Path $payload | Out-Null
Copy-Tree (Join-Path $repo 'backend\app') (Join-Path $payload 'app\backend\app')
Copy-Tree (Join-Path $repo 'backend\alembic') (Join-Path $payload 'app\backend\alembic')
Copy-Item (Join-Path $repo 'backend\alembic.ini') (Join-Path $payload 'app\backend\alembic.ini')
Copy-Item $baseline (Join-Path $payload 'app\backend\yolo11n.pt')
Copy-Tree (Join-Path $repo 'frontend\dist') (Join-Path $payload 'app\frontend')
New-Item -ItemType Directory -Force -Path (Join-Path $payload 'bootstrap') | Out-Null
Copy-Item $uv (Join-Path $payload 'bootstrap\uv.exe')
Copy-Item (Join-Path $repo 'packaging\lite\requirements-online.txt') (Join-Path $payload 'bootstrap\requirements-online.txt')
Copy-Item (Join-Path $repo 'packaging\runtime\serve_frontend.py') (Join-Path $payload 'bootstrap\serve_frontend.py')
Copy-Item (Join-Path $publish 'FDE-AI-YOLO-Launcher.exe') (Join-Path $payload 'FDE-AI-YOLO-Launcher.exe')
Copy-Tree (Join-Path $repo 'docs\student') (Join-Path $payload 'docs\student')
Remove-Caches $payload

$commit = (git -C $repo rev-parse HEAD).Trim()
$info = @(
    'Product=FDE-AI YOLO训练平台 Lite 在线版'
    'LiteVersion=1.2.0'
    "GitCommit=$commit"
    "BuildUtc=$([DateTime]::UtcNow.ToString('O'))"
    'Python=3.12 managed by bundled uv'
    'PyTorchStrategy=uv --torch-backend auto; NVIDIA GPU when compatible, CPU otherwise'
    'RuntimeLocation=%USERPROFILE%\.fde-ai\YoloRuntime'
    'StudentData=%USERPROFILE%\Documents\FDE-AI-YOLO'
    'CodeSigning=Unsigned MVP release'
)
Set-Content -LiteralPath (Join-Path $payload 'BUILD_INFO_LITE.txt') -Value $info -Encoding utf8
& (Join-Path $repo 'packaging\lite\verify-lite-payload.ps1') -Root $payload
New-Item -ItemType Directory -Force -Path $release | Out-Null
Write-Host "Lite payload ready: $payload"
Write-Host "Lite release directory: $release"
