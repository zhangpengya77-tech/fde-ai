[CmdletBinding()]
param(
    [switch] $SkipTests,
    [switch] $SkipBaselineDownload
)

$ErrorActionPreference = 'Stop'
$env:DOTNET_CLI_TELEMETRY_OPTOUT = '1'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$build = Join-Path $repo 'build'
$payload = Join-Path $build 'student-payload'
$publish = Join-Path $build 'launcher-publish'
$evidence = Join-Path $build 'evidence'
$baseline = Join-Path $build 'baseline'

function Invoke-Checked([scriptblock]$Command, [string]$Message) {
    & $Command
    if ($LASTEXITCODE -ne 0) { throw $Message }
}

function Copy-Tree([string]$Source, [string]$Destination) {
    if (-not (Test-Path -LiteralPath $Source -PathType Container)) { throw "Missing source directory: $Source" }
    New-Item -ItemType Directory -Force -Path $Destination | Out-Null
    & robocopy $Source $Destination /E /MT:16 /NFL /NDL /NJH /NJS /NP | Out-Null
    if ($LASTEXITCODE -ge 8) { throw "robocopy failed ($LASTEXITCODE): $Source" }
}

function Remove-PayloadCachesAndTests([string]$PayloadRoot) {
    $resolvedPayload = (Resolve-Path -LiteralPath $PayloadRoot).Path.TrimEnd('\') + '\'
    $sitePackages = (Resolve-Path -LiteralPath (Join-Path $PayloadRoot 'runtime\.venv\Lib\site-packages')).Path
    $targets = @(
        Get-ChildItem -LiteralPath $PayloadRoot -Recurse -Force -Directory -Filter '__pycache__'
        Get-ChildItem -LiteralPath $sitePackages -Recurse -Force -Directory | Where-Object { $_.Name -in @('test','tests') }
    ) | Sort-Object { $_.FullName.Length } -Descending -Unique
    foreach ($target in $targets) {
        $resolvedTarget = $target.FullName
        if (-not $resolvedTarget.StartsWith($resolvedPayload, [StringComparison]::OrdinalIgnoreCase)) {
            throw "Refusing to remove path outside payload: $resolvedTarget"
        }
        Remove-Item -LiteralPath $resolvedTarget -Recurse -Force -ErrorAction SilentlyContinue
    }
    Get-ChildItem -LiteralPath $PayloadRoot -Recurse -Force -File -Include '*.pyc','*.pyo' | Remove-Item -Force
}

if (-not $SkipTests) {
    Invoke-Checked { npm --prefix (Join-Path $repo 'frontend') test } 'Frontend tests failed.'
    Invoke-Checked { dotnet test (Join-Path $repo 'packaging\launcher.tests\FdeAiYoloLauncher.Tests.csproj') -c Release --nologo } 'Launcher tests failed.'
}
Invoke-Checked { npm --prefix (Join-Path $repo 'frontend') run build } 'Frontend build failed.'

if (Test-Path -LiteralPath $publish) { Remove-Item -LiteralPath $publish -Recurse -Force }
Invoke-Checked {
    dotnet publish (Join-Path $repo 'packaging\launcher\FdeAiYoloLauncher.csproj') -c Release -r win-x64 `
        --self-contained true -p:PublishSingleFile=true -p:PublishTrimmed=false -p:DebugType=None `
        -o $publish --nologo
} 'Launcher publish failed.'

$runtimePython = Join-Path $build 'runtime\.venv\Scripts\python.exe'
if (-not (Test-Path -LiteralPath $runtimePython)) { throw 'Run packaging/runtime/build-runtime.ps1 first.' }
New-Item -ItemType Directory -Force -Path $baseline,$evidence | Out-Null
$baselineModel = Join-Path $baseline 'yolo11n.pt'
if (-not $SkipBaselineDownload -and -not (Test-Path -LiteralPath $baselineModel)) {
    Push-Location $baseline
    try {
        Invoke-Checked { & $runtimePython -c "from ultralytics import YOLO; YOLO('yolo11n.pt')" } 'Official yolo11n.pt download failed.'
    } finally { Pop-Location }
}
if (-not (Test-Path -LiteralPath $baselineModel)) { throw "Missing baseline model: $baselineModel" }

if (Test-Path -LiteralPath $payload) { Remove-Item -LiteralPath $payload -Recurse -Force }
New-Item -ItemType Directory -Force -Path $payload | Out-Null
Copy-Tree (Join-Path $repo 'backend\app') (Join-Path $payload 'app\backend\app')
Copy-Tree (Join-Path $repo 'backend\alembic') (Join-Path $payload 'app\backend\alembic')
Copy-Item -LiteralPath (Join-Path $repo 'backend\alembic.ini') -Destination (Join-Path $payload 'app\backend\alembic.ini')
Copy-Item -LiteralPath $baselineModel -Destination (Join-Path $payload 'app\backend\yolo11n.pt')
Copy-Tree (Join-Path $repo 'frontend\dist') (Join-Path $payload 'app\frontend')
Copy-Tree (Join-Path $build 'runtime\.venv') (Join-Path $payload 'runtime\.venv')
Copy-Item -LiteralPath (Join-Path $repo 'packaging\runtime\serve_frontend.py') -Destination (Join-Path $payload 'runtime\serve_frontend.py') -Force
Copy-Item -LiteralPath (Join-Path $publish 'FDE-AI-YOLO-Launcher.exe') -Destination (Join-Path $payload 'FDE-AI-YOLO-Launcher.exe')
Copy-Tree (Join-Path $repo 'docs\student') (Join-Path $payload 'docs\student')
Copy-Item -LiteralPath (Join-Path $repo 'VERSION.txt') -Destination (Join-Path $payload 'VERSION.txt')
Remove-PayloadCachesAndTests $payload

$probeJson = & $runtimePython (Join-Path $repo 'packaging\runtime\tests\runtime_probe.py')
$versions = $probeJson | ConvertFrom-Json
$commit = (git -C $repo rev-parse HEAD).Trim()
$lockHash = (Get-FileHash -Algorithm SHA256 (Join-Path $repo 'packaging\runtime\requirements-windows.lock.txt')).Hash
$modelHash = (Get-FileHash -Algorithm SHA256 $baselineModel).Hash
$info = @(
    'Product=FDE-AI YOLO 視覺訓練平台－學員版'
    'FDE-AI-Student=1.0.0'
    "YoloWebAgentStarter=0.1.0"
    "GitCommit=$commit"
    "BuildUtc=$([DateTime]::UtcNow.ToString('O'))"
    'Target=win-x64'
    "Python=$($versions.python)"
    "PyTorch=$($versions.torch)"
    "TorchVision=$($versions.torchvision)"
    "Ultralytics=$($versions.ultralytics)"
    "FastAPI=$($versions.fastapi)"
    "Uvicorn=$($versions.uvicorn)"
    "RequirementsLockSHA256=$lockHash"
    "BaselineModel=yolo11n.pt"
    "BaselineModelSHA256=$modelHash"
    'RuntimeDependencies=Bundled; no WSL, Node.js, or system Python required'
    'CodeSigning=Unsigned development release'
)
$infoPath = Join-Path $repo 'BUILD_INFO.txt'
Set-Content -LiteralPath $infoPath -Value $info -Encoding utf8
Copy-Item -LiteralPath $infoPath -Destination (Join-Path $payload 'BUILD_INFO.txt') -Force

& (Join-Path $repo 'packaging\build\verify-payload.ps1') -Root $payload
$manifestPath = Join-Path $evidence 'payload-manifest.sha256'
$manifest = Get-ChildItem -LiteralPath $payload -Recurse -File | Sort-Object FullName | ForEach-Object {
    $relative = [IO.Path]::GetRelativePath($payload, $_.FullName).Replace('\','/')
    "{0}  {1}" -f (Get-FileHash -Algorithm SHA256 $_.FullName).Hash.ToLowerInvariant(), $relative
}
Set-Content -LiteralPath $manifestPath -Value $manifest -Encoding ascii
Write-Host "Student payload ready: $payload"
Write-Host "Payload manifest: $manifestPath"
