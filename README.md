# ForensicIQ

ForensicIQ is a Rust-first digital evidence review application. Its defining
workflow is to trace a finding to exact sources and see which conclusions need
another review when a source is corrected. See the [blueprint review and build
plan](docs/engineering-plan.md) for scope, research, and acceptance criteria.

## What is in the application

Everything below is implemented against synthetic data and covered by tests and CI
(including a smoke job that starts the real server). Each area has a short API
document in `docs/`.

| Area | What it does | Docs |
| --- | --- | --- |
| Evidence passport | Original bytes, SHA-256, custody events, locator-backed observations | `docs/engineering-plan.md` |
| Investigation | Typed identifier lookup, source-linked graph, timeline that keeps unknown offsets unknown, findings, case search | `docs/investigation-api.md`, `docs/search-api.md`, `docs/timeline-semantics.md` |
| Claims and review | Source-linked claims, corrections that mark dependents stale, reviewer approval gate, revalidation | `docs/claims-api.md` |
| Money | Canonical transactions (duplicate receipts do not duplicate loss), recovery tracker with hold kept separate from refund | `docs/transactions-api.md`, `docs/recovery-api.md` |
| Trust | Hash-chained audit trail, verified manifest and section 63 draft, independence and gap rules, authenticity review, read-only what-if | `docs/audit-trail.md`, `docs/manifest-certificate.md`, `docs/independence-gaps-api.md`, `docs/authenticity-api.md`, `docs/what-if-api.md` |
| Operations | Tasks with deadlines, handover package, institution requests (simulated sending only) | `docs/tasks-handover-api.md`, `docs/institution-requests-api.md` |
| Victim portal | Guided complaint intake, reviewer-approved updates; points to 1930 and cybercrime.gov.in and never files official reports | `docs/victim-portal-api.md` |
| Assistant | Optional model drafts (local or opt-in hosted for synthetic data) with deterministic fallback; multilingual UI (8 languages, translations need native review) and browser voice input | `docs/model-adapter.md` |

Run the offline acceptance story with
`cargo test -p forensiciq-api --test demo_flow` or seed a running API with
`scripts/demo.ps1` (see `docs/demo.md`). Planned work and the research behind it are
in `docs/feature-roadmap.md`.

Limits: demo bearer tokens are not production identity, results on synthetic data are
not accuracy metrics, and nothing here is legal advice or a court-admissibility
certification.

## Model development

See [Kaggle and Hugging Face setup](docs/model-development.md) for credential
locations, the Kaggle GPU smoke notebook, and the Rust/Python split.

Case questions use deterministic retrieval by default. Set
`FORENSICIQ_MODEL_PROVIDER=local` and point `FORENSICIQ_LOCAL_MODEL_URL` at the
loopback llama.cpp API base, including `/v1`, to enable drafts. For synthetic cases,
`FORENSICIQ_MODEL_PROVIDER=groq` requires `FORENSICIQ_HOSTED_MODEL_OPT_IN=synthetic-only`
and `GROQ_API_KEY`. `GROQ_MODEL` defaults to `openai/gpt-oss-20b`.

## Run the synthetic demo API

