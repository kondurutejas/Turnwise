"""Employee-only loopback API. No public registration, browser access or transcript archive."""
import argparse
from datetime import datetime
import getpass
import hashlib
import hmac
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import re
import secrets
import sqlite3
import threading
import time
from contextlib import closing

import engine
from listening import Listening
import library
import privacy
import transcription

ROOT = Path(__file__).resolve().parent
STATE = ROOT / "mobile_state"
HOST = "127.0.0.1:8767"
TTL = 8*3600
DEPARTMENTS = ("Sales", "Support", "Engineering")


class Problem(Exception):
    def __init__(self, message, status=400):
        super().__init__(message)
        self.status=status


def connect():
    STATE.mkdir(mode=0o700,exist_ok=True)
    db=sqlite3.connect(STATE/"employee.sqlite3")
    db.row_factory=sqlite3.Row
    db.executescript("""
        CREATE TABLE IF NOT EXISTS employees (
          username TEXT PRIMARY KEY, name TEXT, role TEXT, salt BLOB, verifier BLOB);
        CREATE TABLE IF NOT EXISTS assignments (username TEXT PRIMARY KEY, department TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS review_scope (username TEXT, request_id TEXT, department TEXT NOT NULL,
          PRIMARY KEY(username,request_id));
        CREATE TABLE IF NOT EXISTS disabled (username TEXT PRIMARY KEY);
        CREATE TABLE IF NOT EXISTS reviews (
          username TEXT, request_id TEXT, recorded TEXT, results TEXT,
          PRIMARY KEY(username,request_id));
        CREATE TRIGGER IF NOT EXISTS record_department AFTER INSERT ON reviews
        BEGIN
          INSERT INTO review_scope VALUES(NEW.username, NEW.request_id,
            (SELECT coalesce(a.department,e.role) FROM employees e LEFT JOIN assignments a USING(username)
             WHERE e.username=NEW.username));
        END;
        CREATE TRIGGER IF NOT EXISTS clean_scope AFTER DELETE ON reviews
        BEGIN
          DELETE FROM review_scope WHERE username=OLD.username AND request_id=OLD.request_id;
        END;
        CREATE INDEX IF NOT EXISTS by_day ON reviews(username,recorded);
    """)
    return db


def derive(password,salt):
    return hashlib.scrypt(password.encode(),salt=salt,n=2**17,r=8,p=1,maxmem=256*1024**2)


def provision(username,name,role,password,department=None):
    department = role if department is None else department
    if department not in DEPARTMENTS:
        raise ValueError("Choose a department.")
    if not re.fullmatch(r"[a-z0-9._-]{2,40}",username) or role not in engine.ROLES or not name.strip():
        raise ValueError("Check the employee ID, name and role.")
    if not 12<=len(password)<=128:
        raise ValueError("Use a passphrase of 12–128 characters.")
    salt=secrets.token_bytes(16)
    with closing(connect()) as db, db:
        db.execute("INSERT INTO employees VALUES(?,?,?,?,?)",
                   (username,name.strip(),role,salt,derive(password,salt)))
        db.execute("INSERT INTO assignments VALUES(?,?)",(username,department))


# Curated reading supports practice. Point values come from the Turnwise rubric.
READING = {
    "impatience": ("Impatience", "The response showed frustration when someone needed help or another explanation.",
        "Let’s try an example. Which step should we go through together?"),
    "dismissal": ("Dismissing a concern", "The response dismissed a concern with disrespect or blame.",
        "I understand why that matters. Let’s check the details together."),
    "insult": ("Personal insult", "The response attacked a person instead of describing the problem.",
        "The figures don’t match. Can we check the last entry together?")
}


def coaching(rule):
    title,why,example=READING[rule]
    return dict(title=title,why=why,example=example)


