import json
import threading
import library
import transcription
import admin
import remote
import employee_api
import livekit_audio
import privacy
import dataset
import sqlite3
from urllib.parse import unquote
import webbrowser
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from engine import MODEL, evaluate, ollama

HOST = "127.0.0.1:8765"
lock = threading.Lock()
monitor=privacy.Monitor()


class App(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def reply(self, data, status=200, html=False):
        body = data if html else json.dumps(data).encode()
        self.send_response(status)
        self.send_header("Content-Type", ("text/html" if html else "application/json")+"; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control","no-store")
        self.send_header("Content-Security-Policy","default-src 'none'; connect-src 'self'; media-src blob:; script-src 'unsafe-inline'; style-src 'unsafe-inline'; frame-ancestors 'none'; form-action 'none'")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.headers.get("Host") != HOST:
            return self.reply({},403)
        if self.path == "/":
            return self.reply(Path(__file__).with_name("index.html").read_bytes(),html=True)
        if self.path == "/sales-demo.wav":
            demo = Path(__file__).parent/"speech/local/Sales demo.wav"
            if not demo.is_file():
                return self.reply({},404)
            body=demo.read_bytes()
            self.send_response(200)
            self.send_header("Content-Type","audio/wav")
            self.send_header("Content-Length",str(len(body)))
            self.send_header("Cache-Control","no-store")
            self.end_headers()
            self.wfile.write(body)
            return
        if self.path == "/training":
            return self.reply(Path(__file__).with_name("training.html").read_bytes(),html=True)
        if self.path == "/library":
            return self.reply(Path(__file__).with_name("library.html").read_bytes(),html=True)
        if self.path == "/books":
            return self.reply(dict(books=library.books(),progress=library.progress))
        if self.path == "/privacy":
            return self.reply(monitor.read())
        if self.path == "/status":
            try:
                ready = any(m["name"]==MODEL for m in ollama("tags")["models"])
            except (OSError, ValueError, KeyError):
                ready = False
            return self.reply(dict(ready=ready, model=MODEL))
        self.reply({},404)

    def do_POST(self):
        mime = "application/octet-stream" if self.path in ("/import","/transcribe") else "application/json"
        if (self.path not in ("/review","/transcribe","/pause","/resume","/import","/ask","/remove","/examples","/annotate","/export") or self.headers.get("Host") != HOST or
            self.headers.get("Origin") != "http://"+HOST or self.headers.get_content_type() != mime):
            return self.reply({},403)
        if self.path in ("/pause","/resume"):
            return self.reply(monitor.manual(self.path=="/pause"))
        if not lock.acquire(False):
            return self.reply({"error":"Another task is running. Try again shortly."},429)
        token=None
        try:
            if self.path in ("/review","/transcribe"):
                token=monitor.begin()
                if token is None:
                    return self.reply({"paused":True,"state":"paused"})
            size = int(self.headers.get("Content-Length","0"))
            if self.path == "/transcribe":
                if not 0 < size <= transcription.LIMIT:
                    raise ValueError("Select a nonempty audio file up to 50 MB.")
                raw = self.rfile.read(size)
                if len(raw)!=size:
                    raise ValueError("Audio transfer interrupted.")
                processed=transcription.run(raw,self.headers.get("X-Language","auto"))
                del raw
                if not monitor.active(token):
                    return self.reply({"paused":True,"state":"paused"})
                result=privacy.screen(processed,ollama,MODEL)
                return self.reply(monitor.finish(token,result))
            if self.path == "/import":
                if not 0 < size <= library.LIMIT:
                    raise ValueError("Choose a nonempty file up to 50 MB.")
                raw = self.rfile.read(size)
                if len(raw)!=size:
                    raise ValueError("Upload incomplete.")
                return self.reply(library.ingest(unquote(self.headers.get("X-Name","")),raw))
            if not 0 < size <= 32768:
                raise ValueError("Invalid input size.")
            data = json.loads(self.rfile.read(size))
            if self.path == "/examples":
                result = dataset.listing()
            elif self.path == "/annotate":
                result = dataset.change(data)
            elif self.path == "/export":
                result = dataset.export()
            elif self.path == "/ask":
                result = library.answer(data["question"])
            elif self.path == "/remove":
                result = library.remove(data["id"])
            else:
                result = evaluate(data["role"],data["text"])
                if result.get("paused") or not monitor.active(token):
                    return self.reply(monitor.finish(token,result))
                try:
                    library.coach(result,data["role"],data["text"])
                except (OSError, ValueError, KeyError, TypeError, sqlite3.Error):
                    result["reading"] = {"answer":"Library unavailable. Check the local models and retry."}
                result=monitor.finish(token,result)
        except sqlite3.Error:
            return self.reply({"error":"Could not access local library storage."},500)
        except (KeyError, TypeError, AttributeError, json.JSONDecodeError):
            return self.reply({"error":"Could not verify this review. Retry with a shorter excerpt."},422)
        except ValueError as exc:
            return self.reply({"error":str(exc)},400)
        except OSError:
            return self.reply({"error":"Local model unavailable. Open Ollama and check qwen3:8b."},503)
        finally:
            if token is not None and monitor.read()["state"]=="checking":
                monitor.finish(token,{"paused":True})
            lock.release()
        self.reply(result)


if __name__ == "__main__":
    server = ThreadingHTTPServer(("127.0.0.1",8765),App)
    employees=employee_api.start(lock,monitor)
    dashboard=admin.start(employees.employees)
    remote.start(employees.employees,dashboard.dashboard)
    livekit_audio.start(employees.employees)
    print("Team dashboard at http://"+admin.HOST,flush=True)
    print("Local coach running at http://"+HOST, flush=True)
    if "--open" in sys.argv:
        webbrowser.open("http://"+HOST)
    server.serve_forever()
