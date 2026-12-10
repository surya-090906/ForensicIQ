[CmdletBinding()]
param([string]$Base = 'http://127.0.0.1:3000')

$ErrorActionPreference = 'Stop'
$title = 'Synthetic duplicate receipt (rich demo)'
$purpose = 'ForensicIQ rich demo seed v1 (fictional data)'
$caseId = $null
$step = 'Validate configuration'
$lock = $null
$locked = $false

function Invoke-SeedApi {
    param(
        [string]$StepName,
        [string]$Path,
        [string]$Method = 'Get',
        [hashtable]$Body,
        [string]$Token = $env:FORENSICIQ_INVESTIGATOR_TOKEN,
        [string]$File,
        [string]$IdempotencyKey
    )
    $script:step = $StepName
    $headers = @{ Authorization = "Bearer $Token" }
    $request = @{
        Uri = "$Base$Path"
        Method = $Method
        Headers = $headers
        UseBasicParsing = $true
        MaximumRedirection = 0
        TimeoutSec = 30
    }
    if ($File) {
        $headers['Idempotency-Key'] = $IdempotencyKey
        $request.InFile = $File
        $request.ContentType = if ($File.EndsWith('.csv')) { 'text/csv' } else { 'text/plain' }
    } elseif ($null -ne $Body) {
        $request.Body = ConvertTo-Json -InputObject $Body -Depth 8 -Compress
        $request.ContentType = 'application/json'
    }
    try {
        $response = Invoke-WebRequest @request
    } catch {
        $failure = $_
        $http = $failure.Exception.Response
        if ($null -eq $http) { throw }
        $detail = $failure.ErrorDetails.Message
        if ([string]::IsNullOrWhiteSpace($detail) -and $http -is [System.Net.HttpWebResponse]) {
            try {
                $stream = $http.GetResponseStream()
                if ($null -ne $stream) {
                    $reader = New-Object System.IO.StreamReader($stream)
                    try { $detail = $reader.ReadToEnd() } finally { $reader.Dispose() }
                }
            } catch {
                $detail = '<response body unavailable>'
            }
        }
        if ([string]::IsNullOrWhiteSpace($detail)) { $detail = '<empty response body>' }
        throw ('HTTP {0}: {1}' -f [int]$http.StatusCode, $detail)
    }
    if ($response.Content) { ConvertFrom-Json -InputObject $response.Content }
}

function Get-UniqueSeedRecord($Records, [string]$Label) {
    $matches = @($Records | Where-Object { $null -ne $_ })
    if ($matches.Count -gt 1) { throw "Multiple matches for $Label. Resolve the duplicate records before rerunning." }
    if ($matches.Count -eq 1) { $matches[0] }
}

function Get-ObservationId([string]$Filename, [string]$Locator) {
    $row = Get-UniqueSeedRecord ($evidence[$Filename].observations | Where-Object locator -eq $Locator) "$Filename $Locator"
    if (-not $row.id) { throw "Missing observation $Filename $Locator." }
    $row.id
}

