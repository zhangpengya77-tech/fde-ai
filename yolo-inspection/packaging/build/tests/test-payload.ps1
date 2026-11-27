[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$verify = (Resolve-Path (Join-Path $PSScriptRoot '..\verify-payload.ps1')).Path
$root = Join-Path $env:TEMP ('fde-ai-payload-test-' + [guid]::NewGuid().ToString('N'))
try {
    New-Item -ItemType Directory -Force -Path $root | Out-Null
    foreach ($relative in @('.git\config','node_modules\x.js','data\db.sqlite','runs\x.txt','best.pt','launcher.log','__pycache__\x.pyc')) {
        $path = Join-Path $root $relative
        New-Item -ItemType Directory -Force -Path (Split-Path $path) | Out-Null
        Set-Content -LiteralPath $path -Value 'forbidden'
    }
    $rejected = $false
    try { & $verify -Root $root } catch {
        $rejected = $true
        foreach ($name in @('.git','node_modules','data','runs','best.pt','launcher.log','__pycache__')) {
            if ($_.Exception.Message -notmatch [regex]::Escape($name)) { throw "Verifier did not report $name" }
        }
    }
    if (-not $rejected) { throw 'Verifier accepted a forbidden payload.' }
    Write-Host 'Forbidden payload rejection passed.'
}
finally {
    Remove-Item -LiteralPath $root -Recurse -Force -ErrorAction SilentlyContinue
}
