# Blueprint review and build plan

Reviewed: all 17 pages of *ForensicIQ Master Blueprint*, v1.0. The report
describes a proposed system. The official problem statement, rules on pre-event
work, investigator workflows, published dataset permissions, and target
hardware performance still need independent confirmation. The PDF remains
outside Git.

## Product and scope

The MVP must take one synthetic case from a structured upload to a source-linked
report. The demo should first show a receipt, a byte-identical copy, and a
separate statement; then use a corrected observation to show why a previously
reviewed claim needs review again. This tells a stronger story than a generic
graph or chatbot. A shared phone number or IP is a lead, and an exact hash
shows byte equality. Neither establishes who owns an identifier, whether the
contents are true, or whether two records have independent origins.

Pages 4–6 describe multiple products' worth of scope. Keep the evidence core
(FR-01–10) and the narrow claim/invalidation slice (FR-22–23) on the MVP's
critical path. Financial reconciliation (FR-11–13) follows once provenance
works. Prototype a snapshot comparison only after correction propagation works.
Move OCR, multimedia, victim and institution portals, grievance/legal workflows,
and production deployment behind that demo. Bank, government, and payment
workflows use synthetic fixtures during development.

## Technical findings

| Decision | Rationale and acceptance |
| --- | --- |
| Modular Rust service, SQLite, and a React client | One authoritative store and one API are enough for the demo. Turn on SQLite foreign keys on each connection; use non-null organization/case keys for dependent records. Authorize at query time before graph, search, or exports. Move to PostgreSQL when operating requirements justify it. |
| Private storage and explicit ingestion states | A filesystem rename and a SQL commit are separate operations. Write and hash bounded staged bytes first; publish with generated object keys, use recoverable pending states and verify on read before export. A retry should replay the original upload result; a deliberate second collection of the same bytes should retain a separate custody event. |
| Stable records and immutable revisions | An observation revision references an evidence ID, stable locator, and parser version. A claim revision records supporting and contradicting revisions, review decisions, and the actor. Old outputs stay reproducible; stale state applies to current use of superseded dependencies. |
| Typed dependency edges in the database | Begin with observation → link/claim → report edges. Fixed layers prevent cyclic dependencies at this stage. Commit a correction and transitive stale marks together; approval must recheck exact dependency versions under the same write transaction. Asynchronous jobs can notify reviewers but cannot be the correctness gate. |
| Treat ambiguity as data | Keep raw timestamp, source offset, and precision interval; show unknown offsets or overlapping intervals explicitly. Store entity, identifier, and observation separately. Count source independence only when verified lineage supports it. |
| Model is optional | Implement exact and full-text retrieval first. Benchmark Qwen3-4B against the deterministic workflow using synthetic cases and record valid JSON, citation support and p95 latency on the actual laptop. Only add an alternative model or fine-tuning if held-out errors warrant it. Models can draft suggestions; human reviewers and deterministic rules gate approvals. |
| Financial records use integer minor units | Match provider-scoped references plus amount, currency and direction. Keep holds separate from recovered money; model reversals as events. Review ambiguous matches and test transaction-level allocation conservation before showing recovery totals. |

## PR sequence

| Increment | Acceptance gate |
| --- | --- |
| 1. Rust API and case foundation | API starts locally, persists a case, returns it to the assigned investigator, and denies an unassigned reader. Formatting, lint and tests run in CI. |
| 2. Case UI and listing | React workspace creates and opens assigned cases; loading, empty, validation and access-denied states are visible. Calls go through the same server-side scope checks. |
| 3. Evidence passport and ingestion | Bounded CSV/JSON/TXT intake, original hash, custody events and locator-backed observations. Identical bytes and failed parses retain the correct provenance; storage errors cannot acknowledge a successful ingest. |
| 4. Investigation views | Typed exact lookup, source-linked graph and timeline, and basic findings. Shared identifiers do not auto-merge people; ambiguous times remain uncertain. |
| 5. Claim review and invalidation | Review a source-linked claim, correct its source, show stale claim/report and block approval until current sources are reviewed. Verify no affected version is overwritten and unrelated claims stay current. |
| 6. Reconciliation and evaluation | Duplicate receipts do not duplicate loss. Hold, refund and outstanding totals are separate. Run the same case in a deterministic offline demo. |
| 7. Optional model and snapshot comparison | Measure model improvement and latency on held-out cases; preserve deterministic fallback. A what-if exclusion cannot modify findings or originals. |

For pilot and production, require representative user feedback, isolated parsers,
identity and access controls, privacy/legal review, restore drills, and measured
performance. The blueprint's uptime, latency and accuracy numbers are targets.

## Evaluation design

Use one fixed synthetic demo and separate labeled cases for measurement, split by
case/source family before tuning. Score extraction by typed, normalized value
and locator; report precision, recall, and F1 for extraction and relationships.
Score only comparable timeline pairs and report coverage of those pairs.
Measure retrieval precision and recall at a fixed `k`, processing median/p95
by input type and size, and both source-link validity and semantic support.
Document failures, corpus version, hardware and denominators. Run an offline
baseline before attributing any improvement to a model.

## Research used

- [W3C PROV overview](https://www.w3.org/TR/prov-overview/): model entities,
  processing activities, agents, and derivations separately so provenance and
  revisions can be exchanged later.
- [SQLite foreign keys](https://www.sqlite.org/foreignkeys.html): enable checks
  per connection, use composite keys for scoped references, and index child keys
  used by provenance joins.
- [Axum request limits](https://docs.rs/axum/latest/axum/extract/struct.DefaultBodyLimit.html):
  set a small JSON route limit; later streaming upload code must count bytes or use
  a request limit that also applies to streaming bodies.
- [Timesketch](https://timesketch.org/): a reference for timeline import, search
  and analyzers; compare against observable product behavior before making
  competitive claims.
- [Plaso](https://plaso.readthedocs.io/en/latest/): existing parsers and CSV
  export make a later import adapter more practical than rebuilding forensic
  artifact coverage in Rust. Keep provenance back to the imported event and
  preserve the original export.
- [Qwen's model card](https://huggingface.co/Qwen/Qwen3-4B-Instruct-2507):
  this 4B Apache-licensed instruct checkpoint outputs no thinking blocks and is
  supported by local runtimes including llama.cpp. Published general benchmarks
  cannot establish citation support or memory use on the target laptop.
