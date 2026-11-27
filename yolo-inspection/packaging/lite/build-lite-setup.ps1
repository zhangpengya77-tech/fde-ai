[CmdletBinding()]
param([switch]$SkipTests)
$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
if (-not $SkipTests) {
    & (Join-Path $PSScriptRoot 'tests\test-lite-installer.ps1')
}
& (Join-Path $PSScriptRoot 'build-student-lite.ps1') -SkipTests:$SkipTests
$iscc = Join-Path $env:LOCALAPPDATA 'Programs\Inno Setup 6\ISCC.exe'
if (-not (Test-Path -LiteralPath $iscc)) { throw 'Inno Setup 6 compiler is not installed.' }
$payload = Join-Path $repo 'build\student_lite'
$release = Join-Path $repo 'release\student_lite'
$deliveryRoot = Split-Path $repo -Parent
& $iscc "/DSourceRoot=$payload" "/DOutputRoot=$release" (Join-Path $PSScriptRoot 'FDE-AI-YOLO-Student-Lite.iss')
if ($LASTEXITCODE -ne 0) { throw 'Lite Setup compilation failed.' }
$fileName = 'FDE-AI-YOLO-Student-Lite-Setup-v1.2.exe'
$hashFileName = 'FDE-AI-YOLO-Student-Lite-Setup-v1.2.sha256.txt'
$setup = Join-Path $release $fileName
if (-not (Test-Path -LiteralPath $setup)) { throw "Lite Setup missing: $setup" }
$size = (Get-Item -LiteralPath $setup).Length
if ($size -gt 500MB) { throw "Lite Setup exceeds 500MB and will not be released: $size bytes" }
$hash = (Get-FileHash -Algorithm SHA256 $setup).Hash
$releaseHash = Join-Path $release $hashFileName
$deliverySetup = Join-Path $deliveryRoot $fileName
$deliveryHash = Join-Path $deliveryRoot $hashFileName
Set-Content -LiteralPath $releaseHash -Value "$hash  $fileName" -Encoding ascii
Copy-Item -LiteralPath $setup -Destination $deliverySetup -Force
Copy-Item -LiteralPath $releaseHash -Destination $deliveryHash -Force
Write-Host "Lite Setup ready: $deliverySetup"
Write-Host "Lite Setup bytes: $size"
Write-Host "Lite Setup SHA256: $hash"
