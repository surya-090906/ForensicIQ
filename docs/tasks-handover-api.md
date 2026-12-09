# Case tasks and handover API

All paths below are relative to `/api/v1/cases/{case_id}`.
The investigator and assigned reviewer have case access. Non-members receive
`404`. Responses carry `Cache-Control: no-store`.

## Tasks

| Method and path | Successful response |
| --- | --- |
| `POST /tasks` | `201` with the new task |
| `GET /tasks?status=&assignee=` | `200` with `{"items": [...]}` |
| `POST /tasks/{task_id}/complete` | `204` |
| `POST /tasks/{task_id}/cancel` | `204` |

Creation requires a title of 1–200 characters after trimming. Optional fields
are `detail` (up to 2,000 characters), `due_at` (RFC 3339 with a known offset),
`assignee_id` (`demo-investigator` or `demo-reviewer`) and `depends_on_task_id`
(an existing task ID in the same case). Invalid field values return `422`.
Deadlines are returned in UTC. Tasks include these fields plus `id`, `status`,
`created_by`, `created_at` and `completed_at`.

The optional filters accept `open`, `done` or `cancelled` for `status` and
the two demo actor IDs for `assignee`. Invalid filters return `400`.
The list returns at most 200 tasks ordered by deadline (nulls last), creation
time, then ID.

Only the creator or assignee may change an open task. Other case members
receive `403`. Terminal tasks return `409`, as does completion before its
dependency is done, with `{"blocked_by":"<task_id>"}` for the latter.
Completion sets `completed_at`. Each successful mutation writes its
`task.created`, `task.completed` or `task.cancelled` audit event atomically.

## Handover

`GET /handover` returns a read-only snapshot with `case` (`id`, `title`, `purpose`),
`generated_at`, `evidence_count`, `observation_count`, `claims` (counts by
`draft`, `stale`, `approved`), `stale_claims` (each with `id`, `proposition`,
`stale_reason`), `open_tasks`, `open_reconciliation_exceptions`, `recovery`,
`audit` (`last_sequence`, `chain_valid`) and `unresolved_notes` (empty array).
Open tasks include `overdue`, true when their deadline precedes `generated_at`.
Recovery uses the same currency-keyed minor-unit totals as `GET /recovery`.
The snapshot excludes evidence contents.
