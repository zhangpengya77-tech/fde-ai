[CmdletBinding()]
param([Parameter(Mandatory)][string]$Root)

$ErrorActionPreference = 'Stop'
$rootPath = (Resolve-Path -LiteralPath $Root).Path
$violations = [Collections.Generic.List[string]]::new()
foreach ($item in Get-ChildItem -LiteralPath $rootPath -Recurse -Force) {
    $relative = [IO.Path]::GetRelativePath($rootPath, $item.FullName).Replace('\','/')
    $parts = $relative.Split('/')
    if ($parts | Where-Object { $_ -in @('.git','.venv','node_modules','__pycache__','test','tests','runs','data') }) {
        $violations.Add($relative); continue
    }
    if (-not $item.PSIsContainer -and ($item.Extension -in @('.pyc','.pyo','.log','.dll','.pyd') -or $item.Name -match '^python(3|\d)')) {
        $violations.Add($relative)
    }
}
if ($violations.Count) { throw "Lite payload contains offline/development files: $($violations -join ', ')" }
$bytes = (Get-ChildItem -LiteralPath $rootPath -Recurse -File | Measure-Object Length -Sum).Sum
if ($bytes -gt 500MB) { throw "Lite payload exceeds 500MB: $bytes bytes" }
Write-Host "Lite payload verified: $bytes bytes"
