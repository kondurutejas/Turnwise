"""Reads speech on this Mac for the demo. Only reachable from this Mac. Keeps nothing."""
import base64, itertools, json, queue, threading, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import numpy as np, mlx_whisper

MODEL = str(Path(__file__).resolve().parents[2] / 'speech/models/turbo')
jobs, order = queue.PriorityQueue(), itertools.count()

def work():
    while True:
        rank, _, asked, sound, options, done, out = jobs.get()
        try:
            if rank and time.time() - asked > 8: raise TimeoutError('late')
            r = mlx_whisper.transcribe(sound, path_or_hf_repo=MODEL, condition_on_previous_text=False, temperature=0.0, verbose=None, **options)
            out.update(text=r['text'].strip(), language=r['language'], segments=[{'no_speech_prob': s['no_speech_prob']} for s in r['segments']])
        except Exception as e: out.update(error=type(e).__name__)
        done.set()

class Handler(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_POST(self):
        d = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        sound = np.frombuffer(base64.b64decode(d['audio'])[44:], np.int16).astype(np.float32) / 32768
        options = {k: d[k] for k in ('language', 'initial_prompt') if d.get(k)}
        done, out = threading.Event(), {}
        jobs.put((1 if options else 0, next(order), time.time(), sound, options, done, out)); done.wait(30)
        body = json.dumps(out or {'error': 'late'}).encode()
        self.send_response(200); self.send_header('Content-Length', str(len(body))); self.end_headers(); self.wfile.write(body)

threading.Thread(target=work, daemon=True).start()
server = ThreadingHTTPServer(('127.0.0.1', 8795), Handler)
server.serve_forever()
