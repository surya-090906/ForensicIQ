# Demo walkthrough (synthetic data only)

All values are fictional: `example.test`, documentation IP ranges, invented
references. `fixtures/synthetic/` holds the inputs.

| File | Purpose |
| --- | --- |
| `receipt.csv` | a receipt; row 2 carries a phone number |
| `receipt-copy.csv` | byte-identical copy: a second custody event, not independent evidence |
| `bank-statement.csv` | a separate source with explicit `+05:30` offsets and an IP |
| `chat-notes.txt` | free text; one timestamp has no timezone |

`scripts/demo.ps1` starts nothing itself. With the API running (README) it creates
a case, ingests the four files, then prints identifiers, findings and the timeline.

What to point out:

1. The copy has the same SHA-256 as the receipt but is its own evidence item.
2. `203.0.113.10` and the phone appear in several items: a `shared-identifier`
   finding, a lead only. No person node exists.
3. Bank times convert to UTC; the chat time and receipt times stay `utc: null`,
   offset unknown, and are listed after known times.
4. Cite an observation in a claim, correct it, and see the claim go stale; the
   reviewer cannot approve until it is revalidated.

## Demo mode

Set `FORENSICIQ_DEMO_MODE=1` in the API server's environment for a local
demo using synthetic data only. The server listens on loopback.
`GET /api/v1/demo/session` requires no authentication and returns the configured
investigator and reviewer tokens and the optional victim token (or `null`),
with `Cache-Control: no-store`. Cases created through `POST /api/v1/cases`
automatically include the demo reviewer as a member.

Leaving the flag unset or setting it to any other value disables demo mode.
The session endpoint then returns 404, and new cases receive the usual
investigator membership.

## Rich demo seed

With the local API running, set `FORENSICIQ_INVESTIGATOR_TOKEN` and
`FORENSICIQ_REVIEWER_TOKEN` to match its configuration. Set
`FORENSICIQ_VICTIM_TOKEN` if the API has the victim portal enabled. From the
worktree root, run this in Windows PowerShell 5.1 or later.

```powershell
.\scripts\seed-rich.ps1 -Base http://127.0.0.1:3000
```

Open **Synthetic duplicate receipt (rich demo)** using the printed case ID.
The seed uploads all four fixtures and adds five claims, five canonical
transactions, five tasks, and two fictional institution requests.

- The receipt pair appears as one debit with two source links. Try excluding
  the copy in What-if to see how the hypothetical exclusion affects those
  links. The manifest verifies the four originals, and Authenticity shows
  unresolved checks.
- The receipt correction makes two claims stale. The seed revalidates the
  payment claim and leaves the claim about the receipt time stale. Open
  Handover to see the stale claim and an overdue task. The task API stores
  priority labels in the task detail.
- Recovery shows a confirmed refund and an active hold. The held amount
  remains outstanding. The ledger also includes debit entries with no
  recovery allocations.
- When configured, the victim account submits a separate synthetic complaint
  visible in the victim portal and staff inbox. Opening a complaint as a case
  would create a separate case with a fixed title.

The API has no reviewer assignment endpoint. If the reviewer has access to the
seed case, including through demo mode when the case is created, the script
approves two claims and advances both requests through the local
`mock-send` transition. Otherwise the revalidated claim stays draft and the
requests stay pending approval. Rerun after reviewer membership is configured
in your local demo deployment.

Rerunning resumes the same seed case. Evidence uploads reuse idempotency keys,
and the script checks saved records and allocations before repeating writes.
Run serially against the same demo data. On failure it prints the step, the
HTTP response body if present, and the case ID if known, then exits with code 1.
