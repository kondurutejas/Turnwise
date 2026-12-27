"""Cloud-only inference. No retry against local models or raw-content logging."""
import base64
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
    account,token=settings()
    endpoint=f"https://api.cloudflare.com/client/v4/accounts/{account}/ai/run/{model}"
    request=urllib.request.Request(endpoint,json.dumps(body).encode(),
        {"Authorization":"Bearer "+token,"Content-Type":"application/json"})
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


def transcribe(raw,mode,live):
    if live:
        buf=io.BytesIO()
        with wave.open(buf,"wb") as audio:
            audio.setparams((1,2,16000,0,"NONE","NONE"))
            audio.writeframes(raw)
        raw=buf.getvalue()
    body=dict(audio=base64.b64encode(raw).decode(),task="transcribe",
              condition_on_previous_text=False,vad_filter=True,log_prob_threshold=-0.8)
    if mode in ("en","te"):
        body["language"]=mode
    output=infer(SPEECH,body)
    text=(output.get("text") or "").strip()
    if not text or re.search(r"(.{2,40})\1{3,}",text):
        return {"blocked":"uncertain"}
    for segment in output.get("segments") or []:
        if (segment.get("no_speech_prob",0)>0.85 or segment.get("avg_logprob",0)<-0.8
            or segment.get("compression_ratio",0)>2.4):
            return {"blocked":"uncertain"}
    return dict(model=SPEECH,segments=[dict(speaker="Excerpt",text=text,flagged=False)])