class Employees:
    def __init__(self, compute, monitor):
        self.guard=threading.RLock()
        self.compute=compute
        self.monitor=monitor
        self.sessions={}
        self.listening=Listening(self)
        self.attempts=[]
        self.statuses=dict.fromkeys(DEPARTMENTS,"idle")

    def login(self,data):
        username=data.get("username","").strip().lower()
        password=data.get("password","")
        now=time.monotonic()
        with self.guard:
            self.attempts=[t for t in self.attempts if now-t<60]
            if len(self.attempts)>=8:
                raise Problem("Too many attempts. Wait a minute.",429)
            if not isinstance(password,str) or len(password)>128:
                raise Problem("Invalid login.",401)
            with closing(connect()) as db:
                user=db.execute("SELECT e.*,coalesce(a.department,e.role) AS department FROM employees e LEFT JOIN assignments a USING(username) WHERE username=? AND username NOT IN (SELECT username FROM disabled)",(username,)).fetchone()
            check=derive(password,user["salt"] if user else bytes(16))
            if not user or not hmac.compare_digest(check,user["verifier"]):
                self.attempts.append(now)
                raise Problem("Check your employee ID and passphrase.",401)
            for k,s in list(self.sessions.items()):
                if s["username"]==username or s["expires"]<=now:
                    del self.sessions[k]
            key=secrets.token_urlsafe(32)
            session=dict(username=username,name=user["name"],role=user["role"],department=user["department"],state="idle",
                         expires=now+TTL,revision=0,elapsed=0,since=None)
            self.sessions[key]=session
            return dict(token=key,**self.summary(session))

    def session(self,key):
        s=self.sessions.get(key)
        if not s or s["expires"]<=time.monotonic():
            self.sessions.pop(key,None)
            raise Problem("Sign in again.",401)
        return s

    def summary(self,s):
        day=datetime.now().date().isoformat()
        totals=dict.fromkeys(engine.GROUPS,0)
        feedback=[]
        with closing(connect()) as db:
            rows=db.execute("SELECT * FROM reviews WHERE username=? AND recorded LIKE ? ORDER BY recorded DESC",
                            (s["username"],day+"%")).fetchall()
        for row in rows:
            for e in json.loads(row["results"]):
                e["group"] = engine.report_group(e)
                if e["group"] not in totals:
                    continue
                totals[e["group"]]+=e["points"]
                if e["points"]<0 and e["rule"] in READING:
                    e.update(coaching(e["rule"]))
                    if "citation" in e:
                        e.pop("book",None)
                        e.pop("focus",None)
                    else:
                        e["legacy"]=True
                feedback.append(dict(**e,time=row["recorded"][11:16]))
        elapsed=s["elapsed"]+(time.monotonic()-s["since"] if s["since"] is not None else 0)
        return dict(sharing=s.get("sharing",False),name=s["name"],role=s["role"],state=s["state"],seconds=int(elapsed),
                    day=day,scores=totals,reviews=len(rows),feedback=feedback)

    def control(self,key,action,sharing=False):
        with self.guard:
            s=self.session(key)
            if action=="today":
                return self.summary(s)
            if action=="logout":
                del self.sessions[key]
                return {}
            allowed={"start":("idle","active"),"pause":("active","paused"),
                     "resume":("paused","active"),"end":(("paused","active"),"idle")}
            old,new=allowed[action]
            if s["state"] not in (old if isinstance(old,tuple) else (old,)):
                raise Problem("Session changed. Refresh your day.",409)
            if action in ("start","resume") and self.monitor.read()["state"]=="paused":
                raise Problem("The Mac is on privacy pause.",409)
            now=time.monotonic()
            if s["since"] is not None:
                s["elapsed"]+=now-s["since"]
            if action in ("start","end"):
                s["elapsed"]=0
            s.update(last_seen=now,sharing=new=="active" and sharing is True,state=new,since=now if new=="active" else None,revision=s["revision"]+1)
            return self.summary(s)

    def analyze(self,key,action,body,mode):
        with self.guard:
            s=self.session(key)
            revision=s["revision"]
            if s["state"]!="active":
                raise Problem("Start or resume work first.",409)
            if not self.compute.acquire(False):
                raise Problem("Mac is busy. Please retry shortly.",429)
        token=None
        try:
            token=self.monitor.begin()
            if token is None:
                raise Problem("The Mac is on privacy pause.",409)
            self.statuses[s["department"]]="checking"
            if action=="audio":
                raw=transcription.run(body,mode)
                if self.monitor.active(token):
                    result=privacy.screen(raw,engine.ollama,engine.MODEL)
                else:
                    result={"paused":True}
            else:
                request_id=body["id"]
                if not re.fullmatch("[a-zA-Z0-9-]{12,80}",request_id):
                    raise Problem("Invalid review ID.")
                with closing(connect()) as db:
                    if db.execute("SELECT 1 FROM reviews WHERE username=? AND request_id=?",
                                  (s["username"],request_id)).fetchone():
                        raise Problem("Review already counted. Refresh your day.",409)
                result=engine.evaluate(s["role"],body["text"])
                if not result.get("paused") and self.monitor.active(token):
                    try:
                        library.coach(result,s["role"],body["text"])
                    except (OSError,ValueError,TypeError,KeyError,sqlite3.Error):
                        pass
            with self.guard:
                if self.session(key)["revision"]!=revision:
                    raise Problem("Review cancelled.",409)
                result=self.monitor.finish(token,result)
                self.statuses[s["department"]]=result.get("state","uncertain") if result.get("paused") else "work"
                if result.get("paused"):
                    return result
                if action=="audio":
                    return result
                self.save_review(s["username"],request_id,result)
                return dict(report=result,today=self.summary(s))
        finally:
            if token is not None and self.monitor.read()["state"]=="checking":
                self.monitor.finish(token,{"paused":True})
            if self.statuses[s["department"]]=="checking":
                self.statuses[s["department"]]="uncertain"
            self.compute.release()


    def save_review(self,username,request_id,result):
        # Keep document evidence, never the employee transcript or model commentary.
        entries=[]
        for event in result["events"]:
            entry={k:event[k] for k in ("rule","group","points","practice")}
            if entry["points"]<0:
                source=event.get("citation")
                if not source or not all(source.get(k) for k in ("document","book","location","principle")):
                    continue
                entry["citation"]={k:source[k] for k in ("document","book","location","principle","improvement")}
            entries.append(entry)
        if not entries and result["events"]:
            return
        with closing(connect()) as db, db:
            db.execute("INSERT OR IGNORE INTO reviews VALUES(?,?,?,?)",(username,request_id,
                       datetime.now().isoformat(),json.dumps(entries)))


