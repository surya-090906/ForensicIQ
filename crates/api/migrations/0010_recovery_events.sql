CREATE TABLE recovery_events (
    organization_id TEXT NOT NULL,
    case_id TEXT NOT NULL,
    id TEXT NOT NULL,
    transaction_id TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('refund', 'hold', 'release', 'reversal')),
    amount_minor INTEGER NOT NULL CHECK (typeof(amount_minor) = 'integer' AND amount_minor > 0),
    currency TEXT NOT NULL CHECK (currency GLOB '[A-Z][A-Z][A-Z]'),
    reference_note TEXT,
    reverses_event_id TEXT,
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    CHECK ((kind = 'reversal') = (reverses_event_id IS NOT NULL)),
    PRIMARY KEY (organization_id, case_id, id),
    UNIQUE (organization_id, case_id, transaction_id, id),
    UNIQUE (organization_id, case_id, transaction_id, reverses_event_id),
    FOREIGN KEY (organization_id, case_id, transaction_id)
        REFERENCES transactions (organization_id, case_id, id),
    FOREIGN KEY (organization_id, case_id, transaction_id, reverses_event_id)
        REFERENCES recovery_events (organization_id, case_id, transaction_id, id)
);
