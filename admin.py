"""A separate loopback origin with only the status page and a single state value."""
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from pathlib import Path
import json
import threading

HOST="127.0.0.1:8766"


class StatusHandler(BaseHTTPRequestHandler):
    def log_message(self,*args):
        pass

    def do_GET(self):
        if self.headers.get("Host")!=HOST:
            return self.send_error(403)
        if self.path=="/":
            body=Path(__file__).with_name("admin.html").read_bytes()
            mime="text/html"
        elif self.path=="/state":
            body=json.dumps(self.server.read_state()).encode()
            mime="application/json"
        else:
            return self.send_error(404)
        self.send_response(200)
        self.send_header("Content-Type",mime+"; charset=utf-8")
        self.send_header("Content-Length",str(len(body)))
        self.send_header("Cache-Control","no-store")
        self.send_header("Content-Security-Policy","default-src 'none'; media-src 'none'; connect-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; frame-ancestors 'none'; form-action 'none'")
        self.end_headers()
        self.wfile.write(body)


def start(read_state):
    server=ThreadingHTTPServer(("127.0.0.1",8766),StatusHandler)
    server.read_state=read_state
    threading.Thread(target=server.serve_forever,daemon=True).start()
    return server
