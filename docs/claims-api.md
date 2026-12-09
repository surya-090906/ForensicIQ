# Claims API

Claim routes use `/api/v1/cases/{id}/claims` and send `Cache-Control: no-store`.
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
 "reviewed_by":null,"reviewed_at":null,"review_count":0,
 "sources":[{"observation_id":"<observation UUID>","role":"supports","revision":0}]}
```

## GET

Investigators and assigned reviewers receive `200` with an array of claim
objects ordered by `created_at`, then `id`, both ascending. Both routes order
sources by `observation_id`. A case without claims returns an empty array.

Each claim has status `draft`, `stale`, or `approved`. The `stale_reason`
contains the latest correction reason for a stale claim and is null otherwise.
Each source's `revision` is the latest observation revision, or 0 for an
uncorrected observation. `reviewed_by` and `reviewed_at` describe the latest
successful approval and are null until the first approval. `review_count`
counts all recorded approvals, rejections, and revalidations.

## POST claim review

`POST /api/v1/cases/{id}/claims/{claim_id}/review` requires an assigned reviewer
whose identity differs from the claim creator. Investigators with case
membership and attempts to review one's own claim receive `403`. Non-members
and claims missing from the case receive `404`.

Send JSON with `decision` (`approve` or `reject`) and `reason` (1–500
characters) in a body up to 32 KiB. Unknown fields and invalid values return
`422`. Both decisions return `204` on success, increment the claim version, and
append a review entry with its reason, actor, and timestamp. Approval sets the
status to `approved` and records the current source revisions. Rejection sets
the status to `draft` and clears the correction reason.

Approval returns `409` with a `blocked_by` array containing every applicable
code. The codes are `stale` for a stale claim, `source_revision_changed` when a
source is newer than its revision at the latest approval or revalidation
(or at citation if neither occurred), and
`missing_support` for an observation claim without a supporting source.
A blocked approval leaves the claim and its review history unchanged.

```json
{"blocked_by":["stale","source_revision_changed"]}
```

## POST claim revalidation

`POST /api/v1/cases/{id}/claims/{claim_id}/revalidate` requires investigator
membership. Assigned reviewers receive `403`. Non-members and claims missing
from the case receive `404`. A claim that is not stale returns `409`.

Send JSON with `reason` (1–500 characters) in a body up to 32 KiB. Unknown
fields and invalid lengths return `422`.

Success returns `204`. In one transaction the claim returns to `draft`, its
stale reason is cleared, its version increases, and history records a
`revalidated` decision with the investigator, reason, and timestamp.
Revalidation saves the current source revisions as the baseline for approval.
A reviewer must still approve the claim, and a later correction makes it stale
again. Approval metadata continues to describe the latest successful approval.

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
correction reason, and increments its version, including approved claims and
claims already stale.

The response is `201`, with affected claim IDs sorted by ID.

```json
{"observation_id":"<observation UUID>","revision":1,"stale_claim_ids":["<claim UUID>"]}
```
