"""Local team dashboard. Read only rubric totals, never return conversation material."""
from contextlib import closing
from datetime import date, timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import hmac
import json
import os
from pathlib import Path
import secrets
import sqlite3
import threading
import time

import employee_api as mobile
from employee_api import Problem
from engine import GROUPS, ROLES, report_group

HOST = "127.0.0.1:8766"
ORIGIN = "http://" + HOST
ACCESS = ("admin",) + tuple("manager."+d.lower() for d in mobile.DEPARTMENTS)


def setup():
    """One-time local bootstrap, independent of employee credentials."""
    with closing(mobile.connect()) as db, db:
        db.execute("CREATE TABLE IF NOT EXISTS operators (login TEXT PRIMARY KEY, salt BLOB, verifier BLOB)")
        db.execute("CREATE TABLE IF NOT EXISTS managers (login TEXT PRIMARY KEY, department TEXT NOT NULL)")
        for login in ACCESS:
            if db.execute("SELECT 1 FROM operators WHERE login=?", (login,)).fetchone():
                continue
            password = secrets.token_urlsafe(20)
            salt = secrets.token_bytes(16)
            filename = mobile.STATE / (login.title() + " login.txt")
            with os.fdopen(os.open(filename, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600), "w") as f:
                f.write(f"Turnwise team dashboard\n{ORIGIN}/\nUsername: {login}\nPassword: {password}\n")
            db.execute("INSERT INTO operators VALUES (?,?,?)", (login, salt, mobile.derive(password, salt)))
            if login != "admin":
                db.execute("INSERT INTO managers VALUES (?,?)",(login,login.split(".")[1].title()))


def rotate(department):
    if department not in mobile.DEPARTMENTS:
        raise SystemExit("Unknown department.")
    login = "manager."+department.lower()
    password = secrets.token_urlsafe(20)
    salt = secrets.token_bytes(16)
    filename = mobile.STATE / (login.title()+" login.txt")
    temporary = filename.with_suffix("."+secrets.token_hex(8))
    with closing(mobile.connect()) as db, db:
        updated = db.execute("UPDATE operators SET salt=?, verifier=? WHERE login=?",
                             (salt,mobile.derive(password,salt),login))
        if not updated.rowcount:
            raise SystemExit("Start the Turnwise coach first.")
        with os.fdopen(os.open(temporary, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600), "w") as out:
            out.write(f"Turnwise · {department} manager\nUsername: {login}\nPassword: {password}\n")
        temporary.replace(filename)


