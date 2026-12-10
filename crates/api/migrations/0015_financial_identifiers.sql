ALTER TABLE identifiers RENAME TO identifiers_old;

CREATE TABLE identifiers (
    organization_id TEXT NOT NULL,
    case_id TEXT NOT NULL,
    id TEXT NOT NULL,
    evidence_id TEXT NOT NULL,
    observation_id TEXT NOT NULL,
    locator TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('email', 'phone', 'ipv4', 'url', 'timestamp', 'upi_id', 'transaction_id', 'ifsc', 'account_number', 'amount')),
    raw TEXT NOT NULL,
    normalized TEXT NOT NULL,
    extractor_version TEXT NOT NULL,
    PRIMARY KEY (organization_id, case_id, id),
    FOREIGN KEY (organization_id, case_id, evidence_id)
        REFERENCES evidence (organization_id, case_id, id),
    FOREIGN KEY (organization_id, case_id, evidence_id, observation_id, locator)
        REFERENCES observations (organization_id, case_id, evidence_id, id, locator)
);

INSERT INTO identifiers SELECT * FROM identifiers_old;
DROP TABLE identifiers_old;

CREATE INDEX identifiers_by_lookup
    ON identifiers (organization_id, case_id, kind, normalized, evidence_id, locator);
