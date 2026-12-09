CREATE TABLE claim_reviews_new (
    organization_id TEXT NOT NULL,
    case_id TEXT NOT NULL,
    claim_id TEXT NOT NULL,
    sequence INTEGER NOT NULL CHECK (sequence >= 1),
    decision TEXT NOT NULL CHECK (decision IN ('approve', 'reject', 'revalidated')),
    reason TEXT NOT NULL,
    actor_id TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    PRIMARY KEY (organization_id, case_id, claim_id, sequence),
    FOREIGN KEY (organization_id, case_id, claim_id)
        REFERENCES claims (organization_id, case_id, id)
);

INSERT INTO claim_reviews_new
SELECT organization_id, case_id, claim_id, sequence, decision, reason, actor_id, created_at
FROM claim_reviews;

DROP TABLE claim_reviews;
ALTER TABLE claim_reviews_new RENAME TO claim_reviews;
