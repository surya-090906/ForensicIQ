CREATE UNIQUE INDEX observations_identifier_source
    ON observations (organization_id, case_id, evidence_id, id, locator);

CREATE TABLE identifiers (
    organization_id TEXT NOT NULL,
    case_id TEXT NOT NULL,
    id TEXT NOT NULL,
    evidence_id TEXT NOT NULL,
    observation_id TEXT NOT NULL,
    locator TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('email', 'phone', 'ipv4', 'url', 'timestamp')),
    raw TEXT NOT NULL,
    normalized TEXT NOT NULL,
    extractor_version TEXT NOT NULL,
    PRIMARY KEY (organization_id, case_id, id),
    FOREIGN KEY (organization_id, case_id, evidence_id)
        REFERENCES evidence (organization_id, case_id, id),
    FOREIGN KEY (organization_id, case_id, evidence_id, observation_id, locator)
        REFERENCES observations (organization_id, case_id, evidence_id, id, locator)
);

CREATE INDEX identifiers_by_lookup
    ON identifiers (organization_id, case_id, kind, normalized, evidence_id, locator);
