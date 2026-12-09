# Case audit trail

The API appends a case-scoped audit event in the same SQLite transaction as
each successful mutation. A reconciliation conflict that opens an exception
also appends an event. Validation failures, blocked reviews, and idempotent
replays leave the trail unchanged. SQLite triggers reject updates, deletions,
and replacement of an existing event. Cases created before migration 0011
start with an empty trail and receive sequence 1 on their first audited write.

Investigators and assigned reviewers can use both routes. Non-members and
unknown cases get `404`. Responses include `Cache-Control: no-store`.

- `GET /api/v1/cases/{id}/audit?after=0&limit=50` returns
  `{"events":[...],"next_after":null}` in ascending sequence order. Both query
  parameters are optional. `after` is exclusive and nonnegative, and `limit`
  accepts 1 through 200. Invalid values return `400`. When another page
  exists, `next_after` is the last sequence on the current page.
- `GET /api/v1/cases/{id}/audit/verify` returns `{"valid":true,"events":N}`
  or `{"valid":false,"first_invalid_sequence":K,"reason":"..."}`.
  An empty trail verifies with zero events.

An event includes `id`, `sequence`, `actor_id`, `action`, `target_kind`,
`target_id`, `detail`, `request_id`, `previous_hash`, `event_hash`, and
`created_at`. The demo leaves `request_id` null. Details contain bounded
metadata such as a review decision or evidence SHA-256. Evidence content,
free-text notes and reasons, request credentials, and idempotency keys are
excluded.

For each case, the first previous hash is 64 ASCII zeros. Each subsequent
previous hash is the preceding event's lowercase hexadecimal SHA-256. Hash,
in order, the previous hash, decimal sequence, actor ID, action, target kind,
target ID, detail, and stored UTC timestamp. Encode each field as its decimal
UTF-8 byte length, a colon, and its UTF-8 bytes. Join the encoded fields with
a single ASCII pipe. Store the SHA-256 of those bytes in lowercase hexadecimal.
The event ID and request ID are outside this digest.

A hash chain alone cannot stop a privileged database rewrite. Someone with
privileged access can remove the triggers, recompute a modified trail, or
truncate its tail. Production should publish signed external checkpoints
binding the organization, case, last sequence, and head hash in a separately
controlled store.
