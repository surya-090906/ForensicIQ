# Extraction model experiment

ForensicIQ's deterministic extractor and validators are the source of truth.
The optional QLoRA adapter drafts candidate entities and possible value
matches. Before an application can display a candidate, it must check the
structured reply and its evidence references, run the same deterministic
validators and normalization rules used by the extractor, and verify any
suggested match against the cited values. Discard candidates that fail these
checks. Label surviving candidates **model-suggested** and present them for
review. The deterministic workflow remains available with the adapter disabled.
A match describes a relationship between values and cannot establish identity
or ownership. This experiment provides training and evaluation assets.

## Synthetic labels

The generator writes `forensiciq-synthetic-v2` with the original tasks plus
`extract_entities` and `suggest_matches`. Every row includes `task`, `input`,
`output`, `split`, and `id`. The manifest records SHA-256 checksums and row
counts for train, validation, and test. Assignment is by case family.

- Extraction input is one noisy line. Each output includes the kind, verbatim
  raw substring, normalized value, and zero-based half-open Unicode character
  offsets. INR amounts are integer minor units. Transaction IDs and account
  numbers require an explicit label and retain their leading zeros. Hard
  negatives produce an empty list.
- Match input is a list of evidence snippets with IDs. Each positive suggestion
  carries a tier and reason code plus raw values tied to distinct evidence IDs.
  Equal INR minor units are `exact`. Last-ten phone digits, equal URL hosts, and
  transaction IDs that agree after leading-zero removal are `normalized`.
  One-edit emails, UPI handles shared across different PSPs, and distinct IPs in
  the same /24 are `near`. An unrelated fixture yields tier and reason `none`
  with empty values. These tiers describe the fixture's comparison rules.

Inputs use invented names, reserved `example.test` domains, documentation
IPv4 ranges, and fabricated account and transaction values. The +91 numbers
are constructed from a fixed synthetic pattern and are for fixture use only.

## Run on Kaggle

1. Generate the four files locally in a new directory.

   ```powershell
   cargo run --locked -p forensiciq-training-data -- generate --seed 42 --cases 100 --out training/data/qlora-v2
   ```

2. Upload those files as a private Kaggle Dataset. Import
   [the QLoRA notebook](../training/notebooks/lora-experiment.ipynb) into a private
   Kaggle Notebook and attach the dataset via **Add Input**.
3. Select a T4 GPU and enable Internet in Kaggle for the pinned dependencies
   and the existing pinned revision of Qwen/Qwen3-4B-Instruct-2507. Run all cells.
   The notebook discovers the v2 manifest, checks the file hashes and counts,
   trains on train, and reports loss on validation.
4. Inspect `/kaggle/working/metrics.json`. It compares the same test prompts with
   the adapter disabled and enabled. Entity precision, recall and F1 require
   exact spans, kinds, and normalized values. Match tier accuracy requires a
   valid, grounded reply and compares the full list of tiers per row. JSON,
   format, and citation scores track syntax, structure, and source grounding.
   The run also saves adapter weights and `metadata.json`.

## Limits

Held-out families share templates and fixture conventions with training.
Scores measure performance on these synthetic inputs and give no estimate of
real-world extraction or matching accuracy. The notebook's format and citation
checks measure reply structure and verbatim grounding. Application validation
must still establish that every candidate meets the deterministic rules.
