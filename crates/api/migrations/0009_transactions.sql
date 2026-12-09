CREATE TABLE transactions (
    organization_id TEXT NOT NULL,
    case_id TEXT NOT NULL,
    id TEXT NOT NULL,
    provider TEXT NOT NULL,
    provider_reference TEXT NOT NULL,
    amount_minor INTEGER NOT NULL CHECK (typeof(amount_minor) = 'integer' AND amount_minor > 0),
    currency TEXT NOT NULL CHECK (currency GLOB '[A-Z][A-Z][A-Z]'),
    direction TEXT NOT NULL CHECK (direction IN ('debit', 'credit')),
    occurred_at TEXT,
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    PRIMARY KEY (organization_id, case_id, id),
    UNIQUE (organization_id, case_id, provider, provider_reference),
    FOREIGN KEY (organization_id, case_id) REFERENCES cases (organization_id, id)
);

CREATE TABLE transaction_sources (
    organization_id TEXT NOT NULL,
    case_id TEXT NOT NULL,
    transaction_id TEXT NOT NULL,
    observation_id TEXT NOT NULL,
    PRIMARY KEY (organization_id, case_id, transaction_id, observation_id),
    FOREIGN KEY (organization_id, case_id, transaction_id)
        REFERENCES transactions (organization_id, case_id, id),
    FOREIGN KEY (organization_id, case_id, observation_id)
        REFERENCES observations (organization_id, case_id, id)
);

CREATE TABLE reconciliation_exceptions (
    organization_id TEXT NOT NULL,
    case_id TEXT NOT NULL,
    id TEXT NOT NULL,
    provider TEXT NOT NULL,
    provider_reference TEXT NOT NULL,
    reason TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open')),
    detail TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    PRIMARY KEY (organization_id, case_id, id),
    FOREIGN KEY (organization_id, case_id) REFERENCES cases (organization_id, id)
);
