# Evidence manifest and certificate draft

Both routes are scoped to the authenticated actor's organization and case.
Responses include `Cache-Control: no-store`.

## Evidence manifest

`GET /api/v1/cases/{id}/manifest` is available to the investigator and assigned
reviewers. Non-members receive `404`. The response lists every original in
`items`, ordered by `created_at` then `id` ascending. Each item includes its
recorded hash, custody event count, and distinct parser versions in ascending
order. Evidence with no observations has an empty parser-version list.

The service re-reads each stored original. A matching SHA-256 gives `verified`.
A different hash or bytes exceeding the 2 MiB cap give `mismatch`. A read
error gives `missing`. `all_verified` is true when every item is verified,
including the empty case, which has `items: []`.

To recompute `manifest_sha256`, encode the following fields for each item in
response order:

1. `id`, `filename`, `media_type`, `size_bytes`, `sha256`, `custody_event_count`
2. The number of `parser_versions`, followed by each version in response order
3. `integrity`

Encode integers as unsigned decimal text without leading zeroes. Prefix every
field with its decimal UTF-8 byte length and an ASCII colon, as in `8:verified`.
Concatenate the encoded fields with no separators or line breaks. SHA-256 the
result and encode the digest as lowercase hex. The empty list hashes zero bytes.
`generated_at` is the server's RFC 3339 UTC time. It and the audit summary
(`last_sequence`, `chain_valid`) are outside the item hash.

## Certificate draft

`POST /api/v1/cases/{id}/evidence/{evidence_id}/certificate-draft` requires case
membership and the investigator role. Assigned reviewers receive `403`.
Non-members and unknown evidence receive `404`. A failed re-check returns `409`
with the item's `integrity` and prevents draft generation.

A successful response contains draft Part A and a Part B placeholder. The
service stores an audit event with the evidence ID and SHA-256. Part B
completion, signing, issuance, and legal review are outside the software's
scope. The response includes these notices:

- This is a drafting aid. It is not a certificate and has not been signed.
- Section 63(4) BSA certificates require completion by authorized persons; legal review is required.
- ForensicIQ does not certify admissibility.
