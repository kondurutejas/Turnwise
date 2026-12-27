"""Load local LiveKit Cloud credentials without exposing them to clients."""
from datetime import timedelta
import os
import re
from pathlib import Path
from urllib.parse import urlsplit

STATE = Path(__file__).resolve().parent / "mobile_state"
CONFIG = STATE / "livekit.env"
KEYS = {"LIVEKIT_URL", "LIVEKIT_API_KEY", "LIVEKIT_API_SECRET"}


def load():
    if not CONFIG.exists():
        raise RuntimeError(f"Create {CONFIG} from livekit.env.example first.")
    if CONFIG.is_symlink() or CONFIG.stat().st_uid != os.getuid():
        raise RuntimeError("LiveKit config must be a regular file owned by this Mac user.")
    if CONFIG.stat().st_mode & 0o077:
        raise RuntimeError("LiveKit config permissions must be 600.")
    values = {}
    for line in CONFIG.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        key, sep, value = line.partition("=")
        if not sep or key not in KEYS or key in values or not value.strip():
            raise RuntimeError("Check the LiveKit config entries.")
        values[key] = value.strip()
    if set(values) != KEYS:
        raise RuntimeError("Add the LiveKit URL, API key, and API secret to the local config.")
    url = urlsplit(values["LIVEKIT_URL"])
    if (url.scheme != "wss" or not url.hostname or url.path or url.query or url.fragment
            or not re.fullmatch(r"[A-Za-z0-9.-]+", url.hostname)):
        raise RuntimeError("LiveKit URL must be the secure project URL (wss://…).")
    if not re.fullmatch(r"[A-Za-z0-9_-]{8,80}", values["LIVEKIT_API_KEY"]):
        raise RuntimeError("Check the LiveKit API key.")
    if len(values["LIVEKIT_API_SECRET"]) < 16:
        raise RuntimeError("Check the LiveKit API secret.")
    return values["LIVEKIT_URL"], values["LIVEKIT_API_KEY"], values["LIVEKIT_API_SECRET"]


def token(identity, name, room, *, publish, subscribe, ttl=timedelta(minutes=10)):
    from livekit import api

    url, key, secret = load()
    grants = api.VideoGrants(
        room_join=True, room=room, can_publish=publish, can_subscribe=subscribe,
        can_publish_data=publish,
    )
    jwt = (api.AccessToken(key, secret).with_identity(identity).with_name(name)
           .with_ttl(ttl).with_grants(grants).to_jwt())
    return {"url": url, "token": jwt}
