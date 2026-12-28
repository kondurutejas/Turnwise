"""Cloud-only inference. No retry against local models or raw-content logging."""
import base64
import threading
from concurrent.futures import ThreadPoolExecutor
import io
import json
import os
import re
import urllib.request
import wave

ACTIVE = os.environ.get("TURNWISE_MODE") == "cloud"
CHAT="@cf/meta/llama-3.3-70b-instruct-fp8-fast"
SPEECH="@cf/openai/whisper-large-v3-turbo"
EMBED="@cf/baai/bge-m3"


def settings():
    account=os.environ.get("CF_ACCOUNT_ID","")
    token=os.environ.get("CF_AI_TOKEN","")
    if not re.fullmatch("[a-fA-F0-9]{32}",account) or not token:
        raise RuntimeError("Missing Cloudflare Workers AI credentials")
    if os.environ.get("TURNWISE_FREE_PLAN")!="confirmed":
        raise RuntimeError("Confirm Workers Free with standard billing before enabling inference")
    return account,token


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,*args):
        raise OSError("Unexpected inference redirect")


def infer(model,body):
    return request_model(model,json.dumps(body).encode(),"application/json")


def request_model(model,content,mime):
    account,token=settings()
    endpoint=f"https://api.cloudflare.com/client/v4/accounts/{account}/ai/run/{model}"
    request=urllib.request.Request(endpoint,content,
        {"Authorization":"Bearer "+token,"Content-Type":mime})
    with urllib.request.build_opener(NoRedirect()).open(request,timeout=12) as response:
        doc=json.load(response)
    if not doc.get("success") or not isinstance(doc.get("result"),dict):
        raise OSError("Cloud inference unavailable")
    return doc["result"]


def run(path,payload):
    if path=="embed":
        return {"embeddings":infer(EMBED,{"text":payload["input"],"truncate":False})["data"]}
    if path!="chat":
        raise ValueError("Unsupported cloud operation")
    options=payload.get("options",{})
    output=infer(CHAT,dict(messages=payload["messages"],temperature=0,
        max_tokens=options.get("num_predict",512),
        response_format={"type":"json_schema","json_schema":payload["format"]}))
    answer=output.get("response")
    if isinstance(answer,str):
        answer=json.loads(answer)
    if not isinstance(answer,dict) or output.get("finish_reason") not in (None,"stop"):
        raise ValueError("Incomplete structured response")
    return {"message":{"content":json.dumps(answer)},"done_reason":"stop",
            "prompt_eval_count":(output.get("usage") or {}).get("prompt_tokens",0)}


def first_pass(audio):
    result=request_model("@cf/deepgram/nova-3?detect_language=true&punctuate=true",
                         audio,"audio/wav")
    channel=result.get("results",result)["channels"][0]
    best=channel["alternatives"][0]
    text=best["transcript"].strip()
    if not text or not re.search(r"[a-zA-Zఆ-హఅ-ఔअ-ह]",text):
        return {"blocked":"uncertain"}
    telugu_signal=(channel.get("detected_language")=="te"
                   or re.search(r"[ఀ-౿ऀ-ॿ]",text)
                   or re.search(r"\b(?:chesi|cheyandi|cheyyandi|nenu|meeru|naku|naaku|ivvandi|andi|kosam|malli|chudandi|matladali)\b",text,re.I))
    if telugu_signal:
        return text
    if float(best.get("confidence",1))<0.78:
        return {"blocked":"uncertain"}
    return dict(model="@cf/deepgram/nova-3",segments=[dict(speaker="Excerpt",text=text,flagged=False)])


# At most one speculative request per server. Never queue stale microphone blocks.
_speculator = ThreadPoolExecutor(max_workers=1,thread_name_prefix="speech")
_slot = threading.BoundedSemaphore(1)


def transcribe(raw,mode,live):
    if live:
        buf=io.BytesIO()
        with wave.open(buf,"wb") as audio:
            audio.setparams((1,2,16000,0,"NONE","NONE"))
            audio.writeframes(raw)
        raw=buf.getvalue()
    if not live or mode not in ("auto","mixed","en"):
        return whisper(raw,mode,False)
    future=None
    if mode!="en" and _slot.acquire(False):
        try:
            future=_speculator.submit(whisper,raw,"te",True)
        except BaseException:
            _slot.release()
            raise
        future.add_done_callback(lambda _: _slot.release())
    try:
        try:
            first=first_pass(raw)
        except (IndexError,AttributeError,KeyError,TypeError) as exc:
            raise ValueError("Invalid speech result") from exc
        if isinstance(first,dict):
            return first
        from privacy import guard
        if guard(first)=="private":
            return dict(model="@cf/deepgram/nova-3",segments=[dict(speaker="Excerpt",text=first,flagged=False)])
        result=future.result() if future else whisper(raw,"te",True)
        if result.get("segments"):
            result["alternate"]=first
        return result
    finally:
        if future:
            future.cancel()


def whisper(raw,mode,alternate):
    body=dict(audio=base64.b64encode(raw).decode(),task="transcribe",
              condition_on_previous_text=False,vad_filter=True,log_prob_threshold=-0.8)
    if alternate:
        body.update(language="te",initial_prompt="తెలుగు సంభాషణ. English words in English.")
    elif mode in ("en","te"):
        body["language"]=mode
    output=infer(SPEECH,body)
    text=(output.get("text") or "").strip()
    if not text or re.search(r"(.{2,40})\1{3,}",text):
        return {"blocked":"uncertain"}
    for segment in output.get("segments") or []:
        if (segment.get("no_speech_prob",0)>0.85 or segment.get("avg_logprob",0)<-0.8
            or segment.get("compression_ratio",0)>2.4):
            return {"blocked":"uncertain"}
    result=dict(model=SPEECH,segments=[dict(speaker="Excerpt",text=text,flagged=False)])
    return result
