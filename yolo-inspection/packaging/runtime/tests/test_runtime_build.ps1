[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path
$runtimeRoot = Join-Path $repoRoot 'build\runtime'
$python = Join-Path $runtimeRoot '.venv\Scripts\python.exe'
$probe = Join-Path $PSScriptRoot 'runtime_probe.py'

if (-not (Test-Path -LiteralPath $python -PathType Leaf)) {
    throw "Windows runtime Python does not exist: $python"
}

$testRoot = Join-Path $env:TEMP ('FDE-AI-學生測試-' + [guid]::NewGuid().ToString('N'))
try {
    New-Item -ItemType Directory -Force -Path $testRoot | Out-Null
    $copiedRuntime = Join-Path $testRoot 'runtime'
    & robocopy $runtimeRoot $copiedRuntime /E /MT:16 /NFL /NDL /NJH /NJS /NP | Out-Null
    if ($LASTEXITCODE -ge 8) { throw "Runtime copy failed with robocopy code $LASTEXITCODE" }
    $copiedPython = Join-Path $testRoot 'runtime\.venv\Scripts\python.exe'
    $json = & $copiedPython $probe
    if ($LASTEXITCODE -ne 0) {
        throw "Runtime probe exited with code $LASTEXITCODE"
    }
    $result = $json | ConvertFrom-Json
    if (-not $result.python.StartsWith('3.12.')) { throw "Unexpected Python: $($result.python)" }
    if (-not $result.torch.StartsWith('2.14.0')) { throw "Unexpected torch: $($result.torch)" }
    if (-not $result.torchvision.StartsWith('0.29.0')) { throw "Unexpected torchvision: $($result.torchvision)" }
    if ($result.ultralytics -ne '8.4.115') { throw "Unexpected Ultralytics: $($result.ultralytics)" }
    if ($result.fastapi -ne '0.115.6') { throw "Unexpected FastAPI: $($result.fastapi)" }
    Write-Host "Runtime relocation probe passed: $json"
}
finally {
    Remove-Item -LiteralPath $testRoot -Recurse -Force -ErrorAction SilentlyContinue
}
