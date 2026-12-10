<div align="center">

# ForensicIQ

**A source-linked digital evidence workspace for fraud and financial investigation.**
Trace every finding to its exact source, and see which conclusions need another look the moment a source is corrected.

[![CI](https://github.com/surya-090906/ForensicIQ/actions/workflows/ci.yml/badge.svg)](https://github.com/surya-090906/ForensicIQ/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-2A44D4.svg)](LICENSE)
![Rust](https://img.shields.io/badge/Rust-2024-1C2330?logo=rust)
![React](https://img.shields.io/badge/React-19-2A44D4?logo=react&logoColor=white)
![SQLite](https://img.shields.io/badge/SQLite-WAL-1C2330?logo=sqlite)
![Data](https://img.shields.io/badge/data-synthetic%20only-B7791F)

[Overview](#overview) · [Architecture](#system-architecture) · [Design](#system-design) · [Workflow](#end-to-end-workflow) · [Quick start](#quick-start) · [Demo mode](#demo-mode) · [Testing](#testing-and-ci) · [License](#license)

</div>

---

## Overview

ForensicIQ is a Rust-first modular monolith with a React workspace. It keeps an authoritative case store, an **evidence passport** (original bytes, SHA-256, custody events, locator-backed observations), and a review workflow in which a correction to one source marks every dependent claim stale until a human revalidates it.

The product is built around a few rules that the code enforces rather than merely documents:

| Principle | What the system does |
| --- | --- |
| A shared identifier is a **lead** | Two records sharing a phone or IP are flagged, never merged into one person. |
| **Unknown stays unknown** | A timestamp without an offset keeps `utc: null`; it is never ordered against known times. |
| The model **drafts**, humans and rules **decide** | The optional model adapter produces cited drafts with a deterministic fallback; approval needs a reviewer. |
| **Hold is not recovery** | Held funds stay outstanding; only refunds count as recovered. |
| Identical bytes are **not independent evidence** | Byte-identical copies are one record with two custody events. |
| Nothing is filed for you | Institution requests are simulated; victims are pointed to **1930** and **cybercrime.gov.in**. |

> **Scope:** synthetic demonstration data only. Demo bearer tokens are not production identity, results are not accuracy metrics, and nothing here is legal advice or a court-admissibility certification. Section 63 BSA output is a drafting aid, never an issued certificate.

## Feature map

| Area | What it does | Docs |
| --- | --- | --- |
| Evidence passport | Original bytes, SHA-256, custody events, locator-backed observations | `docs/engineering-plan.md` |
| Investigation | Typed lookup, tiered matches, source-linked graph, timeline with unknown offsets, findings, case search | `docs/investigation-api.md`, `docs/matches-api.md`, `docs/search-api.md`, `docs/timeline-semantics.md` |
| Claims and review | Source-linked claims, corrections that stale dependents, reviewer gate, revalidation | `docs/claims-api.md` |
| Money | Canonical transactions (a duplicate receipt does not duplicate loss), recovery tracker | `docs/transactions-api.md`, `docs/recovery-api.md` |
| Trust | Hash-chained audit trail, verified manifest, independence and gap rules, authenticity review, read-only what-if | `docs/audit-trail.md`, `docs/manifest-certificate.md`, `docs/independence-gaps-api.md`, `docs/authenticity-api.md`, `docs/what-if-api.md` |
| Operations | Tasks with deadlines, handover package, institution requests (mock send) | `docs/tasks-handover-api.md`, `docs/institution-requests-api.md` |
| Victim portal | Guided complaint intake; reviewer-approved updates only | `docs/victim-portal-api.md` |
| Assistant | Cited drafts from a local or opt-in hosted model, deterministic fallback; 8-language UI and browser voice | `docs/model-adapter.md` |
| Dashboard | Interactive report: KPI cards, cross-filtering charts, drill-down, CSV export, print view | `apps/web/src/dashboard` |

## System architecture

```mermaid
flowchart LR
  subgraph Client["Browser: React 19 + Vite + TypeScript"]
    UI["Workspace views (lazy-loaded)"]
    LAND["Landing + sign-in"]
    I18N["i18n x8 + voice (Web Speech API)"]
  end

  subgraph API["Rust API: axum 0.8, tokio"]
    AUTH["Actor extractor: Investigator, Reviewer, Victim"]
    CORE["Domain modules: evidence, claims, corrections, transactions, recovery, audit, tasks, requests, complaints"]
    VIEW["Read models: timeline, graph, findings, gaps, search"]
    ASK["Ask / model adapter"]
  end

  subgraph Store["Authoritative store"]
    DB[("SQLite via sqlx: 14 migrations, FK on, append-only audit triggers")]
    FS[("Evidence store: staged write + rename")]
  end

  subgraph Optional["Optional, never required for correctness"]
    LOCAL["Local llama.cpp (loopback only)"]
    GROQ["Groq (synthetic-only opt-in)"]
  end

  UI -- "/api/v1 bearer" --> AUTH
  AUTH --> CORE
  AUTH --> VIEW
  CORE --> DB
  CORE --> FS
  VIEW --> DB
  CORE --> ASK
  ASK -. "cited draft" .-> LOCAL
  ASK -. "cited draft" .-> GROQ
```

**Why this shape.** One authoritative store and one API are enough for the demo; authorization is applied at query time before any graph, search or export; and the model sits beside the system rather than inside the correctness path. See [`docs/engineering-plan.md`](docs/engineering-plan.md) for the decision log.

### Technology

| Layer | Choice | Notes |
| --- | --- | --- |
| API | Rust 2024, axum 0.8, tokio, serde | Pinned toolchain via `rust-toolchain.toml` |
| Storage | SQLite through sqlx, foreign keys on every connection | `BEGIN IMMEDIATE` for race-safe writes |
| Integrity | `sha2` hashes, hash-chained audit events | DB triggers abort `UPDATE` and `DELETE` on audit rows |
| Client | React 19, Vite, TypeScript, hand-written hash router | No UI library; lazy-loaded views, hand-drawn SVG charts |
| Optional model | Qwen3-4B (QLoRA experiment) or Groq `openai/gpt-oss-20b` | Redirects, proxies and retries off; 20 s timeout; capped response |
| Quality | clippy `-D warnings`, `cargo test`, node tests, Playwright | CI runs rust, web, smoke and e2e jobs |

## System design

### Data model

```mermaid
erDiagram
  CASE ||--o{ CASE_MEMBER : assigns
  CASE ||--o{ EVIDENCE : contains
  EVIDENCE ||--o{ CUSTODY_EVENT : records
  EVIDENCE ||--o{ OBSERVATION : "locator-backed"
  OBSERVATION ||--o{ OBSERVATION_REVISION : immutable
  OBSERVATION ||--o{ IDENTIFIER : extracted
  CASE ||--o{ CLAIM : proposes
  CLAIM ||--o{ CLAIM_SOURCE : "cites revision"
  CLAIM ||--o{ CLAIM_REVIEW : "decided by"
  CASE ||--o{ TRANSACTION : canonical
  TRANSACTION ||--o{ RECOVERY_EVENT : "refund, hold, outstanding"
  CASE ||--o{ AUDIT_EVENT : "hash-chained"
  CASE ||--o{ TASK : tracks
  CASE ||--o{ EVIDENCE_REQUEST : "mock send"
  CASE ||--o{ COMPLAINT : "victim intake"
```

Design commitments that follow from the model:

- **Composite same-case foreign keys** keep every dependent row inside its own organization and case.
- **Immutable revisions.** A correction adds a revision; old outputs stay reproducible, and claims citing a superseded revision turn *stale*.
- **Integer minor units** for all money. Allocation conservation is tested before totals are shown.
- **Deny-by-default roles.** Investigator, Reviewer (assigned cases only) and an optional Victim actor. Non-members get `404`, not `403`, so existence is not leaked.
- **Idempotent ingest.** Replaying an `Idempotency-Key` returns the original result; the same key with different bytes is a `409`.

### Claim lifecycle

```mermaid
stateDiagram-v2
  [*] --> Draft: investigator cites observations
  Draft --> Approved: assigned reviewer approves
  Draft --> Rejected: reviewer rejects
  Approved --> Stale: a cited source is corrected
  Draft --> Stale: a cited source is corrected
  Stale --> Draft: revalidated against the new revision
```

Approval re-checks the exact dependency versions inside the same write transaction, so a reviewer can never approve a claim whose source changed a moment earlier.

## End-to-end workflow

```mermaid
sequenceDiagram
  autonumber
  actor Inv as Investigator
  participant W as Web workspace
  participant A as Rust API
  participant S as SQLite + evidence store
  actor Rev as Reviewer

  Inv->>W: Upload receipt, copy, statement, chat note
  W->>A: POST /cases/{id}/evidence (Idempotency-Key)
  A->>S: Stage bytes, hash, publish, write custody event
  A-->>W: Evidence passport, observations, identifiers
  W->>A: GET graph, timeline, findings
  A-->>W: Leads only (shared identifiers, unknown offsets)
  Inv->>W: Draft a claim citing observations
  Rev->>W: Review and approve
  Inv->>W: Correct a source observation
  A->>S: New revision and stale marks (one transaction)
  A-->>W: Dependent claims show Stale
  Rev->>W: Revalidate, then approve
  W->>A: Manifest and section 63 DRAFT
  A->>S: Hash-chained audit events
```

## Quick start

> Windows machines without the MSVC C++ build tools can build the API in Docker; see *Run without MSVC* below.

```powershell
# 1. API (synthetic demo, loopback only). Tokens must be two different 64-char hex strings.
$env:FORENSICIQ_INVESTIGATOR_TOKEN = '<64 hex chars>'
$env:FORENSICIQ_REVIEWER_TOKEN     = '<a different 64 hex chars>'
cargo run --locked -p forensiciq-api          # http://127.0.0.1:3000

# 2. Web workspace
cd apps/web
npm ci
npm run dev                                   # Vite proxies /api to the API
```

Open the printed URL. A plain `/` shows the landing page; `/#/` opens the workspace. The developer guide below walks through token generation and each step.

### Run without MSVC (Docker)

```powershell
docker run -d --name fiq-api -p 127.0.0.1:3000:3001 -v "${PWD}:/src" -w /src `
  -e FORENSICIQ_INVESTIGATOR_TOKEN=<hex> -e FORENSICIQ_REVIEWER_TOKEN=<hex> `
  rust:1.97.1 bash -c "apt-get update -qq && apt-get install -y -qq socat && cargo build --release --locked && (socat TCP-LISTEN:3001,fork,bind=0.0.0.0 TCP:127.0.0.1:3000 &) && exec target/release/forensiciq-api"
```

### Demo mode

Setting `FORENSICIQ_DEMO_MODE=1` (off by default, synthetic data only) lets the sign-in page offer **Use demo account** and lets the dashboard **Play full demo**, which builds several fully populated synthetic cases so every feature has data. Without it, `scripts/seed-rich.ps1` seeds one rich case against a running API (see `docs/demo.md`).

## Testing and CI

```mermaid
flowchart LR
  PR["Pull request"] --> R["rust: fmt, clippy -D warnings, test"]
  PR --> W["web: typecheck, build, node tests"]
  PR --> S["smoke: real binary + demo script"]
  PR --> E["e2e: Playwright vs real server"]
  R --> M["squash merge to main"]
  W --> M
  S --> M
  E --> M
```

```text
cargo fmt --all -- --check
cargo clippy --workspace --all-targets --locked -- -D warnings
cargo test --workspace --locked
npm --prefix apps/web run typecheck
npm --prefix apps/web run build
npm --prefix apps/web test
```

`cargo test -p forensiciq-api --test demo_flow` replays the whole acceptance story offline on the synthetic fixtures: ingest, correction, stale claim, blocked approval and revalidation.

## Model development

Case questions use deterministic retrieval by default. Set `FORENSICIQ_MODEL_PROVIDER=local` and point `FORENSICIQ_LOCAL_MODEL_URL` at the loopback llama.cpp API base (including `/v1`), or use `FORENSICIQ_MODEL_PROVIDER=groq`, which requires `FORENSICIQ_HOSTED_MODEL_OPT_IN=synthetic-only` and `GROQ_API_KEY` (`GROQ_MODEL` defaults to `openai/gpt-oss-20b`). Training notebooks and the dataset generator live in `training/` and `crates/training-data`; see [`docs/model-development.md`](docs/model-development.md). Weights, datasets and credentials never go into Git.

## Repository layout

```text
crates/api            Rust API: routes, domain modules, migrations, integration tests
crates/training-data  deterministic synthetic dataset generator
apps/web              React workspace, landing, dashboard, Playwright e2e
fixtures/synthetic    receipt, byte-identical copy, statement, chat note
scripts               demo.ps1, seed-rich.ps1, kaggle-pick.ps1
training/notebooks    Kaggle smoke and LoRA notebooks
docs                  API contracts, design decisions, roadmap
```

## Roadmap and limits

Planned and open work is tracked honestly in [`docs/feature-roadmap.md`](docs/feature-roadmap.md): native-speaker review of the seven non-English languages, legal and domain review of section 63 and playbook wording, production identity, PostgreSQL, signed audit checkpoints, audio intake, and accuracy metrics on a reviewed evaluation set.

## License

Released under the [MIT License](LICENSE). Copyright (c) 2026 Surya Narayanan R.

---

# Developer guide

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

With the API running, upload a small CSV, TSV, JSON, TXT, LOG, Markdown, or text-layer PDF file to an assigned case.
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
