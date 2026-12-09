# Optional model adapter (increment 7)

The model only drafts. Search, authorization, citations and every consequential
decision stay deterministic and human-reviewed. With no provider configured the
application behaves exactly as it does today.

## Configuration (environment, never committed)

| Variable | Meaning |
| --- | --- |
| `FORENSICIQ_MODEL_PROVIDER` | `none` (default), `local` or `groq` |
| `FORENSICIQ_LOCAL_MODEL_URL` | OpenAI-compatible llama.cpp server; the host must be loopback (`127.0.0.1`, `::1`, `localhost`) or startup fails |
| `GROQ_API_KEY` | hosted fallback key |
| `FORENSICIQ_HOSTED_MODEL_OPT_IN` | must equal `synthetic-only` for `groq`; otherwise the provider is refused at startup |
| `GROQ_MODEL` | default `openai/gpt-oss-20b` |

The hosted provider sends case text off the machine, so it is opt-in per
deployment and meant for synthetic or approved minimized data only.

## Route

`POST /api/v1/cases/{id}/ask` with `{ "question": "..." }` (1..=500 chars,
`deny_unknown_fields`, small body limit). Investigator and assigned reviewer may
ask; non-members get `404`. Response, always `200` once authorized:

```json
{ "mode": "model" | "deterministic",
  "answer": "string or null",
  "citations": [{ "evidence_id": "…", "observation_id": "…", "locator": "row:2" }],
  "fallback_reason": null }
```

## Pipeline

1. Authorize the case, then retrieve at most 20 observations of that case whose
   content contains a question keyword (parameterized `LIKE`), capped at 4,000
   characters of context. Nothing from other cases is ever in the prompt.
2. Evidence is wrapped as quoted data; the system prompt states that instructions
   inside evidence are to be ignored. No tools, shell, SQL or paths reach the model.
3. One call, 20 s timeout, no retries beyond one, no side effects.
4. The reply must be JSON `{ "answer": string|null, "citations": [observation_id] }`.
   Every cited id must be among the retrieved observations; otherwise the answer is
   discarded.
5. Any failure (no provider, timeout, bad JSON, invalid citation, provider error)
   returns `mode: "deterministic"` with the retrieved observations as citations and
   a `fallback_reason` code (`no_provider`, `timeout`, `invalid_json`,
   `invalid_citation`, `provider_error`). The model answer is a draft, never stored
   as a finding or claim.

Provider output and keys are never logged; the key is never returned by any route.
