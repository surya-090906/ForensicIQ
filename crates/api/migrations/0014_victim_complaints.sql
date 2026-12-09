CREATE TABLE complaints (
    organization_id TEXT NOT NULL,
    id TEXT NOT NULL,
    complainant_id TEXT NOT NULL,
    language TEXT NOT NULL CHECK (language IN ('en','hi','ta','te','kn','ml','bn','mr')),
    summary TEXT NOT NULL CHECK (length(summary) BETWEEN 1 AND 4000),
    incident_at_text TEXT,
    amount_minor INTEGER CHECK (typeof(amount_minor) = 'integer' AND amount_minor > 0 OR amount_minor IS NULL),
    currency TEXT CHECK (currency GLOB '[A-Z][A-Z][A-Z]'),
    external_reference TEXT,
    status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','submitted','linked')),
    linked_case_id TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    PRIMARY KEY (organization_id, id),
    UNIQUE (organization_id, linked_case_id, id),
    CHECK ((status = 'linked') = (linked_case_id IS NOT NULL)),
    FOREIGN KEY (organization_id, linked_case_id) REFERENCES cases (organization_id, id)
);

CREATE TABLE case_updates (
    organization_id TEXT NOT NULL,
    case_id TEXT NOT NULL,
    id TEXT NOT NULL,
    complaint_id TEXT NOT NULL,
    message TEXT NOT NULL CHECK (length(message) BETWEEN 1 AND 1000),
    language TEXT NOT NULL CHECK (language IN ('en','hi','ta','te','kn','ml','bn','mr')),
    status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','approved')),
    created_by TEXT NOT NULL,
    approved_by TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    PRIMARY KEY (organization_id, case_id, id),
    CHECK ((status = 'approved') = (approved_by IS NOT NULL)),
    FOREIGN KEY (organization_id, case_id) REFERENCES cases (organization_id, id),
    FOREIGN KEY (organization_id, case_id, complaint_id)
        REFERENCES complaints (organization_id, linked_case_id, id)
);
