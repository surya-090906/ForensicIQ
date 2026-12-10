# Cybercrime investigation support: requirements mapping and measured results

How ForensicIQ meets the "intelligent investigation support system" problem statement, with
numbers from `scripts/benchmark.py`. The benchmark plants known entities in 24 synthetic files
(CSV, TXT, JSON) and compares the API's output with that ground truth. It is a synthetic,
templated set: it shows the pipeline behaves as designed, not accuracy on real evidence.

## Requirement mapping

| Requirement | Where it is met | Status |
| --- | --- | --- |
| Multiple structured and unstructured evidence files | CSV, TSV, JSON, TXT, LOG, MD, PDF (text layer), PNG/JPEG via OCR; hashed, custody-tracked | Done |
| Extract emails, phones, IPs, URLs, transaction ids | Validated extractor; also UPI ids, IFSC, masked account numbers, amounts | Done |
| Correlate entities across sources | `shared-identifier` findings and `GET /matches` (exact, normalized, near tiers); leads, never merged people | Done |
| Reconstruct timeline from timestamps | `GET /timeline`: known-offset events in UTC order; unknown offsets stay unknown and are listed separately | Done |
| Identify suspicious patterns | Rule findings (shared identifiers, unknown-offset timestamps), independence gaps, authenticity prompts | Partly: rule set is small |
| Visual relationship graph | Source-linked graph data and list view | Gap: no node-link diagram yet |
| Summaries with references to original evidence | Handover package, manifest, claims with citations, cited assistant drafts | Partly: no single generated narrative report |

## Measured results (synthetic labelled set, 24 files, 72 rows)

| Parameter | Result |
| --- | --- |
| Entity extraction precision / recall / F1 | 1.000 / 1.000 / 1.000 (360 planted entities, 0 false positives, 0 misses) |
| Relationship identification (entities shared across files) | precision 1.000, recall 1.000 (60 of 60 planted shared entities) |
| Timeline ordering accuracy | 1.000 over 120 known-offset events |
| Average processing time per evidence file | about 0.03 to 0.07 s per upload (local, includes parsing and extraction) |
| Evidence retrieval (search by planted email) | 1.000 of relevant files retrieved |
| Report traceability | 100 % of findings and matches carry evidence and locator references |

Before the fix described below, extraction precision was 0.833 on the same set: every
labelled transaction id was also published as a phone number (72 false positives).

## Defect found by the benchmark

A transaction id after a label such as `UTR:` was also extracted as a phone number. The
extractor already stopped a labelled account number from being re-read as a phone; the same
guard now covers labelled transaction ids (`crates/api/src/evidence/extract.rs`), with a
regression test using the exact JSON row shape.

## Limits

- Synthetic, templated data; real documents are messier. Do not quote these as real-world accuracy.
- Retrieval is keyword search, so paraphrased questions need the assistant's help.
- OCR text can contain misreads; matches from OCR evidence are weaker leads.
- The graph view lists nodes and edges but does not draw them yet.
