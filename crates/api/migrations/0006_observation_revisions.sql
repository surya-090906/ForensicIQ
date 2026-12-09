CREATE TABLE observation_revisions (
    organization_id TEXT NOT NULL,
    case_id TEXT NOT NULL,
    observation_id TEXT NOT NULL,
    revision INTEGER NOT NULL CHECK (revision >= 1),
    content TEXT NOT NULL,
    reason TEXT NOT NULL,
    actor_id TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    PRIMARY KEY (organization_id, case_id, observation_id, revision),
    FOREIGN KEY (organization_id, case_id, observation_id)
        REFERENCES observations (organization_id, case_id, id)
);

CREATE TABLE claims_new (
    organization_id TEXT NOT NULL,
    case_id TEXT NOT NULL,
    id TEXT NOT NULL,
    proposition TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('observation', 'inference')),
    status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'stale')),
    stale_reason TEXT,
    version INTEGER NOT NULL DEFAULT 1,
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    PRIMARY KEY (organization_id, case_id, id),
    FOREIGN KEY (organization_id, case_id) REFERENCES cases (organization_id, id)
);

INSERT INTO claims_new (
    organization_id, case_id, id, proposition, kind, status, version, created_by, created_at
)
SELECT organization_id, case_id, id, proposition, kind, status, version, created_by, created_at
FROM claims;

-- Preserve child rows while rebuilding the parent with foreign keys enabled.
CREATE TEMP TABLE saved_claim_sources AS SELECT * FROM claim_sources;
DROP TABLE claim_sources;
DROP TABLE claims;
ALTER TABLE claims_new RENAME TO claims;

CREATE INDEX claims_by_case ON claims (organization_id, case_id, created_at, id);
CREATE TABLE claim_sources (
    organization_id TEXT NOT NULL,
    case_id TEXT NOT NULL,
    claim_id TEXT NOT NULL,
    observation_id TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('supports', 'contradicts')),
    PRIMARY KEY (organization_id, case_id, claim_id, observation_id),
    FOREIGN KEY (organization_id, case_id, claim_id)
        REFERENCES claims (organization_id, case_id, id),
    FOREIGN KEY (organization_id, case_id, observation_id)
        REFERENCES observations (organization_id, case_id, id)
);

CREATE INDEX claim_sources_by_observation
    ON claim_sources (organization_id, case_id, observation_id);

INSERT INTO claim_sources SELECT * FROM saved_claim_sources;
DROP TABLE saved_claim_sources;
