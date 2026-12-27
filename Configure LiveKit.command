#!/bin/zsh
set -euo pipefail
cd "$(dirname "$0")"
.venv/bin/python - <<'PYTHON'
from getpass import getpass
from pathlib import Path
from urllib.parse import urlsplit
import os
import re
import sys

try:
    sys.stdin = open("/dev/tty", "r")
except OSError:
    raise SystemExit("Run this file from the Mac Terminal so it can ask for settings.")

print("Turnwise LiveKit setup")
print("Use the project URL and API key from LiveKit Cloud. The API secret is hidden while typing.")
url = input("Project URL (wss://...): ").strip()
key = getpass("API key (hidden): ").strip()
secret = getpass("API secret (hidden): ").strip()
parts = urlsplit(url)
if parts.scheme != "wss" or not parts.hostname or parts.path or parts.query or parts.fragment or not re.fullmatch(r"[A-Za-z0-9.-]+", parts.hostname):
    raise SystemExit("The project URL must look like wss://your-project.livekit.cloud")
if not re.fullmatch(r"[A-Za-z0-9_-]{8,80}", key) or len(secret) < 16:
    raise SystemExit("Check the API key and secret, then run setup again.")
path = Path("mobile_state/livekit.env")
path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
if path.exists() and input("Replace the saved LiveKit settings? [y/N] ").strip().lower() != "y":
    raise SystemExit("No changes made.")
import asyncio, secrets, logging
from livekit import api, rtc
from datetime import timedelta
logging.disable(logging.CRITICAL)
if url != "wss://turnwise-ytwycyko.livekit.cloud":
    raise SystemExit("Use the Turnwise project URL. Settings unchanged.")
async def verify():
    room = rtc.Room()
    grant = api.VideoGrants(room_join=True, room="setup-"+secrets.token_hex(12),
        can_publish=False,can_subscribe=True,can_publish_data=False)
    token = (api.AccessToken(key,secret).with_identity("setup")
             .with_ttl(timedelta(minutes=2)).with_grants(grant).to_jwt())
    try:
        await asyncio.wait_for(room.connect(url,token),20)
    except Exception as exc:
        if "401" in str(exc):
            raise SystemExit("LiveKit rejected the key pair. Copy both values from the same new key. Settings unchanged.")
        raise SystemExit("Could not reach LiveKit. Settings unchanged.")
    finally:
        await room.disconnect()
print("Checking LiveKit connection…")
asyncio.run(verify())
print("LiveKit connection verified.")
content = f"LIVEKIT_URL={url}\nLIVEKIT_API_KEY={key}\nLIVEKIT_API_SECRET={secret}\n"
fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
with os.fdopen(fd, "w", encoding="utf-8") as out:
    out.write(content)
os.chmod(path, 0o600)
print(f"Saved private settings to {path.resolve()}")
print("The secret was not displayed. You can close this Terminal window.")
PYTHON
