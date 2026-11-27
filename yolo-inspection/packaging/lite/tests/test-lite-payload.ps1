[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$verify = (Resolve-Path (Join-Path $PSScriptRoot '..\verify-lite-payload.ps1')).Path
$root = Join-Path $env:TEMP ('FDE-Lite-Rejection-' + [guid]::NewGuid().ToString('N'))
try {
    New-Item -ItemType Directory -Force -Path (Join-Path $root 'runtime\.venv') | Out-Null
    Set-Content -LiteralPath (Join-Path $root 'runtime\.venv\python.exe') -Value 'forbidden'
    $failed = $false
    try { & $verify -Root $root } catch { $failed = $true }
    if (-not $failed) { throw 'Lite verifier accepted an embedded Python runtime.' }
    Write-Host 'Lite offline-runtime rejection passed.'
} finally { Remove-Item -LiteralPath $root -Recurse -Force -ErrorAction SilentlyContinue }
