# Possible matches API

`GET /api/v1/cases/{case_id}/matches` returns up to 500 leads in stable order,
with exact results first, then normalized results, then near results. An
assigned investigator can read the case. Non-members receive
`404`. Responses send `Cache-Control: no-store`. An empty case returns
`{"items":[]}`.

```json
{
  "items": [{
    "tier": "normalized",
    "kind": "email",
    "reason": "same_normalized_value",
    "values": ["ALICE@example.test", "alice@example.test"],
    "observations": [
      {"evidence_id":"first","observation_id":"obs-1","locator":"row:2"},
      {"evidence_id":"second","observation_id":"obs-2","locator":"page:1/line:1"}
    ],
    "limitations": "Normalization can erase meaningful formatting differences."
  }]
}
```

Each item links a pair of observations from different evidence items.
Treat a match involving OCR evidence as a weaker lead at every tier. An
OCR misread can produce a valid-looking identifier and a false match. Use
the linked evidence record's `parse_detail` prefix `machine_read_ocr` or
the observation's `parser_version` of `ocr-tesseract@1` to identify these
leads, and check the original image to confirm the reading.

`values` contains the source spellings with duplicates collapsed. Account
numbers display as four asterisks followed by the final four digits. Exact
results use `identical_raw`; normalized results require different raw spellings
with the same typed normalized value.

| Near reason | Rule |
| --- | --- |
| `phone_same_last10` | Different normalized phones with the same last ten digits |
| `email_edit_distance_1` | Same domain, local parts at least five characters, exactly one insertion, deletion or substitution |
| `upi_same_handle_other_psp` | Same UPI handle across different PSPs |
| `ip_same_slash24` | Different IPv4 hosts sharing a /24, excluding private, loopback, link-local, multicast and unspecified addresses |
| `url_same_host` | Same normalized host with different paths |
| `transaction_id_same_ignoring_leading_zeros` | Different references that match after removing leading zeroes |
| `amount_equal_across_evidence` | Equal INR minor units, which may also qualify for another tier |

The underlying similarities are leads for source review. They establish neither
identity nor common ownership.
