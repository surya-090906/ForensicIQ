# Kaggle and Hugging Face setup

Kaggle Notebooks provide a GPU for experiments and transfer learning.
Hugging Face Hub provides versioned model weights, tokenizers, and optional
datasets. The Rust application will call a local inference runtime after an
artifact is approved; it does not need a Kaggle account or Hugging Face token
to serve cases.

## Where to put each token

| Credential | Create it here | Paste or store it here |
| --- | --- | --- |
| Hugging Face | [Settings → Access Tokens](https://huggingface.co/settings/tokens). Use a read token or a fine-grained token scoped to the approved model or dataset. | In the Kaggle notebook editor, **Add-ons → Secrets → Add a new secret**. Set the label to `HF_TOKEN`, paste the token into **Value**, and enable access for that notebook. The public default model does not require a token. |
| Kaggle | [Settings → API → Generate New Token](https://www.kaggle.com/settings/api). | For the Kaggle CLI on Windows, paste the token as the only line in `%USERPROFILE%\.kaggle\access_token`, outside this repo, or set `KAGGLE_API_TOKEN` in the calling process. You can instead use `kaggle auth login`. For a Kaggle API call from inside a notebook, use **Add-ons → Secrets** with label `KAGGLE_API_TOKEN`; the notebook code must retrieve it explicitly. |

You do not need a Kaggle API token to sign in, run the notebook, or attach a
dataset through Kaggle's **Add Input** UI. The current token setup assumes an
up-to-date Kaggle CLI. If you use legacy Kaggle credentials instead, the
downloaded file goes in `%USERPROFILE%\.kaggle\kaggle.json`. Never paste a token
into chat, notebook source, GitHub files, or terminal commands saved in history.

### Local `.env` alternative

In the repository root, copy [`.env.example`](../.env.example) to `.env` if the
file does not already exist. Paste tokens after `HF_TOKEN=` and
`KAGGLE_API_TOKEN=`; leave unused values blank. Git ignores `.env`. Load it only
for the local command that needs it, for example:

```powershell
uv run --no-project --env-file .env --with kaggle --with six kaggle kernels list --mine
```

The `.env` file stays on the local side of the workflow. To use a Hugging Face
token from a hosted notebook, paste it into the notebook's **Add-ons → Secrets**
entry named `HF_TOKEN`.

## Run the baseline notebook

1. Import [`training/notebooks/model-smoke.ipynb`](../training/notebooks/model-smoke.ipynb)
   into a private Kaggle Notebook through **File → Import Notebook**. The file
   chooser under **Add Input → Upload** is for datasets and is not needed here.
2. Enable Internet and run the `check_hf_token()` cell to verify the Kaggle
   secret before starting a GPU. It accepts `HF_TOKEN` (preferred) or `HF_Token`
   and reports the result without printing the token or account. The next cell
   downloads the public benchmark without a file upload or API token.
3. Select a GPU accelerator for the remaining cells. The model cell downloads a pinned revision of
   [Qwen3-4B-Instruct-2507](https://huggingface.co/Qwen/Qwen3-4B-Instruct-2507)
   without sending a token and runs one synthetic source-selection task.
   Record load/generation success and whether the model selected the expected
   source. This notebook does not train an adapter or measure application accuracy.

## Dataset sources

| Source | Use |
| --- | --- |
| [SQuAD 2.0](https://huggingface.co/datasets/rajpurkar/squad_v2), CC BY-SA 4.0 | Public evaluation data for passage-grounded answers and abstention. The notebook fetches the pinned validation Parquet and verifies its SHA-256. It is general English reading comprehension; its scores do not establish forensic accuracy. |
| [PaySim on Kaggle](https://www.kaggle.com/datasets/ealaxi/paysim1), CC BY-SA 4.0 in Kaggle's dataset metadata | Optional synthetic financial field and transaction-pattern reference. Attach it via **Add Input** by searching for `ealaxi/paysim1` if benchmarking financial parsing. It does not contain source-citation labels; keep it separate from supervision. |
| ForensicIQ synthetic JSONL | Rust-generated starter examples for source selection and abstention. The 240 fictional cases include distinct train/validation/test scenario templates and use `messages` records. They are deliberately simple prompts; use independent reviewed cases before making accuracy claims. |

To generate the task-specific JSONL for a training notebook, run the following
from the repository root. The destination must not already exist.

```powershell
New-Item -ItemType Directory -Force data/training | Out-Null
cargo run --locked -p forensiciq-training-data -- data/training/forensiciq-synthetic.jsonl
```

## Generate the QLoRA corpus

Use a new output directory under the ignored `training/data/` path.

```powershell
cargo run --locked -p forensiciq-training-data -- generate --seed 42 --cases 100 --out training/data/qlora-v2
```

The generator deduplicates records before assigning whole synthetic case
families to train, validation, and test in roughly 70/15/15 proportions.
`manifest.json` records the dataset version, seed, row counts, family IDs, and
split checksums. Version 2 adds entity extraction and match-suggestion drafting.
Manually upload all four files as a **private Kaggle Dataset**. Attach it to
[`lora-experiment.ipynb`](../training/notebooks/lora-experiment.ipynb) with
**Add Input** and select a T4 GPU. The notebook finds the v2 manifest in
the attached inputs and verifies each split. Compare base and adapter test
scores in `/kaggle/working/metrics.json`. The run metadata includes a
synthetic-regression verdict. See [Extraction model experiment](extraction-model.md)
for label conventions and limits.

## Training and local runtime

- **Rust:** generate and validate synthetic corpora, define fixture splits and
  evaluation contracts, and implement ingestion, retrieval, provenance, review,
  and the local inference client.
- **Python on Kaggle:** use Transformers and PEFT to establish a baseline and
  then train a LoRA or QLoRA adapter on reviewed synthetic records. Kaggle and
  Hugging Face are both options for discovering data; check each dataset's
  license and intended use, pin its version, and record a checksum. Use approved
  public artifacts for parser evaluation where permitted. Cloud training uses
  synthetic records only.
- **Local inference:** compare the adapter against the base model on held-out
  cases before release. Download the adapter from private Kaggle notebook
  outputs; a read-only Hugging Face token cannot publish it. Record the base
  revision, chat template, dataset split, and artifact hashes. After conversion
  or quantization, rerun the same fixed prompts in `llama.cpp` and compare
  structured outputs, citation support, and abstentions with the Kaggle run.
  Store approved artifacts outside Git. Rust calls `llama.cpp` over loopback
  and validates drafts and citations; the case workflow stays usable offline.

## Optional Groq fallback

`GROQ_API_KEY` in `.env` (placeholder in `.env.example`) enables a hosted backup
for model suggestions when the local or Kaggle-trained model is unavailable. Rules:
synthetic or minimized input only, never real evidence; output is a draft that
deterministic checks and human review still gate; the app must work with the key
blank. Create a key at https://console.groq.com/keys and keep it out of Git.
