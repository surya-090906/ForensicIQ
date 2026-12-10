# Troubleshooting ForensicIQ

## Check imports and rescan

Verify the target directory is visible **to the API process**. In Docker, check the mount destination and the value of `FORENSICIQ_IMPORT_DIRS` inside the container. Restart the API after changing either import variable. Sign in as the investigator or use these PowerShell commands against the API.

```powershell
$base = 'http://127.0.0.1:3000'
$headers = @{ Authorization = "Bearer $env:FORENSICIQ_INVESTIGATOR_TOKEN" }
Invoke-RestMethod -Uri "$base/api/v1/imports" -Headers $headers
Invoke-RestMethod -Method Post -Uri "$base/api/v1/imports/scan" -Headers $headers
```

The scan request returns `202`. Poll the status until `scanning` is false and inspect `last_scan_at`, `counts`, and `files`.

## Retry a failed or skipped file

Find the file in `GET /api/v1/imports` and read its `reason`. Restore unreadable or missing files to the original relative path, repair malformed inputs, or resolve a storage error before retrying. A skipped file must meet the extension and 2 MiB limits to ingest. Converting a file and saving it under a new name gives it a new diagnostic record on the next scan.

```powershell
$id = '<file id from the imports response>'
Invoke-RestMethod -Method Post -Uri "$base/api/v1/imports/$id/retry" -Headers $headers
```

The attempt count increases once the worker processes the retry. If the reason is `ingest returned 503`, check write permissions and available disk space in the API evidence directory or its mounted volume.

## OCR unavailable

For `ocr_unavailable`, run `tesseract --version` in the same environment as the API. For Docker, use `docker exec fiq-api tesseract --version`. Install Tesseract and its English language data in that environment, make sure `tesseract` is on the API process PATH, restart the API when needed, then retry the image. For `image_magic_mismatch`, check that the file contains the declared PNG or JPEG format. For `ocr_no_text`, use a clearer image or import a text transcript.

## Port already in use

The API binds to loopback port 3000. In PowerShell, use `Get-NetTCPConnection -LocalPort 3000 -State Listen` to find the owning process. For Docker, check `docker ps` for an existing port mapping. Stop the old instance if it is yours, or publish the container on a different host port and use that port in API requests and the web proxy.

## Token rejected

The API requires a 64-character hexadecimal `FORENSICIQ_INVESTIGATOR_TOKEN`. Use the same token at startup, in the workspace sign-in form, and in the `Authorization: Bearer <token>` header. A `401` is a reason to check for an unset token, a stale token after a restart, or whitespace copied with the token. Keep tokens out of logs and screenshots.

## Read import logs

Look for `[auto-import]` in the API terminal or run `docker logs fiq-api 2>&1 | Select-String -SimpleMatch '[auto-import]'`.

- `event=scan scanned=8 ingested=2 failed=1 skipped=1 summary_saved=true` means eight candidate files were visited. The outcome counters cover attempts in that scan, so unchanged files can increase `scanned` without increasing the other counters.
- `event=file_failed dir="drop-a" path="nested/report.json" reason="..."` identifies a failed file by its folder display name and relative path.
- `event=directory_failed` points to a directory, case, or permissions issue. Check the environment variable, container mount, and read permissions together.
- `summary_saved=false` means the scan ran but could not save its summary to SQLite. Check the database volume and available disk space.

## Reset local demo data

Stop the API, back up anything you need, delete its `data/` directory, and restart. This deletes the SQLite database, cases, audit history, import diagnostics, and default evidence storage. If you configured `FORENSICIQ_EVIDENCE_DIR` elsewhere, that storage needs separate cleanup for a full reset. Restart applies migrations to a fresh database, and configured inboxes are imported again.
