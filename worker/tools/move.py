"""One-time move of Turnwise accounts, scores and books from this Mac to the cloud.

Passwords never leave the Mac. Each saved login is checked, re-hashed here, and only the hash is sent.
Usage: SETUP_KEY=... python3 worker/tools/move.py https://turnwise.<name>.workers.dev
"""
import hashlib, hmac, json, os, re, secrets, sqlite3, sys, urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
STATE = ROOT / "mobile_state"


def saved_logins():
    found = {}
    for path in STATE.glob("*.txt"):
        user = None
        for line in path.read_text().splitlines():
            if m := re.match(r"\s*(?:Username|Employee ID|ID)\s*:\s*(\S+)", line, re.I):
                user = m[1].lower()
            elif user and (m := re.match(r"\s*(?:Password|Passphrase)\s*:\s*(.+?)\s*$", line, re.I)):
                found.setdefault(user, []).append(m[1])
    return found


def rehash(user, row, logins):
    for password in logins.get(user, []):
        old = hashlib.scrypt(password.encode(), salt=row["salt"], n=2**17, r=8, p=1, maxmem=256 * 1024**2)
        if hmac.compare_digest(old, row["verifier"]):
            salt = secrets.token_bytes(16)
            return dict(salt=salt.hex(), verifier=hashlib.pbkdf2_hmac("sha256", password.encode(), salt, 100000).hex())
    return None


def main(base):
    db = sqlite3.connect(f"file:{STATE / 'employee.sqlite3'}?mode=ro", uri=True)
    db.row_factory = sqlite3.Row
    rules = json.loads((ROOT / "worker/src/rules.json").read_text())
    logins, skipped = saved_logins(), []
    data = dict(employees=[], operators=[], events=[], books=[])
    for row in db.execute("SELECT e.*,coalesce(a.department,e.role) AS department,d.username IS NOT NULL AS disabled FROM employees e "
                          "LEFT JOIN assignments a USING(username) LEFT JOIN disabled d USING(username)"):
        if secret := rehash(row["username"], row, logins):
            data["employees"].append(dict(username=row["username"], name=row["name"], role=row["role"],
                                          department=row["department"], disabled=row["disabled"], **secret))
        else:
            skipped.append(row["username"])
    for row in db.execute("SELECT o.*,m.department FROM operators o LEFT JOIN managers m USING(login)"):
        if row["login"] != "admin" and not row["department"]:
            continue  # The retired "manager" login has no department and cannot sign in today either.
        if secret := rehash(row["login"], row, logins):
            data["operators"].append(dict(login=row["login"], department=row["department"], **secret))
        else:
            skipped.append(row["login"])
    if not any(o["login"] == "admin" for o in data["operators"]):
        sys.exit("The saved admin password does not match, so nothing was moved.")
    moved = {e["username"] for e in data["employees"]}
    for row in db.execute("SELECT r.*,s.department FROM reviews r LEFT JOIN review_scope s USING(username,request_id)"):
        for e in json.loads(row["results"]):
            if row["username"] in moved and e["rule"] in rules:
                rule = rules[e["rule"]]
                data["events"].append(dict(review=row["request_id"], username=row["username"], department=row["department"] or "Sales",
                    day=row["recorded"][:10], time=row["recorded"][11:16], rule=e["rule"], group=rule["group"],
                    points=e["points"], citation=e.get("citation")))
    library = ROOT / "knowledge/library.sqlite3"
    if library.exists():
        books = sqlite3.connect(f"file:{library}?mode=ro", uri=True)
        for key, name, pages in books.execute("SELECT id,name,pages FROM books").fetchall():
            data["books"].append(dict(name=name, pages=pages, parts=[dict(location=l, passage=p) for l, p in
                books.execute("SELECT location,passage FROM parts WHERE book=?", (key,))]))
    if "--dry-run" in sys.argv:
        print({k: len(v) for k, v in data.items()}, "skipped:", skipped)
        return
    print("Moved:", post(base, "import", data, os.environ["SETUP_KEY"]))
    if skipped:
        print("No matching saved password, so not moved:", ", ".join(skipped))


def post(base, action, data, token=""):
    request = urllib.request.Request(f"{base}/api/{action}", json.dumps(data).encode(),
        {"Content-Type": "application/json", "Authorization": "Bearer " + token, "User-Agent": "turnwise-move"})
    try:
        with urllib.request.urlopen(request, timeout=60) as reply:
            return json.load(reply)
    except urllib.error.HTTPError as error:
        sys.exit(f"{action} failed: {error.code} {error.read().decode()[:200]}")


if __name__ == "__main__":
    main(sys.argv[1].rstrip("/"))
