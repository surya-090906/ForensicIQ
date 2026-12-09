CREATE TABLE tasks (
    organization_id TEXT NOT NULL,
    case_id TEXT NOT NULL,
    id TEXT NOT NULL,
    title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
    detail TEXT CHECK (length(detail) <= 2000),
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done', 'cancelled')),
    due_at TEXT,
    assignee_id TEXT CHECK (assignee_id IN ('demo-investigator', 'demo-reviewer')),
    depends_on_task_id TEXT CHECK (depends_on_task_id <> id),
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    completed_at TEXT,
    PRIMARY KEY (organization_id, case_id, id),
    FOREIGN KEY (organization_id, case_id) REFERENCES cases (organization_id, id),
    FOREIGN KEY (organization_id, case_id, depends_on_task_id)
        REFERENCES tasks (organization_id, case_id, id)
);

CREATE TRIGGER task_dependency_done_on_insert
BEFORE INSERT ON tasks
WHEN NEW.status = 'done' AND NEW.depends_on_task_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM tasks WHERE organization_id = NEW.organization_id
        AND case_id = NEW.case_id AND id = NEW.depends_on_task_id AND status = 'done'
)
BEGIN
    SELECT RAISE(ABORT, 'task dependency is not done');
END;

CREATE TRIGGER task_dependency_done_on_update
BEFORE UPDATE ON tasks
WHEN NEW.status = 'done' AND NEW.depends_on_task_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM tasks WHERE organization_id = NEW.organization_id
        AND case_id = NEW.case_id AND id = NEW.depends_on_task_id AND status = 'done'
)
BEGIN
    SELECT RAISE(ABORT, 'task dependency is not done');
END;
