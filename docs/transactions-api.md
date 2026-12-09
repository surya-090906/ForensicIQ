# Transactions API

The ledger is available at `/api/v1/cases/{id}/transactions` and sends
`Cache-Control: no-store`. Both methods require a demo bearer token and case
membership. Missing or invalid credentials return `401`, and non-members and
unknown cases receive `404`.

## POST

Investigators may submit receipts. Assigned reviewers receive `403`. Send
JSON up to 8 KiB with the fields shown below. `occurred_at` is optional and
accepts null or raw text. Strings are trimmed. Provider and reference each
have 1 to 100 characters, currency is three ASCII letters normalized to
uppercase, and direction is `debit` or `credit`. Amounts are integers from 1
through 1,000,000,000,000 in minor units. Unknown fields, invalid values, and
observations outside the case or missing from it receive `422`.

```json
{"provider":"Synthetic Pay","provider_reference":"receipt-1","amount_minor":1200,
 "currency":"INR","direction":"debit","observation_id":"<observation UUID>"}
```

A new provider and reference pair returns `201` with the canonical transaction.
If amount, currency, and direction all match the existing transaction, the
response is `200` with the canonical transaction and the source attached once.
A difference in any of those fields returns `409` with
`{"exception_id":"<exception UUID>"}`. The open `conflicting-duplicate` exception
names the differing fields in `detail` and preserves the canonical transaction
and its sources.

## GET

Investigators and assigned reviewers receive `200` with
`{"transactions":[],"open_exceptions":[]}`, with each array ordered by
`created_at`, then `id`. Each canonical transaction includes `sources`
ordered by `observation_id`, with `observation_id`, `evidence_id`, and
`locator` on each source, plus `source_count` on the transaction. Calculate
loss only from canonical transactions. Sources contribute provenance only.
