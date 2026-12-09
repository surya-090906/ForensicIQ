# Timeline timestamp semantics

The timeline keeps the raw timestamp an investigator can see and records only the
normalized UTC instant that the text actually supports.

## Offsets

`parse_timestamp` sets `offset` to `known` only when the raw text ends in `Z` or
an explicit `±HH:MM` / `±HHMM` offset. It converts that instant to UTC and returns
the RFC 3339 `utc` value ending in `Z`.

When the text has no offset, `offset` is `unknown` and `utc` is `None`. The parser
never guesses a timezone from the case, the file, the machine or another event.
An unknown-offset event is displayed as local wall-clock text, not as a UTC
instant. It is never sorted, compared or ordered against an event with a known
UTC value; the API lists unknown-offset events by `evidence_id` and `locator`
instead. Placing it on the same axis as known events would invent an ordering the
evidence does not contain.

## Precision

`precision` is the smallest unit the raw text states, never more:

- `day` for `YYYY-MM-DD`: the event falls somewhere in that calendar day;
- `minute` for `YYYY-MM-DD HH:MM`: somewhere in that minute;
- `second` for a timestamp with seconds. Fractional seconds do not raise
  precision, and they are truncated in the normalized `utc` value.

Consumers should treat a timestamp as an interval at that precision and avoid
claiming an exact instant or ordering the source cannot support. A day-only
value, for example, is not midnight UTC.
