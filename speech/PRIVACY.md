# Phase 6 · Local speaker and privacy checks

Open **Start Coach.command**, then the [employee coach](http://127.0.0.1:8765/) and the [admin privacy monitor](http://127.0.0.1:8766/) on this Mac. Refresh older tabs. The monitor shows the latest check of this single local coach, not a live microphone or a team directory.

## Try both outcomes

1. In the coach click **Load sales demo** and **Transcribe on Mac**. For this demo Speaker 1 is the customer and Speaker 2 is the employee. Confirm both roles. Selecting a role also fills unassigned sections for the same voice. Correct individual labels or use Split if necessary.
2. Select **Use selected turns** and check the transcript before scoring. The admin view only displays review status.
3. To simulate a private exchange, replace the transcript with the synthetic lines below and click **Review conversation**.

       Colleague: Are you coming to the meeting?
       Employee: మా అమ్మ hospital లో ఉంది.

4. The coach clears the draft and blocks the report. The monitor should say **Personal conversation detected** and **Listening unavailable**. The monitor polls every 1.2 seconds. It stays on the latest result until another review, a manual status change or a server restart.
5. **Pause for privacy** clears the employee view, prevents new review requests and discards late results. A running model call may finish locally. **Resume review** returns to idle. Pausing affects coaching, not the separate library or annotation tools.

## What stays private

The admin service on port 8766 serves a page and a state value. It does not expose recordings, playback, transcripts, employee scores or identifiers. Both services bind to loopback. This is not access control between people sharing one Mac account. Anyone with access to the employee app or original recordings may still see those materials. Do not expose either service on a network. A multi-user deployment needs separate authenticated employee and admin access.

Use only authorized work excerpts. Remove personal content before importing. The full file must be processed locally to detect sensitive material. No speaker templates or recording history are saved by this workflow. The original file remains where it was. Personal or unclear results withhold the whole review, including work portions. A classifier can make mistakes in either direction. Treat privacy status as advisory, never as employee performance evidence.

## How it works

Sherpa-ONNX groups speech using pyannote segmentation 3.0 and NVIDIA TitaNet Large. Anonymous speaker numbers restart with each upload. This is diarization, not voice identification or clean audio tracks. Short turns, background noise, overlapping voices and language changes can lead to errors. Overlap above the configured tolerance or unclear boundaries can block review.

Whisper transcribes the detected turns. Multilingual cues and local Qwen3-8B check text before returning a draft and again before scoring edited input. Only a clear business/work decision passes. Unclear or failed privacy checks suppress content. The admin audio path stays disabled regardless of model accuracy. The simulated samples are not a benchmark.

## Restore the local models on another Mac

Install the speech environment and Whisper weights from [the speech guide](README.md). Run from the Turnwise directory with network access during setup.

```sh
mkdir -p speech/models/speakers
cd speech/models/speakers
curl -fLsS https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-segmentation-models/sherpa-onnx-pyannote-segmentation-3-0.tar.bz2 -o segmentation.tar.bz2
tar -xOf segmentation.tar.bz2 sherpa-onnx-pyannote-segmentation-3-0/model.onnx > segmentation.onnx
curl -fLsS https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-recongition-models/nemo_en_titanet_large.onnx -o titanet.onnx
shasum -a 256 -c <<'HASHES'
220ad67ca923bef2fa91f2390c786097bf305bceb5e261d4af67b38e938e1079  segmentation.onnx
d51abcf31717ef28162f26acb9d44dd4127c3d44c9b8624f699f3425daca8e77  titanet.onnx
HASHES
```

Model credits and usage terms are available from [Sherpa-ONNX](https://k2-fsa.github.io/sherpa/onnx/speaker-diarization/index.html), [pyannote](https://huggingface.co/pyannote/segmentation-3.0) and [NVIDIA TitaNet Large](https://huggingface.co/nvidia/speakerverification_en_titanet_large). The local copies are converted ONNX models from Sherpa-ONNX. Keep the upstream notices and attribution with any distribution.
