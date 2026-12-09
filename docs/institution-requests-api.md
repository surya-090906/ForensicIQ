# Institution evidence requests

FR-16 records a synthetic institution request and its review history. The demo
uses a local mock adapter. Real-bank integration, automatic requests, account
restrictions, and network delivery are out of scope.

Routes below are relative to `/api/v1/cases/{id}/requests`. All require demo
authentication and case membership and return `Cache-Control: no-store`.
Non-members and requests outside the selected case receive `404`.

| Method and path | Actor | Result |
| --- | --- | --- |
| POST base path | Investigator | `201` and a `draft` request |
| POST `/{rid}/submit` | Creator | `204`, moves draft to pending approval |
| POST `/{rid}/decision` | Reviewer other than the creator | `204`, approves or rejects a pending request |
| POST `/{rid}/mock-send` | Investigator | `200`, moves an approved request to sent_mock |
| POST `/{rid}/acknowledge` | Investigator | `204`, moves sent_mock to acknowledged |
| POST `/{rid}/response` | Investigator | `204`, moves acknowledged to responded |
| POST `/{rid}/close` | Investigator | `204`, moves responded to closed |
| GET base path | Case member | `200` with `{"items":[...]}` |
| GET `/{rid}` | Case member | `200` with request fields and ordered `events` |

Draft JSON requires `recipient_kind` (`bank`, `telecom`, `platform`, or `other`),
`recipient_name` (1-200 characters), `purpose` and `scope` (1-1000 each),
`legal_authority` (1-500), and `due_at`. Use a fictional recipient name and
omit addresses and contact data. The requester is responsible for citing the
applicable legal authority. The software checks that text is present and does
no legal validation. The due date must be a future RFC 3339 instant with a known
offset. The API stores it in UTC and flags past-due requests for manual follow-up
until rejection, response, or closure.

Decision JSON requires `decision` (`approve` or `reject`) and `reason` (1-500
characters). Acknowledgement and response JSON each require a `note` (1-2000
characters) recorded manually from authorized paperwork. Mock send returns
`{"message":"simulated: nothing was sent"}`.

A forbidden actor receives `403`, an invalid transition `409`, and invalid
field values `422`. Creation and every transition atomically append a request
event and a case audit event. Request events include sequence, kind, actor ID,
detail, and creation timestamp.