class Dashboard:
    def __init__(self, employees):
        self.staff = employees
        self.lock = threading.Lock()
        self.tokens = {}
        self.failures = []

    def login(self, data, remote=False):
        with self.lock:
            now = time.monotonic()
            self.failures = [t for t in self.failures if t > now - 60]
            if len(self.failures) >= 8:
                raise Problem("Too many attempts. Try again in one minute.", 429)
            login = data["login"].strip().lower()
            password = data["password"]
            with closing(mobile.connect()) as db:
                row = db.execute("SELECT o.*,m.department FROM operators o LEFT JOIN managers m USING(login) WHERE login=?", (login,)).fetchone()
            if row and ((login == "admin" and remote) or (login != "admin" and row["department"] not in mobile.DEPARTMENTS)):
                row = None
            check = mobile.derive(password[:129], row["salt"] if row else bytes(16))
            if not row or not hmac.compare_digest(check, row["verifier"]):
                self.failures.append(now)
                raise Problem("Check your dashboard username and password.", 401)
            key = secrets.token_urlsafe(32)
            department = None if login=="admin" else row["department"]
            self.tokens[key] = (login, now + 8 * 3600, department, remote, row["salt"])
            return dict(token=key, access="admin" if login=="admin" else "manager", department=department)

    def run(self, path, key, data, remote=False):
        if path == "/login":
            return self.login(data,remote)
        with self.lock:
            now = time.monotonic()
            self.tokens = {k: v for k, v in self.tokens.items() if v[1] > now}
            if key not in self.tokens or self.tokens[key][3]!=remote:
                raise Problem("Sign in to the dashboard.", 401)
            access, _, department, _, version = self.tokens[key]
            if department:
                with closing(mobile.connect()) as db:
                    record = db.execute("SELECT salt,department FROM operators JOIN managers USING(login) WHERE login=?", (access,)).fetchone()
                if not record or record["salt"] != version or record["department"] != department:
                    del self.tokens[key]
                    raise Problem("Sign in again.", 401)
            if path == "/logout":
                with self.staff.guard:
                    link=self.staff.listening.current()
                    if link and link['owner']==key:
                        self.staff.listening.link=None
                del self.tokens[key]
                return {}
        if path in ("/listen","/poll","/stop"):
            return self.staff.listening.dashboard(path,key,access,department,data)
        if path == "/livekit-token":
            import livekit_audio
            return livekit_audio.manager_token(self.staff, key, access, data.get("request", ""))
        if path == "/presence":
            return self.staff.listening.presence(department)
        if path == "/status":
            state = self.staff.statuses[department] if department else self.staff.monitor.read()["state"]
            return {"state": state if state in ("idle","paused","checking","private","work","uncertain") else "uncertain"}
        if path == "/report":
            return self.report(date.fromisoformat(data["day"]) if data.get("day") else date.today(),department)
        if access != "admin":
            raise Problem("Only an administrator can change employees.", 403)
        if path not in ("/create", "/edit", "/disable", "/enable"):
            raise Problem("Unknown operation.", 404)
        username = data["username"].strip().lower()
        with self.staff.guard:
            if path in ("/create", "/edit"):
                name, role = data["name"].strip(), data["role"]
                assignment = data.get("department",role)
                if assignment not in mobile.DEPARTMENTS:
                    raise Problem("Choose a valid department.")
                if not 1 <= len(name) <= 80 or not name.isprintable() or role not in ROLES:
                    raise Problem("Check the name and role.")
                if path == "/create":
                    try:
                        mobile.provision(username, name, role, data["password"],assignment)
                    except sqlite3.IntegrityError:
                        raise Problem("That employee ID already exists.", 409)
                    except ValueError as exc:
                        raise Problem(str(exc))
                    return {}
            with closing(mobile.connect()) as db, db:
                if not db.execute("SELECT 1 FROM employees WHERE username=?", (username,)).fetchone():
                    raise Problem("Employee not found.", 404)
                if path == "/edit":
                    if "department" not in data:
                        raise Problem("Choose a department.")
                    db.execute("INSERT OR REPLACE INTO assignments VALUES(?,?)",(username,assignment))
                    db.execute("UPDATE employees SET name=?, role=? WHERE username=?", (name, role, username))
                    if data.get("password"):
                        if not 12 <= len(data["password"]) <= 128:
                            raise Problem("Use a passphrase of 12–128 characters.")
                        salt = secrets.token_bytes(16)
                        db.execute("UPDATE employees SET salt=?, verifier=? WHERE username=?",
                                   (salt, mobile.derive(data["password"], salt), username))
                elif path == "/disable":
                    db.execute("INSERT OR IGNORE INTO disabled VALUES (?)", (username,))
                else:
                    db.execute("DELETE FROM disabled WHERE username=?", (username,))
            for token, session in list(self.staff.sessions.items()):
                if session["username"] == username:
                    del self.staff.sessions[token]
        return {}

    def report(self, day, department):
        days = [(day - timedelta(days=i)).isoformat() for i in reversed(range(7))]
        with closing(mobile.connect()) as db:
            db.execute("BEGIN")
            rows = db.execute("""SELECT e.username, name, role, coalesce(a.department,e.role) AS department, d.username IS NOT NULL AS disabled
                                 FROM employees e LEFT JOIN disabled d USING(username)
                                 LEFT JOIN assignments a USING(username)
                                 WHERE ? IS NULL OR coalesce(a.department,e.role)=?
                                 ORDER BY name COLLATE NOCASE""",(department,department))
            people = {r["username"]: dict(r, counts=[0]*7, points=[0]*3) for r in rows}
            for r in db.execute("""SELECT r.username, recorded, results FROM reviews r
                                   LEFT JOIN review_scope s USING(username,request_id)
                                   JOIN employees e USING(username) LEFT JOIN assignments a USING(username)
                                   WHERE recorded >= ? AND recorded < ? AND
                                   (? IS NULL OR (s.department=? AND coalesce(a.department,e.role)=?))""",
                                (days[0], (day + timedelta(days=1)).isoformat(),department,department,department)):
                person = people[r["username"]]
                index = days.index(r["recorded"][:10])
                person["counts"][index] += 1
                if index == 6:
                    for event in json.loads(r["results"]):
                        group = report_group(event)
                        if group in GROUPS:
                            person["points"][GROUPS.index(group)] += int(event["points"])
        return dict(days=days, people=list(people.values()), today=date.today().isoformat())


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def send(self, result, status=200, mime="application/json"):
        body = result if isinstance(result, bytes) else json.dumps(result).encode()
        self.send_response(status)
        self.send_header("Content-Type", mime+"; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Security-Policy", "default-src 'none'; connect-src 'self' https://turnwise-ytwycyko.livekit.cloud wss://turnwise-ytwycyko.livekit.cloud; media-src 'self' blob:; script-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.headers.get("Host") != getattr(self.server,"host_header",HOST):
            return self.send({}, 403)
        files = {"/": ("admin.html", "text/html"), "/admin.js": ("admin.js", "text/javascript"),
                 "/admin_livekit.bundle.js": ("admin_livekit.bundle.js", "text/javascript")}
        if self.path not in files:
            return self.send({}, 404)
        filename, mime = files[self.path]
        self.send(Path(__file__).with_name(filename).read_bytes(), mime=mime)

    def do_POST(self):
        if (self.headers.get("Host") != getattr(self.server,"host_header",HOST) or self.headers.get("Origin") != getattr(self.server,"origin",ORIGIN)
                or self.headers.get_content_type() != "application/json"):
            return self.send({}, 403)
        try:
            size = int(self.headers.get("Content-Length", 0))
            if not 0 < size <= 4096:
                raise Problem("Invalid request size.")
            self.connection.settimeout(10)
            data = json.loads(self.rfile.read(size))
            if not isinstance(data, dict) or any(not isinstance(v, str) for v in data.values()):
                raise Problem("Expected text fields.")
            key = self.headers.get("Authorization", "").removeprefix("Bearer ")
            result = self.server.dashboard.run(self.path, key, data, remote=getattr(self.server,"remote",False))
        except Problem as exc:
            return self.send({"error": str(exc)}, exc.status)
        except (ValueError, KeyError, TypeError, OverflowError):
            return self.send({"error": "Check the fields and date."}, 400)
        except sqlite3.Error:
            return self.send({"error": "Employee database unavailable."}, 503)
        except RuntimeError:
            return self.send({"error": "LiveKit setup is incomplete on the Mac."}, 503)
        self.send(result)


def start(employees):
    setup()
    server = ThreadingHTTPServer(("127.0.0.1", 8766), Handler)
    server.dashboard = Dashboard(employees)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server
