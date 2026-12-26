"""Boundary between the Turnwise web process and the isolated MLX environment."""
import json
import os
from pathlib import Path
import subprocess

ROOT = Path(__file__).resolve().parent
PYTHON = ROOT/".speech/bin/python"
MODEL = ROOT/"speech/models/turbo"
LIMIT = 50 * 1024**2
MODES = ("auto","en","te","mixed")


def ready():
    return PYTHON.is_file() and all((MODEL.parent/f).is_file() for f in
        ("turbo/config.json","turbo/weights.safetensors","large/config.json","large/weights.npz"))


def run(raw,mode,live=False):
    if mode not in MODES:
        raise ValueError("Select English, Telugu, mixed or auto.")
    if not 0 < len(raw) <= LIMIT:
        raise ValueError("Select a nonempty audio file up to 50 MB.")
    if not ready():
        raise ValueError("Local speech model missing. See speech/README.md.")
    try:
        result = subprocess.run([str(PYTHON),str(ROOT/"speech_worker.py"),mode] + (["live"] if live else []),
            cwd=ROOT, input=raw, capture_output=True, timeout=14 if live else 900,
            env={**os.environ,"HF_HUB_OFFLINE":"1","HF_HUB_DISABLE_TELEMETRY":"1",
                 "TRANSFORMERS_OFFLINE":"1","PYTHONNOUSERSITE":"1"}, check=True)
        data = json.loads(result.stdout)
    except subprocess.TimeoutExpired:
        raise ValueError("Transcription timed out. Try a shorter recording.")
    except (OSError,subprocess.CalledProcessError,ValueError):
        raise ValueError("Local transcription failed. Try a shorter WAV or restart Turnwise.")
    if "error" in data:
        raise ValueError(data["error"])
    return data
