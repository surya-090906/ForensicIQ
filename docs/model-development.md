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
   into a private Kaggle Notebook. Select a GPU accelerator and enable Internet
   for installing the pinned packages and downloading the public model.
2. Run the notebook. It downloads a pinned revision of
   [Qwen3-4B-Instruct-2507](https://huggingface.co/Qwen/Qwen3-4B-Instruct-2507)
   and attempts one synthetic source-selection task. Leave `USE_HF_SECRET`
   off for the public model; enable it only if testing with an approved
   private or gated repository. A gated repository may also require you to
   accept its terms on Hugging Face.
3. Record whether the download, load, and generation succeeded and whether the
   predicted source ID matched the fixture. This proves the download and GPU
   path when run successfully. It neither trains an adapter nor measures
   application accuracy.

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
