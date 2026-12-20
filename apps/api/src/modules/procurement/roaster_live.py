"""Live roaster: watch the Ximalaya Roaster Control (ESP32, firmware v3.x) from the ERP.

READ-ONLY by design. The ERP never sets heat, air or damper: control stays in Artisan and the
roaster's own web app. Readings come in one of two ways:

  DIRECT  the ERP server polls the roaster's web API  GET /api/state?hb=0  every 2 s while someone
          has the Live roast page open. hb=0 tells the firmware this reader is NOT a controller,
          so the ERP watching can never keep the heater allowed. (Modbus register 0 is never read:
          in the firmware a read of register 0 counts as Artisan polling.)
  BRIDGE  when the ERP server cannot reach the roaster's network, roaster_bridge.py on a computer
          next to the roaster (the Artisan laptop) does the polling and POSTs each reading here
          with a token.

Readings are kept in memory (the API runs as one process): the last 2 hours, plus the roast
markers (charge, first crack, drop) set on the page or detected from the bean temperature.
"""
import asyncio
import json
import secrets
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import deque
from typing import Optional

from fastapi import APIRouter, Depends, Header, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.src.core.database import get_db_session

router = APIRouter(prefix="/roasting/live", tags=["Live roaster"])

POLL_S = 2.0
KEEP_S = 2 * 3600
IDLE_STOP_S = 300            # stop polling 5 min after the last viewer
STALE_S = 10                 # no reading for this long = offline

# fields passed on to the page (the rest of /api/state stays on the roaster)
STATE_KEYS = ("fw", "up", "rssi", "et", "bt", "etOk", "btOk", "heatReq", "heatAct", "airReq", "airAct", "dampReq",
              "dampAct", "artisan", "web", "tc", "over", "allowed", "block", "etDiag", "btDiag", "reset", "dampManual",
              "hon", "ecfg", "ssr", "outEn", "btCut", "etCut")

TABLE_SQL = """
CREATE TABLE IF NOT EXISTS roaster_link (
    id INT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    url VARCHAR(120),
    username VARCHAR(20) NOT NULL DEFAULT 'roaster',
    password VARCHAR(80),
    push_token VARCHAR(64),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
)
"""


class Live:
    def __init__(self):
        self.cfg = None            # {url, username, password, push_token}
        self.cfg_at = 0.0
        self.cookie: Optional[str] = None
        self.latest: Optional[dict] = None
        self.latest_at = 0.0
        self.source = None         # DIRECT | BRIDGE
        self.error: Optional[str] = None
        self.hist = deque()        # (t, bt, et, heatAct, airAct, dampAct, hon)
        self.marks = {}            # charge / fc / drop -> epoch seconds
        self.viewer_at = 0.0
        self.task: Optional[asyncio.Task] = None

    def add(self, s: dict, source: str):
        now = time.time()
        self.latest = {k: s.get(k) for k in STATE_KEYS if k in s}
        self.latest_at = now
        self.source = source
        self.error = None
        bt, et = s.get("bt"), s.get("et")
        self.hist.append((round(now, 1), bt, et, s.get("heatAct"), s.get("airAct"), s.get("dampAct"), s.get("hon")))
        while self.hist and now - self.hist[0][0] > KEEP_S:
            self.hist.popleft()
        self.detect()

    def detect(self):
        """Charge = BT falls >= 15 °C within 12 s from above 150 °C (beans go in);
        drop = BT falls >= 15 °C within 12 s, at least 4 min after charge (beans come out)."""
        h = self.hist
        if len(h) < 4:
            return
        t, bt = h[-1][0], h[-1][1]
        back = [x for x in h if t - 12 <= x[0] < t and x[1] is not None]
        if bt is None or not back:
            return
        peak = max(back, key=lambda x: x[1])
        if peak[1] - bt < 15:
            return
        if "charge" not in self.marks or ("drop" in self.marks and peak[0] > self.marks["drop"] + 60):
            if peak[1] > 150:
                self.marks = {"charge": peak[0], "auto_charge": True}
        elif "drop" not in self.marks and peak[0] - self.marks["charge"] > 240:
            self.marks["drop"] = peak[0]
            self.marks["auto_drop"] = True


live = Live()


async def load_cfg(db: AsyncSession, force: bool = False):
    if live.cfg is not None and not force and time.time() - live.cfg_at < 30:
        return live.cfg
    await db.execute(text(TABLE_SQL))
    r = (await db.execute(text("SELECT url, username, password, push_token FROM roaster_link WHERE id = 1"))).mappings().first()
    await db.commit()
    live.cfg = dict(r) if r else {"url": None, "username": "roaster", "password": None, "push_token": None}
    live.cfg_at = time.time()
    return live.cfg


def _http(method: str, url: str, data: Optional[dict] = None, cookie: Optional[str] = None):
    body = urllib.parse.urlencode(data).encode() if data else None
    req = urllib.request.Request(url, data=body, method=method)
    if cookie:
        req.add_header("Cookie", cookie)
    if body:
        req.add_header("Content-Type", "application/x-www-form-urlencoded")
    try:
        with urllib.request.urlopen(req, timeout=3) as r:
            return r.status, r.read().decode(), r.headers.get("Set-Cookie")
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode(errors="replace"), None


