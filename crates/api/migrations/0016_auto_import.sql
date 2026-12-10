CREATE TABLE import_roots (
    root_id TEXT PRIMARY KEY NOT NULL,
    case_id TEXT UNIQUE NOT NULL
);

CREATE TABLE import_files (
    path TEXT PRIMARY KEY NOT NULL,
    relative_path TEXT NOT NULL,
    root_id TEXT NOT NULL REFERENCES import_roots(root_id),
    case_id TEXT NOT NULL,
    sha256 TEXT,
    size INTEGER NOT NULL,
    mtime INTEGER,
    status TEXT NOT NULL CHECK (status IN ('pending', 'ingested', 'failed', 'skipped')),
    reason TEXT,
    evidence_id TEXT,
    attempts INTEGER NOT NULL,
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX import_files_by_root ON import_files(root_id, updated_at DESC, path);

CREATE TABLE import_runs (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    last_scan_at TEXT NOT NULL,
    scanned INTEGER NOT NULL,
    ingested INTEGER NOT NULL,
    failed INTEGER NOT NULL,
    skipped INTEGER NOT NULL
);
