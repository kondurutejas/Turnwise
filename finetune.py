"""Local Qwen3 QLoRA for Turnwise. No remote training or automatic deployment."""
import argparse
import json
import os
import subprocess
import sys
from datetime import datetime
from pathlib import Path

import dataset

ROOT = Path(__file__).resolve().parent
MODEL = ROOT / "training/models/qwen3-8b-4bit"
RUNS = ROOT / "training/runs"
REVISION = "545dc4251c05440727734bcd94334791f6ab0192"
MAX_LENGTH = 2048
os.environ.update(HF_HUB_OFFLINE="1", HF_HUB_DISABLE_TELEMETRY="1",
                  TOKENIZERS_PARALLELISM="false", PYTHONUNBUFFERED="1")
os.umask(0o077)


def demo():
    # Dedicated fixtures. Never read or change the annotation database here.
    def example(text, rule=None, reason="", suggestion=""):
        events = [dict(turn="2", rule=rule, reason=reason, suggestion=suggestion)] if rule else []
        return dataset.chat(dict(role="Support", language="English", text=text,
            group="fixture", approved=False, events=events, split="train"))
    return dict(train=[
        example("Customer: The label printer is blank.\nEmployee: Does a test page print correctly?",
                "diagnosis", "A test page helps isolate the printer from the application.",
                "Check whether the fault affects other applications."),
        example("Customer: The label is blue.\nEmployee: Yes, that is the color shown.")],
        validation=[example("Customer: The scanner stopped.\nEmployee: Is the power light on?",
                "diagnosis", "The question checks whether the scanner has power.",
                "Ask whether any other lights are flashing.")],
        test=[example("Customer: Does the receipt have a date?\nEmployee: Yes.")])


def config(folder, count, epochs):
    steps = count * epochs
    return dict(model=str(MODEL), data=str(folder/"data"), adapter_path=str(folder/"adapter"),
                train=True, fine_tune_type="lora", num_layers=8, batch_size=1, iters=steps,
                seed=42, learning_rate=0.00005, max_seq_length=MAX_LENGTH, mask_prompt=True,
                grad_checkpoint=True, steps_per_report=min(5, steps), steps_per_eval=count,
                save_every=max(50,count), val_batches=-1,
                lora_parameters=dict(rank=8, scale=16.0, dropout=0.0,
                                     keys=["self_attn.q_proj","self_attn.v_proj"]))


def check_lengths(splits):
    from transformers import AutoTokenizer
    tokenizer = AutoTokenizer.from_pretrained(str(MODEL), local_files_only=True)
    maximum = 0
    for split, rows in splits.items():
        for i, row in enumerate(rows,1):
            messages = row["messages"]
            if any("<|im_" in m["content"] for m in messages):
                raise ValueError(f"Remove special chat markers from {split} record {i}.")
            tokens = tokenizer.apply_chat_template(messages, return_dict=False)
            prefix = tokenizer.apply_chat_template(messages[:-1], add_generation_prompt=True,
                                                    return_dict=False)
            if tokens[:len(prefix)] != prefix or len(tokens) <= len(prefix):
                raise ValueError(f"Chat template mismatch in {split} record {i}.")
            maximum = max(maximum, len(tokens))
            if len(tokens) > MAX_LENGTH:
                raise ValueError(f"Shorten {split} record {i}: {len(tokens)} tokens exceeds {MAX_LENGTH}.")
    print("Longest formatted example:", maximum, "tokens", flush=True)


def prepare(splits, label, epochs):
    if not splits["train"]:
        raise ValueError("No approved training records. Review examples at http://127.0.0.1:8765/training")
    if not splits["validation"]:
        print("No approved validation records. No validation loss will be available.")
    check_lengths(splits)
    folder = RUNS / (label+"-"+datetime.now().strftime("%Y%m%d-%H%M%S-%f"))
    (folder/"data").mkdir(parents=True)
    for split, rows in splits.items():
        if rows:
            filename = "valid" if split=="validation" else split
            (folder/"data"/(filename+".jsonl")).write_text(
                "".join(dataset.encode(row)+"\n" for row in rows), encoding="utf-8")
    settings = config(folder, len(splits["train"]), epochs)
    (folder/"config.json").write_text(json.dumps(settings,indent=2))
    (folder/"revision.txt").write_text(REVISION+"\n")
    print("Run folder:",folder,flush=True)
    return folder


def invoke(folder, settings, name):
    path=folder/(name+".json")
    path.write_text(json.dumps(settings,indent=2))
    cmd=[sys.executable, "-m", "mlx_lm", "lora", "--config", str(path)]
    with (folder/(name+".log")).open("w") as log:
        with subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                              text=True, cwd=ROOT) as proc:
            for line in proc.stdout:
                print(line,end="",flush=True)
                log.write(line)
                log.flush()
            if proc.wait():
                raise ValueError(f"MLX failed. Check {log.name} in {folder}.")


def evaluate(folder):
    if not (folder/"data/test.jsonl").is_file():
        raise ValueError("No approved test examples in this run. Use a run with a held-out test split.")
    if not (folder/"adapter/adapters.safetensors").is_file():
        raise ValueError("No adapter found in the specified run.")
    for label, adapter in [("base",""),("adapted",str(folder/"adapter"))]:
        print("Evaluating",label,flush=True)
        invoke(folder,dict(test=True,model=str(MODEL),data=str(folder/"data"),
               adapter_path=adapter, batch_size=1, test_batches=-1, mask_prompt=True,
               max_seq_length=MAX_LENGTH),label)


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action",choices=["status","prepare","train","smoke","evaluate"])
    parser.add_argument("--epochs", type=int, choices=range(1,6), default=1)
    parser.add_argument("--run",type=Path,help="Run directory for evaluation")
    args=parser.parse_args()
    if args.action=="evaluate":
        if not args.run:
            parser.error("Pass --run training/runs/<run-folder>")
        return evaluate(args.run.resolve())
    smoke=args.action=="smoke"
    splits=demo() if smoke else dataset.export()
    print("Synthetic smoke only" if smoke else "Approved examples",
          {s:len(v) for s,v in splits.items()},flush=True)
    if args.action=="status":
        print("Local model:",MODEL, "ready" if (MODEL/"model.safetensors").is_file() else "missing")
        return
    folder=prepare(splits,"smoke" if smoke else args.action,1 if smoke else args.epochs)
    if args.action=="prepare":
        return
    if not (MODEL/"model.safetensors").is_file():
        raise ValueError("Missing MLX model. See training/MLX.md.")
    settings=json.loads((folder/"config.json").read_text())
    invoke(folder,settings,"fit")
    print("Adapter saved:",folder/"adapter",flush=True)
    if smoke:
        evaluate(folder)


if __name__=="__main__":
    try:
        main()
    except ValueError as exc:
        sys.exit(str(exc))
