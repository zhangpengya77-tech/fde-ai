[CmdletBinding()]
param(
    [Parameter(Mandatory)] [string] $Root
)

$ErrorActionPreference = 'Stop'
$resolvedRoot = (Resolve-Path -LiteralPath $Root).Path
$violations = [System.Collections.Generic.List[string]]::new()
foreach ($file in Get-ChildItem -LiteralPath $resolvedRoot -Recurse -Force -File) {
    $relative = [IO.Path]::GetRelativePath($resolvedRoot, $file.FullName).Replace('\','/')
    $segments = $relative.Split('/')
    if ($relative.StartsWith('runtime/.venv/', [StringComparison]::OrdinalIgnoreCase)) {
        if (($segments -contains '__pycache__') -or $file.Extension -in @('.pyc','.pyo','.log')) {
            $violations.Add($relative)
        }
        continue
    }
    if ($segments | Where-Object { $_ -in @('.git','node_modules','data','runs','__pycache__','.pytest_cache') }) {
        $violations.Add($relative)
        continue
    }
    if ($file.Name -in @('launcher.log','npm-debug.log')) { $violations.Add($relative); continue }
    if ($file.Extension -in @('.pyc','.pyo','.log')) { $violations.Add($relative); continue }
    if ($file.Extension -eq '.pt' -and $relative -ne 'app/backend/yolo11n.pt') { $violations.Add($relative) }
}
if ($violations.Count) {
    throw "Forbidden payload paths: $($violations -join ', ')"
}
Write-Host "Payload verified: $resolvedRoot"
