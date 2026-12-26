"""Private subprocess. Accept audio on stdin and emit only structured JSON."""
import io
import re
import json
from pathlib import Path
import sys
import av
import numpy as np

MODEL = Path(__file__).resolve().parent / "speech/models/turbo"
RATE = 16000
DURATION = 600


class AudioError(ValueError):
    pass


def decode(raw):
    blocks = []
    total = 0
    try:
        with av.open(io.BytesIO(raw),options={"protocol_whitelist":"none"}) as source:
            if not source.streams.audio:
                raise AudioError("No audio track found.")
            stream = source.streams.audio[0]
            resampler = av.AudioResampler(format="fltp",layout="mono",rate=RATE)
            def append(frame):
                nonlocal total
                for item in resampler.resample(frame):
                    total += item.samples
                    if total > RATE*DURATION:
                        raise AudioError("Choose an excerpt up to 10 minutes.")
                    blocks.append(item.to_ndarray().reshape(-1))
            for frame in source.decode(stream):
                append(frame)
            append(None)
    except AudioError:
        raise
    except Exception:
        raise AudioError("Cannot read this audio. Try an unprotected WAV, MP3 or M4A file.")
    if total < RATE//3:
        raise AudioError("Recording too short. Choose a longer spoken excerpt.")
    samples = np.concatenate(blocks)
    if not np.isfinite(samples).all() or np.max(np.abs(samples)) < 0.0001:
        raise AudioError("No audible signal. Check the recording.")
    return samples


def windows(audio,mode):
    # Pause-based chunking helps language changes, but does not identify speakers.
    start=0
    if mode=="mixed":
        step=RATE//50
        frames=audio[:len(audio)//step*step].reshape(-1,step)
        power=np.sqrt(np.mean(frames**2,axis=1))
        quiet=power < np.clip(np.percentile(power,85)*0.06,0.0006,0.01)
        edges=np.diff(np.r_[False,quiet,False].astype(int))
        for a,b in zip(np.flatnonzero(edges==1),np.flatnonzero(edges==-1)):
            cut=int((a+b)//2)*step
            if b-a>=23 and cut-start>=RATE*1.35 and len(audio)-cut>=RATE:
                part=audio[start:cut]
                if np.max(np.abs(part))>0.0001:
                    yield start/RATE,part
                start=cut
    if np.max(np.abs(audio[start:]))>0.0001:
        yield start/RATE,audio[start:]


def speaker_windows(audio, mode, spans):
    for a,b,name in spans:
        for offset,part in windows(audio[round(a*RATE):round(b*RATE)],mode):
            yield a+offset,part,name


def transcribe(raw, mode, live=False):
    if live:
        audio=np.frombuffer(raw,dtype="<i2").astype(np.float32)/32768
        peak=float(np.max(np.abs(audio)))
        if peak < 0.0001:
            return {"blocked":"uncertain"}
        audio *= min(6.0,0.85/peak)
        spans=[(0,len(audio)/RATE,"Excerpt")]
    else:
        audio = decode(raw)
        from diarization import intervals, boundaries
        spans=boundaries(intervals(audio),len(audio)/RATE)
    if not spans:
        return {"blocked":"uncertain"}
    import mlx_whisper
    import mlx.core as mx
    from mlx_whisper.transcribe import ModelHolder,log_mel_spectrogram,pad_or_trim,N_FRAMES,N_SAMPLES
    model_dir=MODEL if live or mode=="en" else MODEL.parent/"large"
    seconds=len(audio)/RATE
    segments=[]
    languages=set()
    for offset,part,speaker in speaker_windows(audio,"auto" if live else mode,spans):
        before=len(segments)
        language=mode if mode in ("te","en") else None
        if mode=="mixed":
            model=ModelHolder.get_model(str(model_dir),mx.float16)
            mel=log_mel_spectrogram(part[:N_SAMPLES],n_mels=model.dims.n_mels,padding=N_SAMPLES)
            features=pad_or_trim(mel,N_FRAMES,axis=-2).astype(mx.float16)
            if live:
                features=model.encoder(features[None])[0]
            _,probs=model.detect_language(features)
            language="en" if probs["en"]>probs["te"] else "te"
        if live and mode=="mixed":
            from mlx_whisper.decoding import decode as decode_features
            decoded=decode_features(model,features,language=language,without_timestamps=True)
            words=decoded.text.strip()
            if (not words or decoded.no_speech_prob>0.85 or decoded.avg_logprob < -0.8
                    or decoded.compression_ratio>2.4 or re.search(r"(.{2,40})\1{3,}",words)):
                return {"blocked":"uncertain"}
            return dict(seconds=seconds,language=language,model="Whisper Turbo",
                        segments=[dict(start=0,end=seconds,text=words,flagged=False,speaker=speaker)])
        hint=None if live else "మీ account లో login అయ్యారా? Please try again. మీరు ఏ browser use చేస్తున్నారు?" if mode=="mixed" and language=="te" else None
        result=mlx_whisper.transcribe(part,path_or_hf_repo=str(model_dir),language=language,
            initial_prompt=hint,task="transcribe",temperature=0.0,condition_on_previous_text=False,verbose=None)
        languages.add(result["language"])
        for s in result["segments"]:
            words=" ".join(s["text"].split())
            if not words or s["no_speech_prob"]>0.85:
                continue
            flagged=bool(s["avg_logprob"] < -0.8 or s["compression_ratio"]>2.4
                         or re.search(r"(.{2,40})\1{3,}",words))
            end=offset+len(part)/RATE
            segments.append(dict(start=round(min(end,offset+max(0,s["start"])),2),
                     end=round(min(end,offset+s["end"]),2),text=words,flagged=flagged,speaker=speaker))
        if before==len(segments):
            return {"blocked":"uncertain"}
    if not segments:
        raise AudioError("No clear speech detected. Try a clearer clip or another language.")
    return dict(seconds=round(seconds,2),language=" / ".join(sorted(languages)),segments=segments,
                model="Whisper Turbo" if live or mode=="en" else "Whisper Large V3")


if __name__=="__main__" and sys.argv[1:]==["serve"]:
    while header:=sys.stdin.buffer.read(4):
        size=int.from_bytes(header,"big")
        if size not in (*range(57600,64001,640),*range(115200,128001,640),*range(172800,192001,640),80000,256000):
            break
        try:
            response=transcribe(sys.stdin.buffer.read(size),"mixed",True)
        except AudioError as exc:
            response={"error":str(exc)}
        print(json.dumps(response),flush=True)
        del response
elif __name__=="__main__":
    try:
        print(json.dumps(transcribe(sys.stdin.buffer.read(),sys.argv[1],sys.argv[2:]==["live"])))
    except AudioError as exc:
        print(json.dumps({"error":str(exc)}))