Install [Rust through rustup](https://rustup.rs/); the repository pins the toolchain.
On Windows, Rust's MSVC target also needs the Visual Studio C++ build tools.
From PowerShell in the repository:

```powershell
function New-DemoToken {
    $bytes = New-Object byte[] 32
    $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
    try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
    [BitConverter]::ToString($bytes).Replace('-', '')
}

$env:FORENSICIQ_INVESTIGATOR_TOKEN = New-DemoToken
$env:FORENSICIQ_REVIEWER_TOKEN = New-DemoToken
$api = Start-Job -ArgumentList (Get-Location).Path -ScriptBlock {
    param($repository)
    Set-Location -LiteralPath $repository
    cargo run --locked -p forensiciq-api
}
```

Use `Receive-Job $api -Keep` to see when the server is listening on
`127.0.0.1:3000`. SQLite persists under `data/`. Run the test request in the
same PowerShell session and stop the server with `Stop-Job $api`.

```powershell
$headers = @{ Authorization = "Bearer $env:FORENSICIQ_INVESTIGATOR_TOKEN" }
$case = Invoke-RestMethod http://127.0.0.1:3000/api/v1/cases -Method Post `
    -Headers $headers -ContentType application/json `
    -Body '{"title":"Synthetic receipt review","purpose":"Verify a fictional receipt"}'
Invoke-RestMethod http://127.0.0.1:3000/api/v1/cases -Headers $headers
Invoke-RestMethod "http://127.0.0.1:3000/api/v1/cases/$($case.id)" -Headers $headers
```

The investigator can create, list, and read assigned cases. The second demo identity
cannot create cases or read unassigned cases, and receives an empty assigned list.
This build is for synthetic data only; its local bearer credentials are a development
stand-in for user accounts.

## Ingest synthetic evidence

With the API running, upload a small CSV, JSON, or TXT file to an assigned case.
Files are capped at 2 MiB:

```powershell
$headers = @{
    Authorization = "Bearer $env:FORENSICIQ_INVESTIGATOR_TOKEN"
    'Idempotency-Key' = 'demo-collection-1'
}
$body = "alpha`nbeta`ngamma`n"
$evidence = Invoke-RestMethod "http://127.0.0.1:3000/api/v1/cases/$($case.id)/evidence?filename=synthetic-notes.txt" `
    -Method Post -Headers $headers -ContentType text/plain -Body $body
$evidence | Format-List
Invoke-RestMethod "http://127.0.0.1:3000/api/v1/cases/$($case.id)/evidence" -Headers $headers
Invoke-RestMethod "http://127.0.0.1:3000/api/v1/cases/$($case.id)/evidence/$($evidence.id)" -Headers $headers
```

Each ingest stores a byte-identical copy, the SHA-256 of the original bytes, a
`collected` custody event, and locator-backed observations (`row:N` for CSV, `$` or
`$[N]` for JSON, `line:N` for TXT). A parse failure still records the original hash
and custody event with `parse_status: failed` and no observations. Replaying an
upload with the same `Idempotency-Key` returns the first result, while a new key
with identical bytes creates a separate evidence item and custody event.

Originals are written under `data/evidence` or `FORENSICIQ_EVIDENCE_DIR`; both stay
outside Git. The reviewer identity can read evidence for assigned cases but cannot
ingest it. Use synthetic files only.

## Investigation views

Each ingest also extracts typed identifiers (email, phone, IPv4, URL) with the
source locator. Read-only routes, scoped to the case like the evidence routes, are
specified in `docs/investigation-api.md`:

- `GET /api/v1/cases/{id}/identifiers?kind=&value=` exact typed lookup
- `GET /api/v1/cases/{id}/graph` evidence and identifier nodes with source-linked edges
- `GET /api/v1/cases/{id}/timeline` events; an offset-less time stays unknown
  (`utc: null`, see `docs/timeline-semantics.md`)
- `GET /api/v1/cases/{id}/findings` rule output with limitations and review status

A shared identifier is a lead, not proof of common ownership; people are never
merged automatically. The workspace shows these as Lookup, Graph, Timeline and
Findings tabs for the selected case.
## Run the case workspace

Start the Rust demo API as above. With Node.js 24 and npm, open another terminal
in the repository and run:

```powershell
Set-Location apps/web
npm ci
npm run dev
```

Open the local URL printed by Vite. Vite proxies `/api` to `http://127.0.0.1:3000`.
Paste `$env:FORENSICIQ_INVESTIGATOR_TOKEN` from the API terminal into the workspace;
it stays in memory until disconnect or reload. Create fictional cases and select an
assigned case to inspect its purpose, creation date, and ID. The reviewer token sees
only cases assigned to that identity and cannot create cases.

For local client checks, run `npm run typecheck` and `npm run build` from `apps/web`.
The production build writes to `apps/web/dist`. Serve it from the same origin as
the API and route `/api` to the Rust service.

## Contributing

Make each reviewable increment on a feature branch from current `main`. Open a
PR describing the behavior and checks, then squash-merge after CI passes. Use
separate PRs for independent workstreams. Commit lockfiles and small synthetic
fixtures. Keep original evidence, databases, secrets, model weights, real
datasets, and build output out of Git. PRs provide review and traceability;
excluding large artifacts is what keeps the repository small.

```text
cargo fmt --all -- --check
cargo clippy --workspace --all-targets --locked -- -D warnings
cargo test --workspace --locked
npm --prefix apps/web run typecheck
npm --prefix apps/web run build
```
