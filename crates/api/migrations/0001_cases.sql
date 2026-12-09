CREATE TABLE cases (
    organization_id TEXT NOT NULL,
    id TEXT NOT NULL,
    title TEXT NOT NULL,
    purpose TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    PRIMARY KEY (organization_id, id)
);

CREATE TABLE case_members (
    organization_id TEXT NOT NULL,
    case_id TEXT NOT NULL,
    actor_id TEXT NOT NULL,
    PRIMARY KEY (organization_id, case_id, actor_id),
    FOREIGN KEY (organization_id, case_id) REFERENCES cases (organization_id, id)
);
