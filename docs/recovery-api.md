# Recovery API

Both routes require a demo bearer token and case membership and send
`Cache-Control: no-store`. Missing or invalid credentials receive `401`.
Unknown cases and non-members receive `404`.

## Record an event

`POST /api/v1/cases/{id}/transactions/{transaction_id}/recovery`

Investigators may send JSON up to 8 KiB. Assigned reviewers receive `403`.
Unknown transactions receive `404`. Send `kind` and a positive integer
`amount_minor`, optionally with `reference_note`. A `reversal` also requires
`reverses_event_id`. Currency comes from the transaction. A successful write
returns `201` with the event, including its ID, currency, actor and timestamp.

Kinds are `refund`, `hold`, `release` and `reversal`. Only debits have
recoverable loss. Refunds plus active holds must fit within loss, and releases
must fit within the active hold. A reversal cancels the exact amount and effect
of one unreversed refund, hold, or release on the same transaction. It preserves
the original event. Invalid allocations receive `422` with an `error` message.
Unknown JSON fields receive `422`.

## Read recovery totals

`GET /api/v1/cases/{id}/recovery` returns `200` for investigators and assigned
reviewers. The response contains `transactions`, ordered by creation time then
ID, and `totals_by_currency`, keyed by currency code. Transaction rows include
`transaction_id` and `currency`. Both levels give `loss_minor`,
`refunded_minor`, `held_minor`, `outstanding_minor` and `unaccounted_minor`.
Credits have zero loss. Outstanding is loss minus confirmed refunds.
Unaccounted is outstanding minus active holds. A loss of 75000 with 15000
refunded and 25000 held leaves 60000 outstanding and 35000 unaccounted.