class EmployeeHandler(BaseHTTPRequestHandler):
    def log_message(self,*args):
        pass

    def send(self,result,code=200):
        payload=json.dumps(result,ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header("Content-Type","application/json; charset=utf-8")
        self.send_header("Cache-Control","no-store")
        self.send_header("Content-Length",str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def do_POST(self):
        api=self.server.employees
        action=self.path.removeprefix("/v1/")
        try:
            if (self.headers.get("Host")!=getattr(self.server,"host_header",HOST) or self.headers.get("Origin") or
                self.path!="/v1/"+action or action not in
                ("login","logout","start","end","pause","resume","today","audio","review","invitation","accept","decline","stream","session-audio","livekit-token")):
                raise Problem("Invalid endpoint.",403)
            auth=self.headers.get("Authorization","")
            token=auth[7:] if auth.startswith("Bearer ") else ""
            if action!="login":
                with api.guard:
                    api.session(token)
            audio=action in ("audio","stream","session-audio")
            if self.headers.get_content_type()!=("application/octet-stream" if audio else "application/json"):
                raise Problem("Unsupported format.",415)
            size=int(self.headers.get("Content-Length","0"))
            if not 0<size<=(transcription.LIMIT if audio else 32768):
                raise Problem("Invalid upload size.")
            self.connection.settimeout(60)
            raw=self.rfile.read(size)
            if len(raw)!=size:
                raise Problem("Incomplete upload.")
            data=raw if audio else json.loads(raw)
            if action == "livekit-token":
                import livekit_audio
                try:
                    result = livekit_audio.employee_token(api, token)
                except RuntimeError:
                    raise Problem("LiveKit setup is incomplete on the Mac.", 503)
            elif action=="session-audio":
                block=self.headers.get("X-Block","")
                if not re.fullmatch("[0-9]{12,20}",block):
                    raise Problem("Invalid audio block.")
                result=api.listening.screen(token,self.headers.get("X-Request"),raw,"mixed","mic-"+block)
            elif action=="stream":
                result=api.listening.screen(token,self.headers.get("X-Request"),raw,self.headers.get("X-Language","mixed"))
            elif action in ("invitation","accept","decline"):
                result=api.listening.phone(token,action,data)
            elif action=="login":
                result=api.login(data)
            elif action in ("audio","review"):
                result=api.analyze(token,action,data,self.headers.get("X-Language","mixed"))
            else:
                result=api.control(token,action,data.get("sharing",False))
            self.send(result)
        except Problem as exc:
            self.send({"error":str(exc)},exc.status)
        except (KeyError,TypeError,ValueError,AttributeError):
            self.send({"error":"Check the recording or speaker labels and retry."},400)
        except (sqlite3.Error,OSError):
            self.send({"error":"Local service unavailable."},503)


def start(compute,monitor):
    server=ThreadingHTTPServer(("127.0.0.1",8767),EmployeeHandler)
    server.employees=Employees(compute,monitor)
    threading.Thread(target=server.serve_forever,daemon=True).start()
    return server


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("username")
    parser.add_argument("name")
    parser.add_argument("role",choices=engine.ROLES)
    args=parser.parse_args()
    first=getpass.getpass("New passphrase (12–128 characters): ")
    if first!=getpass.getpass("Repeat passphrase: "):
        raise SystemExit("Passphrases differ.")
    provision(args.username.lower(),args.name,args.role,first)
    print("Employee created.")
