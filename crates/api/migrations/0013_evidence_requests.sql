CREATE TABLE evidence_requests (
    organization_id TEXT NOT NULL,
    case_id TEXT NOT NULL,
    id TEXT NOT NULL,
    recipient_kind TEXT NOT NULL CHECK (recipient_kind IN ('bank', 'telecom', 'platform', 'other')),
    recipient_name TEXT NOT NULL CHECK (length(trim(recipient_name)) BETWEEN 1 AND 200),
    purpose TEXT NOT NULL CHECK (length(trim(purpose)) BETWEEN 1 AND 1000),
    legal_authority TEXT NOT NULL CHECK (length(trim(legal_authority)) BETWEEN 1 AND 500),
    scope TEXT NOT NULL CHECK (length(trim(scope)) BETWEEN 1 AND 1000),
    due_at TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN (
        'draft', 'pending_approval', 'approved', 'rejected', 'sent_mock',
        'acknowledged', 'responded', 'closed'
    )),
    created_by TEXT NOT NULL,
    approved_by TEXT CHECK (approved_by <> created_by),
    decision_reason TEXT CHECK (length(trim(decision_reason)) BETWEEN 1 AND 500),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    CHECK (status NOT IN ('approved', 'sent_mock', 'acknowledged', 'responded', 'closed')
        OR approved_by IS NOT NULL),
    PRIMARY KEY (organization_id, case_id, id),
    FOREIGN KEY (organization_id, case_id) REFERENCES cases (organization_id, id)
);

CREATE TABLE request_events (
    organization_id TEXT NOT NULL,
    case_id TEXT NOT NULL,
    request_id TEXT NOT NULL,
    sequence INTEGER NOT NULL CHECK (sequence > 0),
    kind TEXT NOT NULL,
    actor_id TEXT NOT NULL,
    detail TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    PRIMARY KEY (organization_id, case_id, request_id, sequence),
    FOREIGN KEY (organization_id, case_id, request_id)
        REFERENCES evidence_requests (organization_id, case_id, id)
);

CREATE TRIGGER request_events_no_update
BEFORE UPDATE ON request_events
BEGIN
    SELECT RAISE(ABORT, 'request events are append-only');
END;

CREATE TRIGGER request_events_no_delete
BEFORE DELETE ON request_events
BEGIN
    SELECT RAISE(ABORT, 'request events are append-only');
END;

-- REPLACE can bypass DELETE triggers when recursive triggers are disabled.
CREATE TRIGGER request_events_no_replace
BEFORE INSERT ON request_events
WHEN EXISTS (
    SELECT 1 FROM request_events WHERE organization_id = NEW.organization_id
      AND case_id = NEW.case_id AND request_id = NEW.request_id AND sequence = NEW.sequence
)
BEGIN
    SELECT RAISE(ABORT, 'request events are append-only');
END;
