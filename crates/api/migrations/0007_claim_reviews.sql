CREATE TABLE claims_new (
    organization_id TEXT NOT NULL,
    case_id TEXT NOT NULL,
    id TEXT NOT NULL,
    proposition TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('observation', 'inference')),
    status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'stale', 'approved')),
    stale_reason TEXT,
    version INTEGER NOT NULL DEFAULT 1,
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    reviewed_by TEXT,
    reviewed_at TEXT,
    reviewed_revisions TEXT,
    PRIMARY KEY (organization_id, case_id, id),
    FOREIGN KEY (organization_id, case_id) REFERENCES cases (organization_id, id)
);

INSERT INTO claims_new (
    organization_id, case_id, id, proposition, kind, status, stale_reason, version, created_by, created_at
)
SELECT organization_id, case_id, id, proposition, kind, status, stale_reason, version, created_by, created_at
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
    cited_revision INTEGER NOT NULL CHECK (cited_revision >= 0),
    PRIMARY KEY (organization_id, case_id, claim_id, observation_id),
    FOREIGN KEY (organization_id, case_id, claim_id)
        REFERENCES claims (organization_id, case_id, id),
    FOREIGN KEY (organization_id, case_id, observation_id)
        REFERENCES observations (organization_id, case_id, id)
);

CREATE INDEX claim_sources_by_observation
    ON claim_sources (organization_id, case_id, observation_id);

-- Prefer the earlier baseline on timestamp ties for claims already invalidated.
INSERT INTO claim_sources
SELECT s.organization_id, s.case_id, s.claim_id, s.observation_id, s.role, COALESCE((
    SELECT MAX(r.revision) FROM observation_revisions r
    WHERE r.organization_id = s.organization_id AND r.case_id = s.case_id
      AND r.observation_id = s.observation_id
      AND (r.created_at < c.created_at OR (r.created_at = c.created_at AND c.status = 'draft'))
), 0)
FROM saved_claim_sources s
JOIN claims c ON c.organization_id = s.organization_id AND c.case_id = s.case_id
             AND c.id = s.claim_id;
DROP TABLE saved_claim_sources;

CREATE TABLE claim_reviews (
    organization_id TEXT NOT NULL,
    case_id TEXT NOT NULL,
    claim_id TEXT NOT NULL,
    sequence INTEGER NOT NULL CHECK (sequence >= 1),
    decision TEXT NOT NULL CHECK (decision IN ('approve', 'reject')),
    reason TEXT NOT NULL,
    actor_id TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    PRIMARY KEY (organization_id, case_id, claim_id, sequence),
    FOREIGN KEY (organization_id, case_id, claim_id)
        REFERENCES claims (organization_id, case_id, id)
);
