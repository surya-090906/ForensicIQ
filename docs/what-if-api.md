# What-if scenarios

`POST /api/v1/cases/{id}/what-if` compares the case baseline with a hypothetical
exclusion. Investigators and assigned reviewers can run it. Non-members receive
`404`. Responses use `Cache-Control: no-store`.

```json
{
  "exclude_evidence_ids": ["evidence-id"],
  "exclude_observation_ids": []
}
```

Both arrays are required and each accepts up to 50 IDs. Supply at least one ID.
IDs must belong to the case and match the array's record type. Invalid
exclusions and unknown fields receive `422`. Excluding evidence also excludes
its observations.

The response contains `baseline_version` with `last_audit_sequence` and
`claims_version_sum`, the submitted `exclusions`, and a `diff`:

- `graph` lists `nodes_removed` and `nodes_no_longer_shared` by graph node ID
  and gives the number of `edges_removed`.
- `findings` and `gaps` list `removed` and `added` rules by `rule_id` and
  `subject`. Finding subjects use the identifier node ID or
  `observation:<id>:<raw timestamp>`. Gap subjects use the existing subject ID.
- `claims` lists `claim_id`, `proposition`, `would_lose_support`,
  `remaining_supporting_sources`, and `would_have_no_support_left` for claims
  whose linked sources were excluded.
- `transactions` lists `transaction_id`, `source_count_before`, and
  `source_count_after`. Zero remaining sources sets `would_be_unsupported`.
- `recovery_unaffected` is always true.

The response notice reads
“Hypothetical: nothing was changed and no finding was altered.”
Both projections use one read transaction. For a stale snapshot warning,
compare the returned audit sequence with the latest sequence for that case.
Refresh the scenario if the case has moved on.
