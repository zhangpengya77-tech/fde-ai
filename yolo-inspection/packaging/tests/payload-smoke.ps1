[CmdletBinding()]
param(
    [string] $Payload = (Join-Path $PSScriptRoot '..\..\build\student-payload'),
    [int] $BackendPort = 18000,
    [int] $FrontendPort = 15173
)

$ErrorActionPreference = 'Stop'
$payloadRoot = (Resolve-Path -LiteralPath $Payload).Path
$python = Join-Path $payloadRoot 'runtime\.venv\Scripts\python.exe'
$data = Join-Path $env:TEMP ('FDE-AI-學生煙霧測試-' + [guid]::NewGuid().ToString('N'))
$backend = $null
$frontend = $null

function Start-CapturedProcess([string[]]$Arguments, [string]$WorkingDirectory, [hashtable]$Environment, [string]$Prefix) {
    $info = [Diagnostics.ProcessStartInfo]::new($python)
    $info.UseShellExecute = $false
    $info.CreateNoWindow = $true
    $info.WorkingDirectory = $WorkingDirectory
    $info.RedirectStandardOutput = $true
    $info.RedirectStandardError = $true
    foreach ($argument in $Arguments) { [void]$info.ArgumentList.Add($argument) }
    foreach ($key in $Environment.Keys) { $info.Environment[$key] = $Environment[$key] }
    $info.RedirectStandardOutput = $false
    $info.RedirectStandardError = $false
    $info.Environment['PYTHONDONTWRITEBYTECODE'] = '1'
    return [Diagnostics.Process]::Start($info)
}

function Wait-Json([string]$Uri, [int]$Seconds = 120) {
    $until = [DateTime]::UtcNow.AddSeconds($Seconds)
    while ([DateTime]::UtcNow -lt $until) {
        try { return Invoke-RestMethod -Uri $Uri -TimeoutSec 3 }
        catch { Start-Sleep -Milliseconds 700 }
    }
    throw "Service timeout: $Uri"
}

try {
    New-Item -ItemType Directory -Force -Path $data | Out-Null
    $backendRoot = Join-Path $payloadRoot 'app\backend'
    $backend = Start-CapturedProcess @('-m','uvicorn','app.main:app','--host','127.0.0.1','--port',"$BackendPort") $backendRoot @{
        PYTHONPATH = $backendRoot
        YWA_DATA_DIR = $data
        YWA_IMPORT_ROOT = (Join-Path $data 'imports')
        MPLCONFIGDIR = (Join-Path $data 'cache\matplotlib')
        YOLO_CONFIG_DIR = (Join-Path $data 'cache\ultralytics')
    } 'backend'
    $health = Wait-Json "http://127.0.0.1:$BackendPort/api/system/health"
    $info = Wait-Json "http://127.0.0.1:$BackendPort/api/system/info"
    if ($health.status -ne 'ok' -or $info.name -ne 'YoloWebAgentStarter') { throw 'Backend product identity failed.' }

    $frontend = Start-CapturedProcess @(
        (Join-Path $payloadRoot 'runtime\serve_frontend.py'),'--root',(Join-Path $payloadRoot 'app\frontend'),
        '--host','127.0.0.1','--port',"$FrontendPort"
    ) $payloadRoot @{} 'frontend'
    $frontHealth = Wait-Json "http://127.0.0.1:$FrontendPort/__health"
    if ($frontHealth.product -ne 'fde-ai-yolo-frontend') { throw 'Frontend product identity failed.' }
    $homeResponse = Invoke-WebRequest -Uri "http://127.0.0.1:$FrontendPort/" -TimeoutSec 5
    if ($homeResponse.StatusCode -ne 200) { throw 'Frontend home failed.' }
    foreach ($name in @('datasets','models','runs','exports','imports')) {
        if (-not (Test-Path -LiteralPath (Join-Path $data $name))) { throw "Missing student directory: $name" }
    }
    Write-Host "Payload smoke passed: backend=$BackendPort frontend=$FrontendPort data=$data"
}
finally {
    foreach ($process in @($frontend,$backend)) {
        if ($null -ne $process -and -not $process.HasExited) { $process.Kill($true); $process.WaitForExit(10000) }
    }
    Remove-Item -LiteralPath $data -Recurse -Force -ErrorAction SilentlyContinue
}