try {
    $uri = [uri]$Base
    if (-not $uri.IsAbsoluteUri -or -not $uri.IsLoopback -or
        $uri.Scheme -notin @('http', 'https') -or $uri.AbsolutePath -ne '/' -or
        $uri.Query -or $uri.Fragment -or $uri.UserInfo) {
        throw 'Base must be a loopback HTTP or HTTPS origin.'
    }
    $Base = $uri.GetLeftPart([System.UriPartial]::Authority)
    $reviewerToken = $env:FORENSICIQ_REVIEWER_TOKEN
    $victimToken = $env:FORENSICIQ_VICTIM_TOKEN
    if (-not $env:FORENSICIQ_INVESTIGATOR_TOKEN -or -not $reviewerToken) {
        throw 'Set FORENSICIQ_INVESTIGATOR_TOKEN and FORENSICIQ_REVIEWER_TOKEN.'
    }
    $fixtureDir = Join-Path (Join-Path $PSScriptRoot '..') 'fixtures'
    $fixtureDir = Join-Path $fixtureDir 'synthetic'
    $filenames = 'receipt.csv', 'receipt-copy.csv', 'bank-statement.csv', 'chat-notes.txt'
    foreach ($filename in $filenames) {
        if (-not (Test-Path -LiteralPath (Join-Path $fixtureDir $filename) -PathType Leaf)) {
            throw "Missing fixture $filename."
        }
    }

    $step = 'Acquire local seed lock'
    $lock = New-Object System.Threading.Mutex($false, 'ForensicIQ.RichDemoSeed')
    try { $locked = $lock.WaitOne(0) } catch [System.Threading.AbandonedMutexException] { $locked = $true }
    if (-not $locked) { throw 'Another rich demo seed run is active.' }

    $reviewerCases = Invoke-SeedApi 'Check reviewer access' '/api/v1/cases' -Token $reviewerToken
    if ($victimToken) {
        $complaints = (Invoke-SeedApi 'Check victim access' '/api/v1/victim/complaints' -Token $victimToken).items
    }
    $cases = Invoke-SeedApi 'Find rich demo case' '/api/v1/cases'
    $case = Get-UniqueSeedRecord ($cases | Where-Object { $_.title -ceq $title -and $_.purpose -ceq $purpose }) $title
    if (-not $case) {
        $case = Invoke-SeedApi 'Create rich demo case' '/api/v1/cases' Post @{ title = $title; purpose = $purpose }
    }
    $caseId = $case.id
    $casePath = "/api/v1/cases/$caseId"
    $canReview = $caseId -in @($reviewerCases | ForEach-Object { $_.id })

    # A different key for each filename preserves both custody records for the copies.
    $evidence = @{}
    foreach ($filename in $filenames) {
        $file = (Get-Item -LiteralPath (Join-Path $fixtureDir $filename)).FullName
        $item = Invoke-SeedApi "Ingest $filename" "$casePath/evidence?filename=$filename" Post `
            -File $file -IdempotencyKey "rich-demo-v1-$caseId-$filename"
        $evidence[$filename] = Invoke-SeedApi "Read observations for $filename" "$casePath/evidence/$($item.id)"
    }
    $step = 'Resolve fixture observation IDs'
    $receipt = Get-ObservationId 'receipt.csv' 'row:2'
    $copy = Get-ObservationId 'receipt-copy.csv' 'row:2'
    $bank = Get-ObservationId 'bank-statement.csv' 'row:2'
    $refundRow = Get-ObservationId 'bank-statement.csv' 'row:3'
    $chat = Get-ObservationId 'chat-notes.txt' 'line:2'

    $claimSpecs = @(
        @{ proposition = 'The receipt records INR 75000 for UPI-DEMO-0001.'; kind = 'observation'; ids = @($receipt, $bank) }
        @{ proposition = 'The receipt displays the local time 10:15:00.'; kind = 'observation'; ids = @($receipt) }
        @{ proposition = 'The bank statement records a debit of INR 75000.'; kind = 'observation'; ids = @($bank) }
        @{ proposition = 'The shared documentation IP may warrant further review.'; kind = 'inference'; ids = @($bank, $chat) }
        @{ proposition = 'The copied receipt contains the payment reference UPI-DEMO-0001.'; kind = 'observation'; ids = @($copy) }
    )
    $claims = Invoke-SeedApi 'List claims' "$casePath/claims"
    $seedClaims = @(foreach ($spec in $claimSpecs) {
        $claim = Get-UniqueSeedRecord ($claims | Where-Object proposition -ceq $spec.proposition) $spec.proposition
        if (-not $claim) {
            $sources = @(foreach ($id in $spec.ids) { @{ observation_id = $id; role = 'supports' } })
            $claim = Invoke-SeedApi "Create claim: $($spec.proposition)" "$casePath/claims" Post @{
                proposition = $spec.proposition; kind = $spec.kind; sources = $sources
            }
        }
        $claim
    })
    $correctedSource = $seedClaims[1].sources | Where-Object observation_id -eq $receipt
    if ($correctedSource.revision -eq 0) {
        $null = Invoke-SeedApi 'Correct the receipt observation' "$casePath/observations/$receipt/corrections" Post @{
            content = 'Receipt records INR 75000 for UPI-DEMO-0001. Its local time is 2026-03-01 10:15:00 and the UTC offset is unknown.'
            reason = 'Clarify the currency, reference and unknown offset in the synthetic receipt.'
        }
    }
    $claims = Invoke-SeedApi 'Read claims after correction' "$casePath/claims"
    $paymentClaim = $claims | Where-Object id -eq $seedClaims[0].id
    if ($paymentClaim.status -eq 'stale') {
        $null = Invoke-SeedApi 'Revalidate the payment claim' "$casePath/claims/$($paymentClaim.id)/revalidate" Post @{
            reason = 'Checked the clarified receipt against the synthetic bank statement.'
        }
        $paymentClaim.status = 'draft'
    }
    if ($canReview) {
        $bankClaim = $claims | Where-Object id -eq $seedClaims[2].id
        foreach ($claim in @($paymentClaim, $bankClaim)) {
            if ($claim.status -eq 'draft') {
                $null = Invoke-SeedApi "Approve claim: $($claim.proposition)" "$casePath/claims/$($claim.id)/review" Post @{
                    decision = 'approve'; reason = 'Checked that the cited synthetic records support the wording.'
                } -Token $reviewerToken
            }
        }
    }

    # The two matching submissions attach to the same canonical debit.
    # Supplementary ledger rows are invented scenario entries.
    $transactionSpecs = @(
        @{ ref = 'UPI-DEMO-0001'; amount = 7500000; direction = 'debit'; observation = $receipt }
        @{ ref = 'UPI-DEMO-0001'; amount = 7500000; direction = 'debit'; observation = $copy }
        @{ ref = 'UPI-DEMO-0001-R'; amount = 1500000; direction = 'credit'; observation = $refundRow }
        @{ ref = 'DEMO-HELD-02'; amount = 3500000; direction = 'debit'; observation = $bank }
        @{ ref = 'DEMO-OPEN-03'; amount = 800000; direction = 'debit'; observation = $receipt }
        @{ ref = 'DEMO-OPEN-04'; amount = 125000; direction = 'debit'; observation = $copy }
    )
    $ledger = (Invoke-SeedApi 'List existing transactions' "$casePath/transactions").transactions
    $transactions = @{}
    foreach ($spec in $transactionSpecs) {
        $step = "Check transaction $($spec.ref)"
        $transaction = $transactions[$spec.ref]
        if (-not $transaction) {
            $transaction = Get-UniqueSeedRecord ($ledger | Where-Object {
                $_.provider -ceq 'Synthetic Pay' -and $_.provider_reference -ceq $spec.ref
            }) $spec.ref
        }
        if ($transaction -and ($transaction.amount_minor -ne $spec.amount -or
            $transaction.direction -ne $spec.direction -or $transaction.currency -ne 'INR')) {
            throw "Existing transaction $($spec.ref) differs from the seed."
        }
        if (-not $transaction -or $spec.observation -notin @($transaction.sources | ForEach-Object { $_.observation_id })) {
            $transaction = Invoke-SeedApi "Attach transaction source for $($spec.ref)" "$casePath/transactions" Post @{
                provider = 'Synthetic Pay'; provider_reference = $spec.ref; currency = 'INR'
                amount_minor = $spec.amount; direction = $spec.direction; observation_id = $spec.observation
            }
        }
        $transactions[$spec.ref] = $transaction
    }
    $recovery = Invoke-SeedApi 'Read existing recovery allocations' "$casePath/recovery"
    $recoverySpecs = @(
        @{ ref = 'UPI-DEMO-0001'; kind = 'refund'; amount = 1500000; field = 'refunded_minor'; note = 'Synthetic refund confirmed.' }
        @{ ref = 'DEMO-HELD-02'; kind = 'hold'; amount = 2500000; field = 'held_minor'; note = 'Synthetic hold remains active.' }
    )
    foreach ($spec in $recoverySpecs) {
        $id = $transactions[$spec.ref].id
        $row = $recovery.transactions | Where-Object transaction_id -eq $id
        $field = $spec.field
        $step = "Check recovery allocation for $($spec.ref)"
        if ($null -eq $row) { throw "Missing recovery row for $($spec.ref)." }
        if ($row.$field -eq $spec.amount) { continue }
        if ($row.$field -ne 0) { throw "Existing recovery allocation for $($spec.ref) differs from the seed." }
        $null = Invoke-SeedApi "Record $($spec.kind) for $($spec.ref)" "$casePath/transactions/$id/recovery" Post @{
            kind = $spec.kind; amount_minor = $spec.amount; reference_note = $spec.note
        }
    }

    $future = [DateTime]::UtcNow.AddDays(7).ToString('yyyy-MM-ddTHH:mm:ssZ', [Globalization.CultureInfo]::InvariantCulture)
    $tasks = (Invoke-SeedApi 'List tasks' "$casePath/tasks").items
    $taskSpecs = @(
        @{ data = @{ title = 'Confirm receipt and copy hashes'; detail = 'Priority: normal.' }; action = 'complete' }
        @{ data = @{ title = 'Request a third copy'; detail = 'Priority: low. Superseded by the custody comparison.' }; action = 'cancel' }
        @{ data = @{ title = 'Check the active hold'; detail = 'Priority: high. Confirm that the hold is still active.'; due_at = '2000-01-01T00:00:00Z'; assignee_id = 'demo-investigator' } }
        @{ data = @{ title = 'Review the corrected receipt time'; detail = 'Priority: normal. Confirm the local time and offset.'; due_at = $future; assignee_id = 'demo-reviewer' } }
        @{ data = @{ title = 'Identify an independent receipt source'; detail = 'Priority: low. Record provenance for the next handover.' } }
    )
    foreach ($spec in $taskSpecs) {
        $task = Get-UniqueSeedRecord ($tasks | Where-Object title -ceq $spec.data.title) $spec.data.title
        if (-not $task) {
            $task = Invoke-SeedApi "Create task: $($spec.data.title)" "$casePath/tasks" Post $spec.data
        }
        if ($spec.action -and $task.status -eq 'open') {
            $null = Invoke-SeedApi "$($spec.action) task: $($task.title)" "$casePath/tasks/$($task.id)/$($spec.action)" Post
        }
    }

    $requests = (Invoke-SeedApi 'List institution requests' "$casePath/requests").items
    $requestSpecs = @(
        @{ name = 'Lattice Lantern Bank (fictional)'; kind = 'bank'; scope = 'Synthetic settlement record for UPI-DEMO-0001.' }
        @{ name = 'Paper Kestrel Platform (fictional)'; kind = 'platform'; scope = 'Synthetic metadata for the payment link in the chat notes.' }
    )
    foreach ($spec in $requestSpecs) {
        $request = Get-UniqueSeedRecord ($requests | Where-Object recipient_name -ceq $spec.name) $spec.name
        if (-not $request) {
            $request = Invoke-SeedApi "Draft request: $($spec.name)" "$casePath/requests" Post @{
                recipient_kind = $spec.kind; recipient_name = $spec.name
                purpose = 'Demonstrate fictional evidence follow-up.'; scope = $spec.scope
                legal_authority = 'Synthetic training scenario for the local mock adapter.'; due_at = $future
            }
        }
        $requestPath = "$casePath/requests/$($request.id)"
        if ($request.status -eq 'draft') {
            $null = Invoke-SeedApi "Submit request: $($spec.name)" "$requestPath/submit" Post
            $request.status = 'pending_approval'
        }
        if ($request.status -eq 'pending_approval' -and $canReview) {
            $null = Invoke-SeedApi "Approve request: $($spec.name)" "$requestPath/decision" Post @{
                decision = 'approve'; reason = 'Reviewed the fictional recipient and scope for the local mock exercise.'
            } -Token $reviewerToken
            $request.status = 'approved'
        }
        if ($request.status -eq 'approved') {
            $null = Invoke-SeedApi "Mock-send request: $($spec.name)" "$requestPath/mock-send" Post
        }
    }

    $complaintCount = 0
    if ($victimToken) {
        $complaintPath = '/api/v1/victim/complaints'
        $summary = "Synthetic training complaint for demo $caseId. Invented complainant Nila Venn reports a duplicated payment receipt."
        $complaint = Get-UniqueSeedRecord ($complaints | Where-Object summary -ceq $summary) 'synthetic victim complaint'
        if (-not $complaint) {
            $complaint = Invoke-SeedApi 'Draft victim complaint' $complaintPath Post @{
                language = 'en'; summary = $summary; incident_at_text = '2026-03-01 10:15 local time'
                amount_minor = 7500000; currency = 'INR'
            } -Token $victimToken
        }
        if ($complaint.status -eq 'draft') {
            $null = Invoke-SeedApi 'Submit victim complaint' "$complaintPath/$($complaint.id)/submit" Post @{} -Token $victimToken
        }
        $complaintCount = 1
    }

    $receiptEvidenceId = $evidence['receipt.csv'].id
    $after = 0
    $hasDraft = $false
    do {
        $auditPage = Invoke-SeedApi 'Check certificate draft history' "$casePath/audit?after=$after&limit=200"
        $hasDraft = @($auditPage.events | Where-Object {
            $_.action -eq 'certificate.draft_generated' -and $_.target_id -eq $receiptEvidenceId
        }).Count -gt 0
        $after = $auditPage.next_after
    } while (-not $hasDraft -and $null -ne $after)
    if (-not $hasDraft) {
        $null = Invoke-SeedApi 'Generate receipt certificate draft' "$casePath/evidence/$receiptEvidenceId/certificate-draft" Post
    }
    $null = Invoke-SeedApi 'Preview exclusion of the receipt copy' "$casePath/what-if" Post @{
        exclude_evidence_ids = @($evidence['receipt-copy.csv'].id); exclude_observation_ids = @()
    }
    $authenticity = Invoke-SeedApi 'Read unresolved authenticity checks' "$casePath/authenticity"
    $manifest = Invoke-SeedApi 'Verify evidence manifest' "$casePath/manifest"
    $handover = Invoke-SeedApi 'Read handover snapshot' "$casePath/handover"
    $audit = Invoke-SeedApi 'Verify audit trail' "$casePath/audit/verify"
    $step = 'Check manifest and audit integrity'
    if (-not $audit.valid -or -not $manifest.all_verified) {
        throw 'The manifest or audit trail failed integrity verification.'
    }
    $requestItems = (Invoke-SeedApi 'Read final institution request counts' "$casePath/requests").items
    $mockSent = @($requestItems | Where-Object status -eq 'sent_mock').Count
    $totals = $handover.recovery.INR
    if (-not $canReview) {
        Write-Warning 'Reviewer is not assigned to this case. Rerun after assignment to approve claims and mock-send pending requests.'
    }
    "Case ID: $caseId"
    "Evidence: $($manifest.items.Count). Unresolved authenticity checks: $(@($authenticity.items | Where-Object status -eq 'unresolved').Count)."
    "Claims: $($handover.claims.draft) draft, $($handover.claims.approved) approved, $($handover.claims.stale) stale."
    "Transactions: $($transactions.Count). Tasks: $($taskSpecs.Count). Requests: $($requestItems.Count) ($mockSent mock-sent). Victim complaints: $complaintCount."
    "INR minor units: $($totals.refunded_minor) refunded, $($totals.held_minor) held, $($totals.outstanding_minor) outstanding, $($totals.unaccounted_minor) unaccounted."
    "Audit events: $($audit.events)."
} catch {
    [Console]::Error.WriteLine(('Failed at {0}: {1}' -f $step, $_.Exception.Message))
    if ($caseId) { [Console]::Error.WriteLine("Case ID: $caseId") }
    exit 1
} finally {
    if ($locked) { $lock.ReleaseMutex() }
    if ($null -ne $lock) { $lock.Dispose() }
}
exit 0
