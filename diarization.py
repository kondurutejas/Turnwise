"""Per-recording speaker clustering, without enrollment or saved voiceprints."""
from pathlib import Path

MODELS = Path(__file__).resolve().parent / "speech/models/speakers"


def intervals(audio):
    import sherpa_onnx as onnx
    config = onnx.OfflineSpeakerDiarizationConfig(
        segmentation=onnx.OfflineSpeakerSegmentationModelConfig(
            pyannote=onnx.OfflineSpeakerSegmentationPyannoteModelConfig(
                model=str(MODELS/"segmentation.onnx")), num_threads=2),
        embedding=onnx.SpeakerEmbeddingExtractorConfig(
            model=str(MODELS/"titanet.onnx"),num_threads=2),
        clustering=onnx.FastClusteringConfig(threshold=0.52),
        min_duration_on=0.16, min_duration_off=0.24)
    engine=onnx.OfflineSpeakerDiarization(config)
    result=engine.process(audio)
    return [(s.start,s.end,s.speaker) for s in result.sort_by_start_time()]


def boundaries(turns, duration):
    """Keep silence in the audio. Reject short or overlapping changes we cannot attribute."""
    names={}
    spans=[]
    start=0.0
    previous=None
    end=0.0
    for a,b,who in turns:
        if b<=a or a<0:
            return []
        names.setdefault(who, "Speaker "+str(len(names)+1))
        if previous is not None and who!=previous:
            if a < end-0.10:
                return []
            stop=(a+end)/2
            spans.append((start,stop,names[previous]))
            start=stop
        end=max(end,b)
        previous=who
    if previous is not None:
        spans.append((start,duration,names[previous]))
    if any(b-a<0.40 for a,b,_ in spans):
        return []
    return spans
