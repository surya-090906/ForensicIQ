# Claims API

Both routes use `/api/v1/cases/{id}/claims` and send `Cache-Control: no-store`.
They require a demo bearer token and membership in the case. Missing or invalid
credentials return `401`. Non-members and unknown cases receive `404`.

## POST

An investigator can create a claim. An assigned reviewer receives `403`.
Send JSON with `proposition`, `kind`, and `sources` in a body up to 32 KiB.
Unknown fields and validation errors return `422`. The trimmed proposition
must have 1–2,000 characters. Kind is `observation` or `inference`.

Each source has an `observation_id` and a `role` of `supports` or `contradicts`.
Supply at most 50 sources with distinct IDs from the same case. An observation
claim requires at least one supporting source. An inference may have no sources.

Creation returns `201` with the saved claim and its sources.

```json
{"id":"<claim UUID>","proposition":"A note was supplied.","kind":"observation",
 "status":"draft","stale_reason":null,"version":1,"created_by":"demo-investigator",
 "created_at":"2026-01-01T00:00:00.000Z",
 "sources":[{"observation_id":"<observation UUID>","role":"supports","revision":0}]}
```

## GET

Investigators and assigned reviewers receive `200` with an array of claim
objects ordered by `created_at`, then `id`, both ascending. Both routes order
sources by `observation_id`. A case without claims returns an empty array.

Each claim has status `draft` or `stale`. The `stale_reason` is null for a
draft and contains the reason from the latest correction that affected a stale
claim. Each source's `revision` is the latest observation revision, or 0 for
an uncorrected observation.

## POST observation correction

`POST /api/v1/cases/{id}/observations/{observation_id}/corrections` requires
investigator membership and sends `Cache-Control: no-store`. An assigned
reviewer receives `403`. Non-members, unknown cases, and observations outside
the case or missing from it receive `404`. Missing or invalid credentials
return `401`.

Send JSON with `content` (1–10,000 characters) and `reason` (1–500
characters) in a body up to 128 KiB. Unknown fields and invalid lengths return
`422`. Corrections preserve the original observation and append an immutable
revision. In the same transaction, every citing claim becomes stale, gets the
correction reason, and increments its version, including claims already stale.

The response is `201`, with affected claim IDs sorted by ID.

```json
{"observation_id":"<observation UUID>","revision":1,"stale_claim_ids":["<claim UUID>"]}
```
