**Phase 6 update** · Follow [the speaker and privacy guide](PRIVACY.md) for the additional models required at startup, privacy controls and automatic speaker labels. Playback is gated by privacy screening.

# Turnwise speech input

Open the [coach](http://127.0.0.1:8765/) after starting **Start Coach.command**. Refresh any tab that predates Phase 5.

1. Choose **Load sales demo** or a recording you have permission to process. For the demo use Sales and Telugu + English. The demo lives on this Mac only.
2. Click **Transcribe on Mac**. The local MLX worker loads a model for each job. Keep this tab open. The app handles one job at a time.
3. Replay the audio using the timestamp buttons. Assign each section to Employee, Customer, Colleague or Manager, or choose Skip. A section is a time interval, not a speaker identity. Place the cursor between two speakers’ words and click Split if necessary. The two sections retain the original playback start.
4. Correct names, words, amounts, negations and language switches. For the demo, the customer says “I need to order some notebooks for my team.” The employee says “మీకు ఎన్ని పుస్తకాలు కావాలి?”
5. Click **Use selected turns**. This copies only the labeled turns into the normal editor. Check the text before choosing **Review conversation**. Up to 40 turns or 3,500 characters fit in one review. To review another excerpt, reopen Transcribe audio and adjust Skip selections.
6. Clear audio releases the player and draft. Clear below the transcript clears the copied text and report separately.

## Scope

This is a local file workflow, with no microphone capture or automatic speaker identification. Only use authorized work recordings with personal content removed before importing. The entire selected file is processed before you can skip turns. No audio or transcript history is written by the speech feature. It does not send data to training or the library. The original file stays on disk. The player uses the browser’s own format support. Try WAV or MP3 if playback fails.

The worker reads the first audio stream with PyAV, converts to mono 16 kHz and runs MLX Whisper offline. Limit 50 MiB and 10 minutes. The task timeout is 15 minutes. English uses Turbo. Telugu and Auto use Large V3. Auto detects one language near the beginning. Mixed mode looks for pauses and chooses English or Telugu for each section using the first 30 seconds and a bilingual prompt for Telugu. It can miss switches within a sentence or transcribe English words in Telugu script. Timestamp boundaries are approximate. Unflagged text can still be wrong. Test with real reviewed samples before relying on scores.

## Reinstall if needed

Use the project directory on an Apple Silicon Mac with Python 3.13. Internet is needed only for initial installation. The checkpoints and environment are ignored by Git.

```sh
python3.13 -m venv .speech
.speech/bin/python -m pip install -r speech/requirements.txt
.speech/bin/python - <<'PY'
from huggingface_hub import snapshot_download
for folder, name, revision in [
    ("large","whisper-large-v3-mlx","49e6aa286ad60c14352c404340ded53710378a11"),
    ("turbo","whisper-large-v3-turbo","a4aaeec0636e6fef84abdcbe3544cb2bf7e9f6fb")]:
    snapshot_download("mlx-community/"+name, revision=revision,
                      local_dir="speech/models/"+folder,
                      allow_patterns=["config.json","weights.npz","weights.safetensors"])
PY
```
