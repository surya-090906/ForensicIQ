# Automatic folder import

## Quick start

Set the import variables before you start the API. This is an optional extension to the repository Quick Start.

```powershell
$env:FORENSICIQ_INVESTIGATOR_TOKEN = '<64 hex chars>'
$env:FORENSICIQ_IMPORT_DIRS = 'fixtures/drop-a;fixtures/drop-b'
$env:FORENSICIQ_IMPORT_INTERVAL_SECS = '10'
cargo run --locked -p forensiciq-api
```

| Variable | Purpose |
| --- | --- |
| `FORENSICIQ_IMPORT_DIRS` | Semicolon-separated directories. Unset or blank disables the importer. Relative paths resolve from the API process working directory. |
| `FORENSICIQ_IMPORT_INTERVAL_SECS` | Positive whole seconds between the end of one scan and the start of the next. The default is 10 seconds. |

When running in Docker, mount each inbox into the container (a read-only mount is sufficient) and pass **container paths** via `-e FORENSICIQ_IMPORT_DIRS='/imports/drop-a;/imports/drop-b'`. Pass `-e FORENSICIQ_IMPORT_INTERVAL_SECS=10` to set the interval explicitly. Keep the inboxes separate from the API's database and evidence storage.

## Scan behavior

- One background worker scans at startup, at the configured interval, and on demand. It processes one file at a time. Errors on individual files leave the rest of the scan running.
- Each configured folder gets a case titled `Auto import: <directory name>`. The importer looks for a case with that title and investigator membership before creating one, then retains the folder-to-case mapping.
- The worker visits the root and up to four levels of subdirectories. It skips dot-prefixed entries, Windows hidden entries, symbolic links and Windows reparse points. Candidates are checked against the canonical root before reading. On Linux, the worker also checks the opened file through `/proc/self/fd`. Use a trusted drop folder and move finished files into it after writing.
- The upload allow-list applies case-insensitively: CSV, TSV, TXT, LOG, MD, JSON, PDF, PNG, JPG and JPEG. Each file may be at most 2 MiB. Unsupported, invalidly named and oversized files are recorded as skipped.
- Supported files within the cap are hashed even when their timestamp is unchanged. A changed SHA-256 or modification time, or an explicit retry, starts another attempt. The importer uses the existing evidence pipeline and the key `auto:<sha256>:<relative path>`, scoped to the tracked file. A changed timestamp with the same successfully ingested bytes reuses the existing evidence. A changed hash produces new evidence unless that same file version was already ingested. A failed parse is recorded with its reason and keeps its original evidence and custody record.
- Diagnostics persist in SQLite. A file retains its latest status until another attempt updates it. Removing a file from an inbox leaves its evidence intact.

## API

All endpoints require the investigator bearer token and return `Cache-Control: no-store`.

| Method and route | Result |
| --- | --- |
| `GET /api/v1/imports` | Enablement, directory display names, last completed scan time, scan activity, status counts, and up to 1,000 file records. The records expose relative paths and opaque IDs. |
| `POST /api/v1/imports/scan` | `202 Accepted`. Requests made during a scan or while one is queued are coalesced. |
| `POST /api/v1/imports/{id}/retry` | `202 Accepted` for a failed or skipped file. Its status changes to pending until the next attempt. |
| `GET /api/v1/search?q=<text>` | Up to 200 observation hits across cases the investigator belongs to, including case ID and title. It uses the same literal term matching, ranking, corrected content and snippets as case search. Queries must contain 1 to 200 characters after trimming. |

See [Troubleshooting](troubleshooting.md) for rescans, failed files, and log examples.
