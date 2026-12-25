# Phase 4 · Fine-tune Qwen3-8B on Apple Silicon

The installed pipeline uses Apple Metal and MLX-LM. It freezes the local [4-bit Qwen3-8B checkpoint](https://huggingface.co/mlx-community/Qwen3-8B-4bit) and trains small LoRA adapters. No API key, cloud GPU or paid service is needed. Power and storage are local costs.

## First training run

1. Open **Train Qwen.command** in the project folder. Option 3 opens the training editor. If the coach is stopped, this option starts it.
2. Open [Training data](http://127.0.0.1:8765/training). Review drafts or add a [new example](README.md). Use authorized, de-identified work examples. Verify speaker turns, language and feedback. Check the review box and click **Approve & save**. Keep related translations in one scenario and split.
3. Approve records across train, validation and test. Only approved train records update weights. Without validation records you cannot monitor validation loss. Without test records you cannot run the held-out comparison. For a first experiment, include diverse examples from every language and role. The 30 starter scenarios alone cannot establish accuracy.
4. Open **Train Qwen.command** again and choose **2**. Keep the Mac awake and Terminal open. This trains one pass on the current approved training data. Close other GPU-heavy tasks if necessary. Option **1** is a separate two-step smoke check with disposable synthetic data.
5. Keep the printed run folder. Every run starts from the same frozen model and creates a separate adapter. Existing runs and the Ollama coach remain unchanged.

## Terminal alternative

From the project directory, run the following commands. Prepare is optional. Training always takes a fresh snapshot directly from the editor database.

```sh
cd ~/Downloads/Turnwise
.mlx/bin/python finetune.py status
.mlx/bin/python finetune.py prepare
.mlx/bin/python finetune.py train --epochs 1
```

The training snapshot uses train.jsonl, valid.jsonl and test.jsonl as expected by MLX. Empty splits are omitted. Validation examples never enter gradient updates. Settings are batch size 1, rank 8, scale 16, top eight layers, query and value projections, gradient checkpointing, prompt masking and learning rate 0.00005. Overlong examples stop preparation instead of being silently clipped. Start with one pass and compare validation loss before increasing epochs. MLX runs without PyTorch, so a Transformers notice about PyTorch being absent is expected.

## Compare results

Set RUN to the directory printed by train. This shortcut selects the newest train run in zsh after a successful training run.

```zsh
runs=(training/runs/train-*(/om))
RUN="$runs[1]"
echo "$RUN"
.mlx/bin/python preview_adapter.py --role Support --run "$RUN" <<'CHAT'
Customer: I cannot print my invoice.
Employee: Does the printer work in other apps?
CHAT
```

Omit --run to preview the MLX base model. This experimental preview uses a JSON example and prefix, without the app's privacy gate, retrieval or constrained decoder. Use synthetic text. Invalid output can still occur. Compare the rule, speaker attribution, unsupported deductions and advice across independent English, Telugu and mixed examples.

After selecting the adapter using validation data, compare both models on the held-out test split once.

```sh
.mlx/bin/python finetune.py evaluate --run "$RUN"
```

Read base.log and adapted.log in that run. Lower test loss means the model assigned more probability to the reference responses. It does not measure coaching fairness or factual correctness. The starter test split has only three independent scenarios. Do not treat a smoke run as a production model.

## Files and privacy

Each timestamped folder under training/runs stores unencrypted data snapshots, settings, logs and adapter/adapters.safetensors plus adapter_config.json. These files and training/models are ignored by Git. Approval changes do not remove previous snapshots or unlearn trained examples. Protect them like source data. The trainer forces Hugging Face offline mode locally.

## Rebuild only if needed

From the project root on Apple Silicon with Python 3.13, use an internet connection for initial setup.

```sh
python3.13 -m venv .mlx
.mlx/bin/python -m pip install -r training/mlx-requirements.txt
.mlx/bin/python -c 'from huggingface_hub import snapshot_download; snapshot_download("mlx-community/Qwen3-8B-4bit",revision="545dc4251c05440727734bcd94334791f6ab0192",local_dir="training/models/qwen3-8b-4bit",allow_patterns=["*.json","*.safetensors","*.jinja","merges.txt"])'
.mlx/bin/python finetune.py smoke
```
