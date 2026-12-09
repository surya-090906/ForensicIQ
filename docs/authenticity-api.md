# Authenticity review API

`GET /api/v1/cases/{case_id}/authenticity` is scoped to the authenticated
organization and case. The investigator and assigned reviewer may read it.
Non-members receive `404`. Responses send `Cache-Control: no-store`.

The response contains `items`, `truncated`, and a `limitations` string.
An empty case returns `items: []` and `truncated: false`.

Each item contains these fields:

- `evidence_id` and `filename` identify the evidence record.
- `status` is always `unresolved`. `status_note` explains that authenticity needs
  specialist review.
- `exact_duplicate_of` lists other returned evidence IDs with the same SHA-256.
- `near_duplicates` lists objects with `evidence_id` and numeric `similarity`.
- `format_checks` lists objects with `check`, `result` (`ok` or `attention`),
  and `detail`. The checks are `extension_vs_media_type`, `parse_status`,
  `size_vs_observation_count`, and `custody_events` (recorded event count).
- `review_prompts` asks reviewers to compare against an independently originated
  record and check original headers or metadata with the source system.

Items and duplicate lists are ordered by evidence ID. Near-duplicate comparison
uses distinct three-word shingles over lowercased observation contents in stored
order. It compares different hashes, applies a Jaccard threshold of 0.80, and
rounds reported scores to two decimal places.

Cases exceeding 200 evidence items or 10,000 stored observations return
`truncated: true`. They return metadata and exact matches for up to the first
200 evidence items and skip near-duplicate comparisons.

Near-duplicates are leads, not proof of copying. A matching SHA-256 indicates byte
equality. No deepfake detection is performed.
