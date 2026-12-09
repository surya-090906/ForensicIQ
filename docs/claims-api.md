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
 "status":"draft","version":1,"created_by":"demo-investigator",
 "created_at":"2026-01-01T00:00:00.000Z",
 "sources":[{"observation_id":"<observation UUID>","role":"supports"}]}
```

## GET

Investigators and assigned reviewers receive `200` with an array of claim
objects ordered by `created_at`, then `id`, both ascending. Both routes order
sources by `observation_id`. A case without claims returns an empty array.

Claim review and stale-dependency checks are planned for the next increment.
