# Image evidence OCR

ForensicIQ extracts English text and validated identifiers from PNG and JPEG
evidence uploads using Tesseract.

The API accepts `.png`, `.jpg`, and `.jpeg` files up to 2 MiB. It checks the
PNG signature or JPEG magic bytes against the filename extension and processes
only matching images. An extension/signature mismatch records
`image_magic_mismatch` in `parse_detail`.

Install Tesseract with the English language data on the API host and make
`tesseract` available on PATH. The API runs
`tesseract stdin stdout -l eng --psm 6` directly with fixed arguments, sends
the original image on stdin, and reads UTF-8 text from stdout. The process
is killed on timeout after 20 seconds. Output above 200 KiB fails parsing.

Each non-empty line becomes a JSON-string observation with a one-based
`line:N` locator and `parser_version: "ocr-tesseract@1"`. Blank lines
leave gaps in locator numbering. The usual 10,000-observation limit
applies. Evidence with OCR observations has a `parse_detail` starting with
`machine_read_ocr`. The same validated extractor used for other evidence
handles the observations, and the evidence marker flags the resulting
identifiers as OCR-derived.

A failed parse preserves the original bytes, SHA-256 hash, and collection
custody event and writes zero observations or identifiers. In addition to
`image_magic_mismatch`, `parse_detail` can contain these reason codes.

| Reason | Meaning |
| --- | --- |
| `ocr_unavailable` | The Tesseract executable could not be found. |
| `ocr_failed` | Tesseract could not run or process the image, timed out, exceeded the output limit, or returned invalid UTF-8. |
| `ocr_no_text` | Tesseract completed and returned no non-empty text lines. |

Recognition is English-only, and quality depends on the image. OCR
transcribes text and does not verify image authenticity. An OCR error can
produce a valid-looking identifier, so [matches from OCR evidence](matches-api.md)
are weaker leads. Review the original image to confirm the reading.
OCR runs only on image uploads. Scanned PDFs without a text layer remain
unsupported.
