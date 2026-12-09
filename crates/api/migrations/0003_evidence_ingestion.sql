CREATE TABLE evidence (
    organization_id TEXT NOT NULL,
    case_id TEXT NOT NULL,
    id TEXT NOT NULL,
    filename TEXT NOT NULL,
    media_type TEXT NOT NULL,
    size_bytes INTEGER NOT NULL,
    sha256 TEXT NOT NULL,
    storage_key TEXT NOT NULL,
    parse_status TEXT NOT NULL CHECK (parse_status IN ('parsed', 'truncated', 'failed')),
    parse_detail TEXT,
    ingested_by TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    PRIMARY KEY (organization_id, case_id, id),
    FOREIGN KEY (organization_id, case_id) REFERENCES cases (organization_id, id)
);

CREATE INDEX evidence_by_case ON evidence (organization_id, case_id, created_at, id);

CREATE TABLE custody_events (
    organization_id TEXT NOT NULL,
    case_id TEXT NOT NULL,
    evidence_id TEXT NOT NULL,
    sequence INTEGER NOT NULL,
    kind TEXT NOT NULL,
    actor_id TEXT NOT NULL,
    detail TEXT NOT NULL,
    recorded_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    PRIMARY KEY (organization_id, case_id, evidence_id, sequence),
    FOREIGN KEY (organization_id, case_id, evidence_id)
        REFERENCES evidence (organization_id, case_id, id)
);

CREATE TABLE observations (
    organization_id TEXT NOT NULL,
    case_id TEXT NOT NULL,
    evidence_id TEXT NOT NULL,
    id TEXT NOT NULL,
    position INTEGER NOT NULL,
    locator TEXT NOT NULL,
    content TEXT NOT NULL,
    parser_version TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    PRIMARY KEY (organization_id, case_id, id),
    FOREIGN KEY (organization_id, case_id, evidence_id)
        REFERENCES evidence (organization_id, case_id, id)
);

CREATE INDEX observations_by_evidence ON observations (organization_id, case_id, evidence_id, locator);

CREATE TABLE ingest_requests (
    organization_id TEXT NOT NULL,
    idempotency_key TEXT NOT NULL,
    case_id TEXT NOT NULL,
    evidence_id TEXT NOT NULL,
    filename TEXT NOT NULL,
    sha256 TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    PRIMARY KEY (organization_id, idempotency_key),
    FOREIGN KEY (organization_id, case_id, evidence_id)
        REFERENCES evidence (organization_id, case_id, id)
);
