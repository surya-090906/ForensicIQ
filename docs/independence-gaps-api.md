# Evidence independence and gaps

Assigned investigators and reviewers may read both case-scoped routes.
Non-members receive `404`. Both endpoints send `Cache-Control: no-store`.

## `GET /api/v1/cases/{case_id}/independence`

```json
{
  "groups": [{"sha256": "…", "evidence_ids": ["…", "…"],
              "filenames": ["receipt.txt", "copy.txt"], "copies": 2,
              "independent_origin": "unverified"}],
  "independent_group_count": 1,
  "limitations": "The group count measures distinct bytes (origin not verified). Matching hashes indicate byte equality. Hashes cannot establish truth or independent origin."
}
```

Groups use the recorded SHA-256, sorted by hash. Filenames correspond to the
sorted evidence IDs. `copies` counts all items in the group. Origin remains
unverified pending lineage data. Empty cases return zero groups.

## `GET /api/v1/cases/{case_id}/gaps`

Returns `{"gaps": []}` when no rules match. Each gap has `rule_id`,
`subject_kind` (`claim`, `evidence`, or `transaction`), `subject_id`, `summary`,
`suggested_next_step`, `limitations`, and `review_status` (`unreviewed`).
Results are ordered by rule ID and subject ID.

| Rule | Trigger |
| --- | --- |
| `single-source-claim` | The latest review did not reject the claim, and all supporting links resolve to one hash. |
| `claim-without-support` | An observation claim has no supporting link. |
| `unknown-timezone-evidence` | Evidence has timeline events and every event has an unknown offset. |
| `transaction-single-source` | The canonical transaction has exactly one linked observation. |
| `transaction-copies-only` | A transaction has one or more sources and they all resolve to one hash. |
| `stale-claim-awaiting-revalidation` | The claim is stale. |

Rules suggest review or requests for records already held by the complainant
or available through authorized channels.
