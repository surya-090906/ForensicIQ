# Seeds the synthetic demo case. Needs the API running and the investigator token in the
# environment (see README). Synthetic data only.
param([string]$Base = 'http://127.0.0.1:3000')
$ErrorActionPreference = 'Stop'
$h = @{ Authorization = "Bearer $env:FORENSICIQ_INVESTIGATOR_TOKEN" }
$case = Invoke-RestMethod "$Base/api/v1/cases" -Method Post -Headers $h -ContentType application/json `
    -Body (@{ title = 'Synthetic duplicate receipt'; purpose = 'Demo of the evidence workflow' } | ConvertTo-Json)
$dir = Join-Path (Join-Path $PSScriptRoot '..') 'fixtures/synthetic'
foreach ($f in 'receipt.csv', 'receipt-copy.csv', 'bank-statement.csv', 'chat-notes.txt') {
    $type = if ($f.EndsWith('.csv')) { 'text/csv' } else { 'text/plain' }
    $e = Invoke-RestMethod "$Base/api/v1/cases/$($case.id)/evidence?filename=$f" -Method Post -Headers $h `
        -ContentType $type -InFile (Join-Path $dir $f)
    '{0,-20} sha256={1}' -f $f, $e.sha256
}
foreach ($view in 'findings', 'timeline') {
    "`n== $view"
    Invoke-RestMethod "$Base/api/v1/cases/$($case.id)/$view" -Headers $h | ConvertTo-Json -Depth 6
}
"`nCase id: $($case.id)"
