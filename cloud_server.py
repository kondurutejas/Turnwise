"""Single-instance Turnwise relay. The administrator connects through SSH."""
import os
import ssl
import threading
from pathlib import Path
from http.server import ThreadingHTTPServer

os.environ["TURNWISE_MODE"]="cloud"
os.umask(0o077)

import admin
import employee_api
import livekit_audio
import livekit_config
import privacy


class EmployeeEndpoint(employee_api.EmployeeHandler):
    def do_POST(self):
        if self.path not in {"/v1/"+a for a in (
            "login","logout","start","end","pause","resume","today","invitation",
            "accept","decline","livekit-token")}:
            return self.send({},403)
        super().do_POST()


class SecureServer(ThreadingHTTPServer):
    def process_request_thread(self,request,address):
        try:
            request.settimeout(12)
            with self.context.wrap_socket(request,server_side=True) as secure:
                self.finish_request(secure,address)
        except OSError:
            pass
        finally:
            request.close()
            self.slots.release()

    def verify_request(self,request,address):
        return self.slots.acquire(False)


def main():
    state=employee_api.STATE
    try:
        import cloud_models
    except ModuleNotFoundError:
        raise SystemExit("Cloud inference adapter required. No server started.")
    cloud_models.settings()
    if not getattr(cloud_models,"ACTIVE",False):
        raise SystemExit("Cloud inference is not enabled. No server started.")
    livekit_config.load()
    ctx=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    ctx.minimum_version=ssl.TLSVersion.TLSv1_2
    ctx.load_cert_chain(state/"employee.crt",state/"employee.key")
    server=SecureServer(("0.0.0.0",9443),EmployeeEndpoint)
    server.context=ctx
    server.host_header=(state/"cloud-host").read_text().strip()+":9443"
    server.slots=threading.BoundedSemaphore(12)
    server.employees=employee_api.Employees(threading.Lock(),privacy.Monitor())
    admin.start(server.employees)
    relay=livekit_audio.start(server.employees)
    print("Cloud employee endpoint ready. Dashboard on loopback 8766.",flush=True)
    server.serve_forever()


if __name__=="__main__":
    main()
