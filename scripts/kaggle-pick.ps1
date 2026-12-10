# Reports which configured Kaggle tokens authenticate and which account each belongs to, so a
# notebook can be pushed from a working account. Reads .env; prints no secrets. The CLI cannot
# show queue depth, so check a pushed kernel with `kaggle kernels status <user>/<slug>`.
param([string]$Kaggle = "$env:TEMP\opencode\kaggle-venv\Scripts\kaggle.exe")
$envFile = Join-Path (Join-Path $PSScriptRoot '..') '.env'
$vars = @{}
Get-Content $envFile | ForEach-Object { if ($_ -match '^(KAGGLE_API_TOKEN\w*)=(.+)$') { $vars[$Matches[1]] = $Matches[2] } }
foreach ($name in $vars.Keys | Sort-Object) {
    $env:KAGGLE_API_TOKEN = $vars[$name]
    $rows = & $Kaggle kernels list --mine 2>&1
    if ($LASTEXITCODE -ne 0) { '{0,-20} unusable (auth or CLI error)' -f $name; continue }
    $owner = ($rows | Select-Object -Skip 2 -First 1) -split '/' | Select-Object -First 1
    '{0,-20} ok, account {1}' -f $name, $owner
}
Remove-Item Env:KAGGLE_API_TOKEN -ErrorAction SilentlyContinue