CREATE TABLE audit_events (
    organization_id TEXT NOT NULL,
    case_id TEXT NOT NULL,
    sequence INTEGER NOT NULL CHECK (sequence >= 1),
    id TEXT NOT NULL,
    actor_id TEXT NOT NULL,
    action TEXT NOT NULL,
    target_kind TEXT NOT NULL,
    target_id TEXT NOT NULL,
    detail TEXT NOT NULL CHECK (length(detail) <= 256),
    request_id TEXT,
    previous_hash TEXT NOT NULL CHECK (length(previous_hash) = 64 AND previous_hash NOT GLOB '*[^0-9a-f]*'),
    event_hash TEXT NOT NULL CHECK (length(event_hash) = 64 AND event_hash NOT GLOB '*[^0-9a-f]*'),
    created_at TEXT NOT NULL,
    PRIMARY KEY (organization_id, case_id, sequence),
    FOREIGN KEY (organization_id, case_id) REFERENCES cases (organization_id, id)
);

CREATE TRIGGER audit_events_no_update
BEFORE UPDATE ON audit_events
BEGIN
    SELECT RAISE(ABORT, 'audit events are append-only');
END;

CREATE TRIGGER audit_events_no_delete
BEFORE DELETE ON audit_events
BEGIN
    SELECT RAISE(ABORT, 'audit events are append-only');
END;

-- REPLACE can bypass DELETE triggers when recursive triggers are disabled.
CREATE TRIGGER audit_events_no_replace
BEFORE INSERT ON audit_events
WHEN EXISTS (
    SELECT 1 FROM audit_events WHERE organization_id = NEW.organization_id
      AND case_id = NEW.case_id AND sequence = NEW.sequence
)
BEGIN
    SELECT RAISE(ABORT, 'audit sequence already exists');
END;
