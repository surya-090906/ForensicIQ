# ForensicIQ

ForensicIQ is a Rust-first digital evidence review application. Its defining
workflow is to trace a finding to exact sources and see which conclusions need
another review when a source is corrected. See the [blueprint review and build
plan](docs/engineering-plan.md) for scope, research, and acceptance criteria.

## Model development

See [Kaggle and Hugging Face setup](docs/model-development.md) for credential
locations, the Kaggle GPU smoke notebook, and the Rust/Python split.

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
