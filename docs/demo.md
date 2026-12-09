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