async def poll_once():
    c = live.cfg or {}
    base = (c.get("url") or "").rstrip("/")
    if not base:
        live.error = "Roaster address not set."
        return
    try:
        code, body, _ = await asyncio.to_thread(_http, "GET", f"{base}/api/state?hb=0", None, live.cookie)
        if code == 401:
            if not c.get("password"):
                live.error = "Roaster password not set."
                return
            code, body, setc = await asyncio.to_thread(_http, "POST", f"{base}/api/login",
                                                       {"user": c.get("username") or "roaster", "pass": c["password"]})
            if code == 429:
                live.error = "The roaster locked sign-in for 30 s after wrong passwords."
                return
            if code != 200 or not setc or "xr_s=" not in setc:
                live.error = "The roaster refused the sign-in: check the roaster user and password."
                return
            live.cookie = setc.split(";")[0]
            code, body, _ = await asyncio.to_thread(_http, "GET", f"{base}/api/state?hb=0", None, live.cookie)
        if code != 200:
            live.error = f"The roaster answered {code}."
            return
        live.add(json.loads(body), "DIRECT")
    except (urllib.error.URLError, TimeoutError, OSError) as e:
        live.error = f"Cannot reach the roaster at {base} ({getattr(e, 'reason', e)})."
    except ValueError:
        live.error = "The roaster sent something that is not roaster data."


async def poller():
    while time.time() - live.viewer_at < IDLE_STOP_S:
        if (live.cfg or {}).get("url") and not (live.source == "BRIDGE" and time.time() - live.latest_at < STALE_S):
            await poll_once()
        await asyncio.sleep(POLL_S)
    live.task = None


@router.get("")
async def get_live(since: float = 0, db: AsyncSession = Depends(get_db_session)):
    cfg = await load_cfg(db)
    live.viewer_at = time.time()
    if cfg.get("url") and (live.task is None or live.task.done()):
        live.task = asyncio.create_task(poller())
    now = time.time()
    online = live.latest is not None and now - live.latest_at < STALE_S
    pts = [p for p in live.hist if p[0] > since]
    return {
        "configured": bool(cfg.get("url")) or bool(cfg.get("push_token")),
        "url": cfg.get("url"), "username": cfg.get("username"), "has_password": bool(cfg.get("password")),
        "bridge": bool(cfg.get("push_token")),
        "online": online, "source": live.source, "error": None if online else live.error,
        "last_seen": live.latest_at or None, "now": now,
        "state": live.latest,
        "points": [{"t": p[0], "bt": p[1], "et": p[2], "heat": p[3], "air": p[4], "damper": p[5], "hon": p[6]} for p in pts],
        "marks": live.marks,
    }


class MarkIn(BaseModel):
    mark: str = Field(..., pattern="^(charge|fc|drop|clear)$")
    at: Optional[float] = None


@router.post("/mark")
async def mark(body: MarkIn):
    at = body.at or time.time()
    if body.mark == "clear":
        live.marks = {}
    elif body.mark == "charge":
        live.marks = {"charge": at}
    else:
        if "charge" not in live.marks:
            raise HTTPException(status_code=409, detail="Mark the charge first.")
        if at <= live.marks["charge"]:
            raise HTTPException(status_code=422, detail="That is before the charge.")
        live.marks[body.mark] = at
        live.marks.pop(f"auto_{body.mark}", None)
    return {"marks": live.marks}


class LinkIn(BaseModel):
    url: Optional[str] = Field(default=None, max_length=120)
    username: str = Field(default="roaster", pattern="^(roaster|admin)$")
    password: Optional[str] = Field(default=None, max_length=80)   # empty = keep the saved one
    new_bridge_token: bool = False


@router.put("/link")
async def save_link(body: LinkIn, db: AsyncSession = Depends(get_db_session)):
    cfg = await load_cfg(db, force=True)
    url = (body.url or "").strip().rstrip("/") or None
    if url:
        if not url.startswith("http://") and not url.startswith("https://"):
            url = "http://" + url
        host = urllib.parse.urlparse(url).hostname or ""
        if host.endswith(".local"):
            raise HTTPException(status_code=422, detail="The ERP server cannot look up .local names. Use the roaster's IP address (shown on its screen).")
    token = secrets.token_urlsafe(24) if body.new_bridge_token else cfg.get("push_token")
    await db.execute(text("""
        INSERT INTO roaster_link (id, url, username, password, push_token, updated_at)
        VALUES (1, :u, :n, :p, :t, CURRENT_TIMESTAMP)
        ON CONFLICT (id) DO UPDATE SET url = :u, username = :n,
            password = COALESCE(NULLIF(:p, ''), roaster_link.password), push_token = :t, updated_at = CURRENT_TIMESTAMP
    """), {"u": url, "n": body.username, "p": body.password or "", "t": token})
    await db.commit()
    live.cookie = None
    live.error = None
    await load_cfg(db, force=True)
    return {"url": url, "bridge_token": token if body.new_bridge_token else None}


@router.post("/push")
async def push(state: dict, x_roaster_token: Optional[str] = Header(default=None), db: AsyncSession = Depends(get_db_session)):
    """Readings from roaster_bridge.py (when the ERP cannot reach the roaster directly)."""
    cfg = await load_cfg(db)
    tok = cfg.get("push_token")
    if not tok or not x_roaster_token or not secrets.compare_digest(tok, x_roaster_token):
        raise HTTPException(status_code=401, detail="Wrong bridge token.")
    if not isinstance(state.get("bt"), (int, float)):
        raise HTTPException(status_code=422, detail="Not roaster data.")
    live.add(state, "BRIDGE")
    return {"ok": True, "watching": time.time() - live.viewer_at < IDLE_STOP_S}
