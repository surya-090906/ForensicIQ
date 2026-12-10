# Investigation views: API contract (increment 4)

Contract the Rust API and the React workspace both build against. All routes are
`GET`, scoped by organization and case exactly like the evidence routes
(assigned investigator may read; non-members get `404`), and send
`Cache-Control: no-store`. Every item links back to evidence through
`evidence_id`, `observation_id` and `locator`, so the investigator can open the source.

Nothing here asserts identity or guilt. A shared identifier is a *lead*; two
nodes are never merged into one person.

## Identifier extraction (storage)

Migration `0004` adds `identifiers`, populated at ingest from each observation's
`content` using validated parsers, not a model.

| `kind` | `normalized` form | Notes |
| --- | --- | --- |
| `email` | lowercased address | |
| `phone` | digits with leading `+` when present | no country inference |
| `ipv4` | dotted quad | each octet 0-255; no private-range judgement |
| `url` | scheme and host lowercased, rest verbatim | |
| `upi_id` | lowercased handle and PSP | PSP has no dot |
| `transaction_id` | uppercase ASCII alphanumeric token | labelled reference, 8-30 characters with at least six digits |
| `ifsc` | uppercase bank code | four letters, zero, and six alphanumerics |
| `account_number` | digits | labelled account, 9-18 digits, masked in identifier responses |
| `amount` | `INR:<minor units>` | requires an INR, Rs, Rs., or rupee marker at extraction |
| `timestamp` | see timeline | raw text kept in `raw` |

Columns: `organization_id, case_id, id, evidence_id, observation_id, locator,
kind, raw, normalized, extractor_version`. Composite foreign keys keep every row
in its own case. Re-ingesting never rewrites existing rows.

Uploads accept `.csv`, `.tsv`, `.json`, `.txt`, `.log`, `.md`, `.pdf`,
`.png`, `.jpg`, and `.jpeg` up to 2 MiB. TSV shares CSV row locators. TXT, LOG, and Markdown use line
locators. PDFs use the text layer with `page:N/line:M` locators, a 50-page
limit, bounded decompression, and a 512 KiB extracted text budget. Failed
parses retain the original hash and custody and create zero observations.
Scanned PDFs without a text layer remain unsupported.

PNG and JPEG uploads use [English OCR](ocr.md). Each non-empty OCR line
becomes an observation with a `line:N` locator and
`parser_version: "ocr-tesseract@1"`. The evidence record's `parse_detail`
starts with `machine_read_ocr` when it has OCR observations. Clients can use
this marker to warn that OCR text and any identifiers extracted from it may
contain errors. The same validated identifier extractor runs on these
observations. OCR failures have a reason code in `parse_detail`.

## Routes

### `GET /api/v1/cases/{case_id}/identifiers?kind=&value=`

Typed exact lookup. `value` matches `normalized` exactly (after the same
normalization); `kind` is required whenever `value` is present, otherwise `400`.
Unknown `kind` is `400`. Returns `{ "items": [Identifier] }` ordered by
`kind, normalized, evidence_id, locator`, at most 500 items.

```json
{ "id": "…", "kind": "email", "raw": "A@Example.com", "normalized": "a@example.com",
  "evidence_id": "…", "observation_id": "…", "locator": "row:4" }
```

Account lookup accepts the full digits for matching and returns masked
`raw` and `normalized` values. Graph labels and findings also mask accounts.

### `GET /api/v1/cases/{case_id}/matches`

Returns source-linked exact, normalized, and near leads across distinct
evidence items. See [the matches contract](matches-api.md).

### `GET /api/v1/cases/{case_id}/graph`

Source-linked projection derived from `identifiers`; never authoritative.

```json
{ "nodes": [{ "id": "evidence:…", "kind": "evidence", "label": "receipt.csv" },
            { "id": "identifier:email:a@example.com", "kind": "identifier", "label": "a@example.com",
              "shared": true }],
  "edges": [{ "source": "evidence:…", "target": "identifier:email:a@example.com",
              "observation_id": "…", "locator": "row:4" }] }
```

`shared` is true when the identifier appears in two or more evidence items. There
are no person nodes.

### `GET /api/v1/cases/{case_id}/timeline`

```json
{ "events": [{ "observation_id": "…", "evidence_id": "…", "locator": "row:2",
               "raw": "2026-03-01 10:15:00", "utc": null,
               "offset": "unknown", "precision": "second" }] }
```

`utc` is an RFC 3339 string only when the raw text carries an explicit offset or
`Z`; otherwise `utc` is `null` and `offset` is `"unknown"`. Unknown stays
unknown: no local-time guess, and unknown-offset events are never ordered against
known ones. `precision` is `second`, `minute`, or `day`. Events are listed in a
stable order (known `utc` ascending, then unknown by `evidence_id, locator`).

### `GET /api/v1/cases/{case_id}/findings`

Basic rule output, each with limitations and a review status.

```json
{ "findings": [{ "rule_id": "shared-identifier", "summary": "a@example.com appears in 2 evidence items",
                 "observed": ["a@example.com"], "evidence_ids": ["…", "…"],
                 "limitations": "A shared identifier does not show common ownership.",
                 "review_status": "unreviewed" }] }
```

Initial rules: `shared-identifier` (same typed value in two or more evidence
items) and `timestamp-offset-unknown` (events whose offset is unknown).

## Web workspace

Case workspace gains Lookup, Graph and Timeline views over these routes with
loading, empty, error and forbidden states. The graph is a plain accessible
list/SVG; heavier libraries wait until the data is real.
