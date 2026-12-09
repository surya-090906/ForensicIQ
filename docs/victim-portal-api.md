# Victim portal API

This local demo uses synthetic data and one shared victim identity,
`demo-victim`. It provides no production authentication or identity
verification. Set `FORENSICIQ_VICTIM_TOKEN` to a 64-character hexadecimal
token distinct from both staff tokens. Leaving it unset disables victim access.
Send the token as a Bearer credential. API responses use `Cache-Control: no-store`.

Official filing happens externally. If money was lost, call 1930 immediately
and file at cybercrime.gov.in. ForensicIQ does not file official reports.
Complaint responses report `official_submission: "not confirmed by this system"`.
A supplied acknowledgement number is labeled `unverified, supplied by complainant`.

## Victim routes

| Method and path | Result |
| --- | --- |
| `POST /api/v1/victim/complaints` | `201` with a draft complaint |
| `GET /api/v1/victim/complaints` | `200` with own complaints in `items`, newest first |
| `GET /api/v1/victim/complaints/{id}` | `200` with own complaint, approved `updates`, and `guidance` |
| `POST /api/v1/victim/complaints/{id}/submit` | `200` with the submitted complaint |

Create requires `language` (`en, hi, ta, te, kn, ml, bn, mr`) and a
`summary` of 1–4000 characters. Optional fields are raw `incident_at_text`,
positive integer `amount_minor`, and a three-letter uppercase `currency`.
The incident text is stored as typed. Omit it if unknown. Submit accepts an
optional `external_reference` of up to 200 characters. An empty JSON object
submits without a reference. A repeated submission returns `409`.
Guidance entries contain `language` and `message`. English is always included,
and Hindi is also included for Hindi complaints.
Staff receive `403` on victim routes. Other complainants' IDs return `404`.

## Staff routes

| Method and path | Access and result |
| --- | --- |
| `GET /api/v1/complaints` | Investigator or reviewer. Up to 100 submitted or linked complaints in `items`, newest first |
| `POST /api/v1/complaints/{id}/open-case` | Investigator. `201` with `case_id`. An already linked complaint returns `409` with the existing `case_id` |
| `POST /api/v1/cases/{id}/updates` | Assigned investigator. Accepts `complaint_id`, `message`, and `language`. Returns `201` with draft ID and status |
| `POST /api/v1/cases/{id}/updates/{uid}/approve` | Assigned reviewer. Returns `204` on approval |

Opening a case assigns the investigator and records the link in the case audit.
Drafting and approving updates are audited. Update messages allow 1–1000
characters. The server rejects control characters other than tabs and line
breaks, `@`, and runs of seven or more ASCII digits. Reviewers must check the
wording for confidential third-party details before publication. Updates use
staff-authored text. The service never copies evidence into an update.
