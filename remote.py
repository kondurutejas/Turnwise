"""macOS only. Serve the employee API and manager dashboard on NetBird's utun interface."""
from contextlib import ExitStack
from http.server import ThreadingHTTPServer
from ipaddress import ip_address, ip_interface, ip_network
import json
import re
import socket
import ssl
import subprocess
import threading

import admin
import employee_api

ROOT = employee_api.STATE / "remote"
VPN = ip_network("100.64.0.0/10")
IP_BOUND_IF = 25  # Darwin netinet/in.h


def network():
    expected = (ROOT / "vpn-ip").read_text().strip()
    if ip_address(expected) not in VPN:
        raise ValueError("Not a NetBird address")
    status = json.loads(subprocess.check_output(
        ["/usr/local/bin/netbird", "status", "--json"], timeout=5, stderr=subprocess.DEVNULL))
    if (status["daemonStatus"] != "Connected" or not status["management"]["connected"]
            or str(ip_interface(status["netbirdIp"]).ip) != expected):
        return None
    output = subprocess.check_output(["/sbin/ifconfig"], timeout=5, text=True)
    for block in re.split(r"(?m)^(?=\S)", output):
        if re.match(r"utun\d+:", block) and re.search(r"\binet "+re.escape(expected)+r"\s", block):
            return expected, socket.if_nametoindex(block.split(":")[0])
    return None


class PrivateHTTPS(ThreadingHTTPServer):
    remote = True

    def __init__(self, net, port, handler, name):
        address, index = net
        self.slots = threading.BoundedSemaphore(20)
        self.context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        self.context.minimum_version = ssl.TLSVersion.TLSv1_2
        self.context.load_cert_chain(ROOT / (name+".crt"), ROOT / (name+".key"))
        self.host_header = address + ":" + str(port)
        self.origin = "https://" + self.host_header
        super().__init__((address, port), handler, bind_and_activate=False)
        try:
            self.socket.setsockopt(socket.IPPROTO_IP, IP_BOUND_IF, index)
            self.server_bind()
            self.server_activate()
        except Exception:
            self.server_close()
            raise

    def verify_request(self, request, client_address):
        return ip_address(client_address[0]) in VPN and self.slots.acquire(False)

    def process_request_thread(self, request, client_address):
        try:
            request.settimeout(12)
            with self.context.wrap_socket(request, server_side=True) as tls:
                self.finish_request(tls, client_address)
        except OSError:
            pass
        finally:
            request.close()
            self.slots.release()


def serve(stack, net, staff, dashboard):
    for port, handler, name in [(9443, employee_api.EmployeeHandler, "mobile"),
                                (8443, admin.Handler, "dashboard")]:
        server = stack.enter_context(PrivateHTTPS(net, port, handler, name))
        server.employees = staff
        server.dashboard = dashboard
        threading.Thread(target=server.serve_forever, daemon=True).start()
        stack.callback(server.shutdown)


def watch(staff, dashboard):
    pending = threading.Event()
    while True:
        try:
            with ExitStack() as stack:
                net = network() if (ROOT/"enabled").is_file() else None
                if net:
                    serve(stack, net, staff, dashboard)
                    print("Private NetBird endpoints ready.", flush=True)
                    while not pending.wait(10):
                        if not (ROOT/"enabled").is_file() or network()!=net:
                            break
        except (OSError, ValueError, KeyError, subprocess.SubprocessError):
            pass  # The local coach remains usable when NetBird is unavailable.
        pending.wait(10)


def start(staff, dashboard):
    threading.Thread(target=watch, args=(staff, dashboard), daemon=True).start()
