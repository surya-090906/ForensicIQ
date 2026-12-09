# Offline demo acceptance test

From the repository root, run:

```sh
cargo test -p forensiciq-api --test demo_flow
```

The test drives the Axum router in process with an in-memory SQLite database,
a temporary evidence directory, and the four committed fixtures in
`fixtures/synthetic/`. It starts no server, uses no network, and installs no
model provider.

- The receipt and its copy have matching hashes and separate custody events.
  The hash group leaves origin unverified.
- The shared phone and IP lead back to evidence without creating person nodes.
  Bank timestamps convert to UTC. Receipt and chat timestamps keep their
  unknown offsets and appear after known times.
- The receipt, its copy, and the bank statement attach to one canonical
  transaction. A conflicting amount opens a reconciliation exception.
- The distinct bank source clears the copies-only transaction gap. The
  single-source claim gap clears once the claim also cites the bank statement.
  The test seeds that citation because the API has no claim source-edit route.
- Refunds and holds reconcile in paise, and handover reports the same totals.
- A source correction makes an approved claim stale and blocks approval until
  revalidation. The evidence manifest and audit chain verify.
- Ask returns a cited deterministic fallback, and search finds the shared phone.

All inputs and results are synthetic. This scenario verifies API behavior and
does not measure extraction, retrieval, or model accuracy.
