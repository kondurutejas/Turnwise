"""Local annotations. Only explicitly approved records enter an SFT export."""
import json
import re
import sqlite3
import unicodedata
import uuid
from pathlib import Path
from contextlib import contextmanager
from engine import RULES, ROLES, parse, prompt, score

DIR = Path(__file__).parent / "training"
DB = DIR / "local" / "annotations.sqlite3"
LANGS = ("English", "Telugu", "Mixed")
SPLITS = ("train", "validation", "test")


def encode(value):
    return json.dumps(value, ensure_ascii=False)


def key(text):
    return " ".join(unicodedata.normalize("NFC", text).casefold().split())


def validate(row):
    role, text = row["role"], row["text"]
    turns = parse(role, text)
    if row["language"] not in LANGS or row["split"] not in SPLITS:
        raise ValueError("Choose a language and dataset split.")
    if not re.fullmatch(r"[a-z0-9_-]{1,64}",row["group"]):
        raise ValueError("Use 1–64 lowercase letters, digits, hyphens or underscores for the scenario ID.")
    if type(row["approved"]) is not bool:
        raise ValueError("Invalid approval state.")
    if re.search(r"\S+@\S+\.\S+|(?<!\d)(?:\d[ .()-]*){10,}",text):
        raise ValueError("Replace email addresses and long numbers with placeholders first.")
    events = row["events"]
    if not isinstance(events,list) or len(events)>10:
        raise ValueError("Use up to ten annotations.")
    rules = {k:v for k,v in RULES.items() if len(v)==4 or v[4]==role}
    for e in events:
        if set(e)!={"rule","turn","reason","suggestion"} or not all(
            isinstance(v,str) and 0<len(v.strip())<=500 for v in e.values()):
            raise ValueError("Provide a rule, employee turn, reason and suggestion for every annotation.")
    target = dict(scope="work",events=events)
    if len(score(target,turns,rules)["events"])!=len(events):
        raise ValueError("Check duplicate rules, multiple issues on one turn or ownership without a time cue.")
    return turns,rules,target


def chat(row):
    turns,rules,target=validate(row)
    messages=prompt(row["role"],turns,rules)["messages"]
    messages.append(dict(role="assistant",content=encode(target)))
    return {"messages":messages}


@contextmanager
def connection():
    DB.parent.mkdir(mode=0o700,parents=True,exist_ok=True)
    db=sqlite3.connect(DB)
    try:
        with db:
            db.execute("PRAGMA secure_delete=ON")
            db.execute("CREATE TABLE IF NOT EXISTS examples(id TEXT PRIMARY KEY,body TEXT)")
            if not db.execute("PRAGMA user_version").fetchone()[0]:
                for line in (DIR/"starter.jsonl").read_text().splitlines():
                    row=json.loads(line)
                    validate(row)
                    db.execute("INSERT INTO examples VALUES (?,?)",(row["id"],line))
                db.execute("PRAGMA user_version=1")
            yield db
    finally:
        db.close()


def rows(db):
    return [json.loads(body) for body, in db.execute("SELECT body FROM examples ORDER BY rowid")]


def listing():
    with connection() as db:
        return dict(rows=rows(db),rules=RULES,roles=ROLES,languages=LANGS,splits=SPLITS)


def change(data):
    with connection() as db:
        current={r["id"]:r for r in rows(db)}
        old=current.get(data.get("id"))
        if data.get("id") and not old:
            raise ValueError("Record no longer exists. Reload the page.")
        if old and data.get("revision")!=old.get("revision",0):
            raise ValueError("The example changed in another tab. Reload before editing.")
        if data.get("action")=="delete":
            if not old:
                raise ValueError("Select a saved record.")
            db.execute("DELETE FROM examples WHERE id=?",(old["id"],))
            return {"deleted":True}
        row={k:data[k] for k in ("text","role","group","language","events","split","approved")}
        row.update(id=old["id"] if old else uuid.uuid4().hex,
                   origin=old["origin"] if old else "custom",
                   revision=old.get("revision",0)+1 if old else 1)
        row["group"]=row["group"].strip().lower() or "case-"+row["id"][:12]
        row["text"]=row["text"].strip()
        if row["approved"] and data.get("confirmed") is not True:
            raise ValueError("Confirm review before approval.")
        if not row["events"] and data.get("neutral") is not True:
            raise ValueError("Add an annotation or explicitly mark this example neutral.")
        turns,_,_=validate(row)
        row["text"]="\n".join(f"{s}: {v}" for s,v in turns.values())
        for other in current.values():
            if other["id"]==row["id"]:
                continue
            if key(other["text"])==key(row["text"]):
                raise ValueError("This conversation already exists in "+other["group"]+".")
            if other["group"]==row["group"] and other["split"]!=row["split"]:
                raise ValueError("All translations of this scenario belong in "+other["split"]+".")
        db.execute("INSERT OR REPLACE INTO examples VALUES (?,?)",(row["id"],encode(row)))
        return row


def export():
    result={s:[] for s in SPLITS}
    with connection() as db:
        for row in rows(db):
            if row["approved"]:
                result[row["split"]].append(chat(row))
    return result
