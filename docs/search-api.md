# Case search (FR-09)

`GET /api/v1/cases/{id}/search?q=&evidence_id=&filename=&limit=&after=`
requires investigator or assigned reviewer membership. Non-members receive
`404`. Responses send `Cache-Control: no-store`.

- `q` is required and must contain 1–200 Unicode characters after trimming.
  Search takes the first eight whitespace-separated terms of at least two
  characters, combining repeated terms. Every term must occur in the current
  observation content. A query without qualifying terms has no text hits.
- `evidence_id` restricts matches to one evidence item in the case. An unknown
  or out-of-case ID yields empty results. `filename` is a literal substring filter.
- SQLite LIKE folds ASCII case and matches other characters literally. Percent,
  underscore, and backslash are literal in both terms and filename filters.
- `limit` defaults to 20 and accepts 1–50. Invalid query lengths, limits,
  and malformed cursors return `400`.

```json
{"hits":[{"evidence_id":"…","filename":"notes.txt","observation_id":"…","locator":"line:1",
  "snippet":"Corrected synthetic note","matched_terms":["note"],"observation_revision":1,
  "corrected":true}],"identifier_matches":[],"next_cursor":null}
```

Snippets show up to 240 characters around the first match, with ellipses where
text is clipped. Revision 0 represents the original content. Exact identifier
matches use typed lookup normalization for whole email, phone, IPv4, URL, UPI ID, IFSC or amount queries.
They honor both filters and return up to 500 typed lookup items on each page.

Hits sort by descending sum of non-overlapping term occurrences, then ascending
evidence ID, locator, and observation ID. Pass `next_cursor` back as `after` with
the same query and filters. The opaque cursor encodes those sort keys as
`score.evidence_id.hex_locator.observation_id`. It is stable while results are
unchanged. A null cursor marks the last page.

Semantic and vector search are deferred until a benchmark shows they improve retrieval.
