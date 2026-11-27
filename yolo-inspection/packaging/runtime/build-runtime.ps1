[CmdletBinding()]
param(
    [string]$RepositoryRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path,
    [string]$TorchBackend = 'cu130'
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$env:UV_NO_CONFIG = '1'

function Assert-ChildPath {
    param([Parameter(Mandatory)][string]$Path)
    $root = [System.IO.Path]::GetFullPath($RepositoryRoot).TrimEnd('\') + '\'
    $candidate = [System.IO.Path]::GetFullPath($Path)
    if (-not $candidate.StartsWith($root, [System.StringComparison]::OrdinalIgnoreCase)) {
        throw "Refusing to modify a path outside the repository: $candidate"
    }
}

function Reset-BuildDirectory {
    param([Parameter(Mandatory)][string]$Path)
    Assert-ChildPath -Path $Path
    if (Test-Path -LiteralPath $Path) {
        Remove-Item -LiteralPath $Path -Recurse -Force
    }
    New-Item -ItemType Directory -Force -Path $Path | Out-Null
}

$uv = (Get-Command uv.exe -ErrorAction Stop).Source
$uvVersionText = (& $uv --version).Split(' ')[1]
if ([version]$uvVersionText -lt [version]'0.10.8') {
    throw "uv 0.10.8 or newer is required for relocatable environments; found $uvVersionText"
}

$inputFile = Join-Path $PSScriptRoot 'requirements-windows.in'
$lockFile = Join-Path $PSScriptRoot 'requirements-windows.lock.txt'
$buildRoot = Join-Path $RepositoryRoot 'build'
$toolingRoot = Join-Path $buildRoot 'tooling'
$wheelhouse = Join-Path $buildRoot 'wheelhouse'
$runtimeRoot = Join-Path $buildRoot 'runtime'
$runtimeVenv = Join-Path $runtimeRoot '.venv'
$evidenceRoot = Join-Path $buildRoot 'evidence'

foreach ($path in @($toolingRoot, $wheelhouse, $runtimeRoot, $evidenceRoot)) {
    Reset-BuildDirectory -Path $path
}

& $uv pip compile $inputFile `
    --python-version 3.12 `
    --python-platform x86_64-pc-windows-msvc `
    --torch-backend $TorchBackend `
    --generate-hashes `
    --no-build `
    --output-file $lockFile
if ($LASTEXITCODE -ne 0) { throw 'uv pip compile failed.' }

& $uv venv $toolingRoot --python 3.12 --seed
if ($LASTEXITCODE -ne 0) { throw 'Could not create the wheel download environment.' }
$toolingPython = Join-Path $toolingRoot 'Scripts\python.exe'

& $toolingPython -m pip download `
    --requirement $lockFile `
    --require-hashes `
    --only-binary=:all: `
    --extra-index-url https://download.pytorch.org/whl/cu130 `
    --platform win_amd64 `
    --python-version 312 `
    --implementation cp `
    --dest $wheelhouse
if ($LASTEXITCODE -ne 0) { throw 'Downloading the Windows wheelhouse failed.' }

& $uv venv $runtimeVenv --python 3.12 --relocatable
if ($LASTEXITCODE -ne 0) { throw 'Could not create the relocatable runtime.' }

& $uv pip sync $lockFile `
    --python (Join-Path $runtimeVenv 'Scripts\python.exe') `
    --no-index `
    --find-links $wheelhouse `
    --require-hashes `
    --no-build
if ($LASTEXITCODE -ne 0) { throw 'Offline runtime synchronization failed.' }

$hashManifest = Join-Path $evidenceRoot 'wheelhouse.sha256'
Get-ChildItem -LiteralPath $wheelhouse -File | Sort-Object Name | ForEach-Object {
    $hash = Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256
    '{0}  {1}' -f $hash.Hash.ToLowerInvariant(), $_.Name
} | Set-Content -LiteralPath $hashManifest -Encoding utf8NoBOM

$probe = Join-Path $PSScriptRoot 'tests\runtime_probe.py'
$runtimePython = Join-Path $runtimeVenv 'Scripts\python.exe'
$probeJson = & $runtimePython $probe
if ($LASTEXITCODE -ne 0) { throw 'Runtime import probe failed.' }
$probeJson | Set-Content -LiteralPath (Join-Path $evidenceRoot 'runtime-check.json') -Encoding utf8NoBOM

Write-Host "Windows runtime ready: $runtimeRoot"
Write-Host "Wheelhouse manifest: $hashManifest"
