"""Roasting: green beans from the Central store -> one roast (a charge of the 2 kg roaster) ->
roasted coffee back to the store, resting (degassing) before packing.

Roast numbers come from an Artisan .alog file (parsed here), from the form, or later from XROS
posting the same JSON to POST /roasting/roasts after drop.
"""
import ast
import json
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from decimal import ROUND_HALF_UP, Decimal
from typing import List, Literal, Optional
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.src.core.database import get_db_session
from apps.api.src.modules.procurement.governance import setting, request_approval
from apps.api.src.modules.procurement.store import default_store
from apps.api.src.modules.procurement.transfers import next_code

router = APIRouter(prefix="/roasting", tags=["Roasting"])

KG = Decimal("0.001")
ROASTER = "Ximalaya 2 kg"
CAPACITY_KG = Decimal("2.0")
MAX_CHARGE_KG = Decimal("2.2")    # a little over the rated 2 kg is accepted, more is a typing mistake
REST_DAYS = 5                     # roasted coffee rests (degasses) before packing
LEVELS = {"LIGHT": "Light", "MEDIUM_LIGHT": "Medium-light", "MEDIUM": "Medium", "MEDIUM_DARK": "Medium-dark", "DARK": "Dark"}
CURVE_POINTS = 240                # curve kept per roast (thinned from Artisan's 1-3 s samples)


def q(x) -> Decimal:
    return Decimal(str(x)).quantize(KG, rounding=ROUND_HALF_UP)


def f(x):
    return float(x) if x is not None else None


# ------------------------------------------------------------------ Artisan .alog

class AlogIn(BaseModel):
    content: str = Field(..., min_length=10, max_length=6_000_000)
    file_name: Optional[str] = Field(default=None, max_length=120)


def parse_alog(content: str) -> dict:
    """Artisan saves a roast as a Python dict literal. literal_eval reads literals only (no code)."""
    try:
        d = ast.literal_eval(content.strip())
    except (ValueError, SyntaxError, MemoryError, RecursionError):
        raise HTTPException(status_code=422, detail="This is not an Artisan roast file (.alog).")
    if not isinstance(d, dict) or "timex" not in d or "temp2" not in d:
        raise HTTPException(status_code=422, detail="This is not an Artisan roast file (.alog).")
    tx, et, bt = d.get("timex") or [], d.get("temp1") or [], d.get("temp2") or []
    n = min(len(tx), len(bt), len(et) if et else len(bt))
    if n < 10:
        raise HTTPException(status_code=422, detail="The roast file has no temperature curve.")
    ti = list(d.get("timeindex") or [0, 0, 0, 0, 0, 0, 0, 0]) + [0] * 8
    charge_i = ti[0] if ti[0] and ti[0] > 0 else 0

    def at(i):  # seconds from charge for an event index (0 = not marked, except charge)
        return round(tx[i] - tx[charge_i]) if i and 0 < i < n else None

    def temp(i):
        return round(float(bt[i]), 1) if i and 0 < i < n and bt[i] not in (None, -1) else None

    c = d.get("computed") or {}
    drop_i = ti[6] if ti[6] and ti[6] < n else n - 1
    fc_i = ti[2]
    # turning point: lowest BT in the first 3 minutes after charge
    window = [(bt[i], i) for i in range(charge_i, min(n, charge_i + 400)) if bt[i] not in (None, -1) and tx[i] - tx[charge_i] <= 180]
    tp_i = min(window)[1] if window else None
    w = d.get("weight") or [0, 0, "g"]
    unit = str(w[2]).lower() if len(w) > 2 else "g"
    div = 1000.0 if unit.startswith("g") else 1.0
    green = round(float(w[0]) / div, 3) if w and w[0] else None
    roasted = round(float(w[1]) / div, 3) if len(w) > 1 and w[1] else None
    # thin the curve to CURVE_POINTS, charge -> drop (+ a little after)
    end = min(n, drop_i + 15)
    idx = list(range(charge_i, end))
    step = max(1, len(idx) // CURVE_POINTS)
    pts = idx[::step]
    curve = {
        "t": [round(tx[i] - tx[charge_i]) for i in pts],
        "bt": [round(float(bt[i]), 1) if bt[i] not in (None, -1) else None for i in pts],
        "et": [round(float(et[i]), 1) if et and et[i] not in (None, -1) else None for i in pts] if et else [],
    }
    drop_time = c.get("DROP_time") or at(drop_i)
    fc_time = c.get("FCs_time") or at(fc_i)
    return {
        "title": d.get("title") or None,
        "roasted_on": d.get("roastisodate") or d.get("roastdate"),
        "green_kg": green, "roasted_kg": roasted,
        "charge_temp": round(float(c["CHARGE_BT"]), 1) if c.get("CHARGE_BT") else temp(charge_i) if charge_i else (round(float(bt[0]), 1) if bt[0] not in (None, -1) else None),
        "tp_time": round(c["TP_time"]) if c.get("TP_time") else (round(tx[tp_i] - tx[charge_i]) if tp_i else None),
        "tp_temp": round(float(c["TP_BT"]), 1) if c.get("TP_BT") else (round(float(bt[tp_i]), 1) if tp_i else None),
        "dry_time": round(c["DRY_time"]) if c.get("DRY_time") else at(ti[1]),
        "fc_time": round(fc_time) if fc_time else None,
        "fc_temp": round(float(c["FCs_BT"]), 1) if c.get("FCs_BT") else temp(fc_i),
        "drop_time": round(drop_time) if drop_time else None,
        "drop_temp": round(float(c["DROP_BT"]), 1) if c.get("DROP_BT") else temp(drop_i),
        "curve": curve,
    }


@router.post("/parse-alog")
async def parse(body: AlogIn):
    return parse_alog(body.content) | {"file_name": body.file_name}


# ------------------------------------------------------------------ overview

def roast_json(r, extra: Optional[dict] = None) -> dict:
    d = {
        "id": str(r["id"]), "code": r["code"], "roasted_at": r["roasted_at"].isoformat(), "roaster": r["roaster"],
        "level": r["level"], "profile": r["profile"], "green_kg": f(r["green_kg"]), "roasted_kg": f(r["roasted_kg"]),
        "loss_pct": f(r["loss_pct"]), "charge_temp": f(r["charge_temp"]), "tp_time": r["tp_time"], "tp_temp": f(r["tp_temp"]),
        "dry_time": r["dry_time"], "fc_time": r["fc_time"], "fc_temp": f(r["fc_temp"]), "drop_time": r["drop_time"],
        "drop_temp": f(r["drop_temp"]), "dev_time": r["dev_time"], "dtr_pct": f(r["dtr_pct"]), "agtron": f(r["agtron"]),
        "source": r["source"], "file_name": r["file_name"], "operator": r["operator"], "note": r["note"],
        "rest_days": r["rest_days"],
    }
    if extra:
        d.update(extra)
    return d


@router.get("/overview")
async def overview(db: AsyncSession = Depends(get_db_session)):
    store = await default_store(db, None)
    now = datetime.now(timezone.utc)
    green = (await db.execute(text("""
        SELECT b.code, b.kind, b.kg, b.grade, b.process_method, b.last_moisture_pct, p.code AS position, mr.code AS mill_run,
               (SELECT COUNT(DISTINCT il.supplier_id) FROM stock_batch_sources s JOIN intake_lots il ON il.id = s.intake_lot_id
                 WHERE s.batch_id = b.id) AS farmers,
               (SELECT string_agg(DISTINCT sp.district, ', ') FROM stock_batch_sources s JOIN intake_lots il ON il.id = s.intake_lot_id
                  JOIN suppliers sp ON sp.id = il.supplier_id WHERE s.batch_id = b.id) AS districts
        FROM stock_batches b
        LEFT JOIN store_positions p ON p.id = b.position_id
        LEFT JOIN mill_runs mr ON mr.id = b.mill_run_id
        WHERE b.location_id = :l AND b.status = 'IN_STOCK' AND b.product = 'GREEN_BEANS' AND b.kg > 0
        ORDER BY array_position(ARRAY['SCREEN_17','SCREEN_18','SCREEN_16','SCREEN_15','SCREEN_14','SCREEN_LOW','REJECT']::varchar[], b.grade) NULLS LAST, b.created_at
    """), {"l": store})).mappings().all()
    roasts = (await db.execute(text("""
        SELECT r.*, (SELECT string_agg(b.code, ', ' ORDER BY b.code) FROM roast_inputs i JOIN stock_batches b ON b.id = i.batch_id
                     WHERE i.roast_id = r.id) AS inputs,
               (SELECT b.code FROM stock_batches b WHERE b.roast_id = r.id LIMIT 1) AS output
        FROM roasts r WHERE r.roasted_at > CURRENT_TIMESTAMP - INTERVAL '60 days' ORDER BY r.roasted_at DESC LIMIT 200
    """))).mappings().all()
    resting = (await db.execute(text("""
        SELECT b.code, b.kg, b.kind, b.roast_level, b.rest_until, r.roasted_at, r.code AS roast, r.profile, p.code AS position
        FROM stock_batches b JOIN roasts r ON r.id = b.roast_id LEFT JOIN store_positions p ON p.id = b.position_id
        WHERE b.status = 'IN_STOCK' AND b.kg > 0 AND b.product = 'ROASTED_BEANS'
        ORDER BY r.roasted_at
    """))).mappings().all()
    week = now - timedelta(days=7)
    today = (now + timedelta(hours=5, minutes=45)).date()
    in_week = [r for r in roasts if r["roasted_at"] >= week]
    lim = await setting(db, "limits")
    return {
        "roaster": {"name": ROASTER, "capacity_kg": float(lim["roaster_capacity_kg"]), "max_charge_kg": float(lim["roaster_max_charge_kg"])},
        "levels": LEVELS, "rest_days": int(lim["rest_days"]),
        "profiles": sorted({r["profile"] for r in roasts if r["profile"]}),
        "green": [{"code": g["code"], "kind": g["kind"], "kg": float(g["kg"]), "grade": g["grade"], "process_method": g["process_method"],
                   "moisture": f(g["last_moisture_pct"]), "position": g["position"], "mill_run": g["mill_run"],
                   "farmers": g["farmers"], "districts": g["districts"]} for g in green],
        "roasts": [roast_json(r, {"inputs": r["inputs"], "output": r["output"],
                                  "spark": (r["curve"] or {}).get("bt", [])[:: max(1, len((r["curve"] or {}).get("bt", [])) // 40)] if r["curve"] else []})
                   for r in roasts],
        "resting": [{"code": x["code"], "kg": float(x["kg"]), "kind": x["kind"], "level": x["roast_level"], "roast": x["roast"],
                     "profile": x["profile"], "position": x["position"], "roasted_at": x["roasted_at"].isoformat(),
                     "rest_until": x["rest_until"].isoformat() if x["rest_until"] else None,
                     "days": round((now - x["roasted_at"]).total_seconds() / 86400, 1),
                     "ready": bool(x["rest_until"] and x["rest_until"] <= now)} for x in resting],
        "stats": {
            "roasts_today": sum(1 for r in roasts if (r["roasted_at"] + timedelta(hours=5, minutes=45)).date() == today),
            "green_week_kg": round(sum(float(r["green_kg"]) for r in in_week), 2),
            "roasted_week_kg": round(sum(float(r["roasted_kg"]) for r in in_week), 2),
            "avg_loss_pct": round(sum(float(r["loss_pct"]) for r in in_week) / len(in_week), 1) if in_week else None,
            "resting_kg": round(sum(float(x["kg"]) for x in resting if not (x["rest_until"] and x["rest_until"] <= now)), 2),
            "ready_kg": round(sum(float(x["kg"]) for x in resting if x["rest_until"] and x["rest_until"] <= now), 2),
        },
    }


# ------------------------------------------------------------------ record a roast

class RoastInput(BaseModel):
    batch_code: str
    kg: Decimal = Field(..., gt=0)


class Curve(BaseModel):
    t: List[float] = Field(default_factory=list, max_length=5000)
    bt: List[Optional[float]] = Field(default_factory=list, max_length=5000)
    et: List[Optional[float]] = Field(default_factory=list, max_length=5000)


class RoastIn(BaseModel):
    client_ref: str = Field(..., min_length=8, max_length=80)
    inputs: List[RoastInput] = Field(..., min_length=1, max_length=6)
    level: Literal["LIGHT", "MEDIUM_LIGHT", "MEDIUM", "MEDIUM_DARK", "DARK"]
    profile: Optional[str] = Field(default=None, max_length=60)
    roasted_kg: Decimal = Field(..., gt=0)
    roasted_at: Optional[datetime] = None
    charge_temp: Optional[float] = Field(default=None, ge=50, le=320)
    tp_time: Optional[int] = Field(default=None, ge=0, le=600)
    tp_temp: Optional[float] = Field(default=None, ge=20, le=250)
    dry_time: Optional[int] = Field(default=None, ge=0, le=1800)
    fc_time: Optional[int] = Field(default=None, ge=60, le=2400)
    fc_temp: Optional[float] = Field(default=None, ge=120, le=260)
    drop_time: Optional[int] = Field(default=None, ge=120, le=3600)
    drop_temp: Optional[float] = Field(default=None, ge=150, le=260)
    agtron: Optional[float] = Field(default=None, ge=20, le=130)
    curve: Optional[Curve] = None
    source: Literal["MANUAL", "ARTISAN", "XROS"] = "MANUAL"
    file_name: Optional[str] = Field(default=None, max_length=120)
    operator: Optional[str] = Field(default=None, max_length=80)
    note: Optional[str] = Field(default=None, max_length=300)
    position_id: Optional[UUID] = None


@router.post("/roasts")
async def record(body: RoastIn, db: AsyncSession = Depends(get_db_session)):
    seen = (await db.execute(text("SELECT code FROM roasts WHERE client_ref = :r"), {"r": body.client_ref})).scalar()
    if seen:
        return {"code": seen, "duplicate": True}
    codes = [i.batch_code for i in body.inputs]
    if len(set(codes)) != len(codes):
        raise HTTPException(status_code=422, detail="The same green batch is listed twice.")
    bs = {r["code"]: r for r in (await db.execute(text("""
        SELECT id, code, product, kg, status, kind, location_id, position_id, grade FROM stock_batches WHERE code = ANY(:c) FOR UPDATE
    """), {"c": codes})).mappings().all()}
    from apps.api.src.modules.procurement.governance import require_placed
    await require_placed(db, list(bs.values()))
    for i in body.inputs:
        b = bs.get(i.batch_code)
        if not b or b["status"] != "IN_STOCK":
            raise HTTPException(status_code=422, detail=f"{i.batch_code} is not in the store.")
        if b["product"] != "GREEN_BEANS":
            raise HTTPException(status_code=422, detail=f"{i.batch_code} is not green beans; mill it first.")
        if q(i.kg) > b["kg"]:
            raise HTTPException(status_code=422, detail=f"{i.batch_code} has only {float(b['kg']):g} kg.")
    green = sum(q(i.kg) for i in body.inputs)
    roasted = q(body.roasted_kg)
    lim = await setting(db, "limits")
    REST_DAYS = int(lim["rest_days"])
    if green > Decimal(str(lim["roaster_max_charge_kg"])):
        raise HTTPException(status_code=422, detail=f"{float(green):g} kg is more than the roaster holds ({float(lim['roaster_capacity_kg']):g} kg). Split it into several roasts.")
    if roasted >= green:
        raise HTTPException(status_code=422, detail="Roasted weight must be less than the green weight that went in.")
    loss = ((green - roasted) / green * 100).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    if body.fc_time and body.drop_time and body.fc_time >= body.drop_time:
        raise HTTPException(status_code=422, detail="First crack must come before drop.")
    dev = (body.drop_time - body.fc_time) if (body.fc_time and body.drop_time) else None
    dtr = (Decimal(dev) / Decimal(body.drop_time) * 100).quantize(Decimal("0.01")) if dev is not None else None
    store = next(iter(bs.values()))["location_id"]
    if body.position_id:
        if (await db.execute(text("SELECT location_id FROM store_positions WHERE id = :p AND active"), {"p": body.position_id})).scalar() != store:
            raise HTTPException(status_code=422, detail="Choose a position in the Central store.")
    at = body.roasted_at or datetime.now(timezone.utc)
    if at.tzinfo is None:
        at = at.replace(tzinfo=timezone.utc)
    curve = None
    if body.curve and body.curve.t:
        c = body.curve
        step = max(1, len(c.t) // CURVE_POINTS)
        curve = {"t": c.t[::step], "bt": c.bt[::step], "et": c.et[::step] if c.et else []}
    code = await next_code(db, "roasts", "RST")
    rid = (await db.execute(text("""
        INSERT INTO roasts (code, roasted_at, store_id, roaster, level, profile, green_kg, roasted_kg, loss_pct, charge_temp,
                            tp_time, tp_temp, dry_time, fc_time, fc_temp, drop_time, drop_temp, dev_time, dtr_pct, agtron,
                            curve, source, file_name, operator, note, rest_days, client_ref)
        VALUES (:code, :at, :store, :roaster, :level, :profile, :g, :r, :loss, :ct, :tpt, :tpb, :dry, :fct, :fcb, :dt, :db,
                :dev, :dtr, :ag, CAST(:curve AS jsonb), :src, :fn, :op, :note, :rest, :ref)
        RETURNING id
    """), {"code": code, "at": at, "store": store, "roaster": ROASTER, "level": body.level, "profile": (body.profile or "").strip() or None,
           "g": green, "r": roasted, "loss": loss, "ct": body.charge_temp, "tpt": body.tp_time, "tpb": body.tp_temp,
           "dry": body.dry_time, "fct": body.fc_time, "fcb": body.fc_temp, "dt": body.drop_time, "db": body.drop_temp,
           "dev": dev, "dtr": dtr, "ag": body.agtron, "curve": json.dumps(curve) if curve else None, "src": body.source,
           "fn": body.file_name, "op": body.operator, "note": body.note, "rest": REST_DAYS, "ref": body.client_ref})).scalar()

    # green out of the store
    lots = defaultdict(Decimal)
    for i in body.inputs:
        b = bs[i.batch_code]
        kg = q(i.kg)
        left = b["kg"] - kg
        await db.execute(text("INSERT INTO roast_inputs (roast_id, batch_id, kg) VALUES (:r, :b, :kg)"), {"r": rid, "b": b["id"], "kg": kg})
        await db.execute(text("""
            UPDATE stock_batches SET kg = :left,
                   status = CASE WHEN CAST(:left AS numeric) <= 0 THEN 'USED' ELSE status END,
                   position_id = CASE WHEN CAST(:left AS numeric) <= 0 THEN NULL ELSE position_id END
            WHERE id = :id
        """), {"left": left, "id": b["id"]})
        await db.execute(text("""
            INSERT INTO stock_movements (batch_id, kind, kg_change, kg_after, from_position_id, note, recorded_by, client_ref, at)
            VALUES (:b, 'ISSUE', :chg, :after, :pos, :note, :by, :ref, :at)
        """), {"b": b["id"], "chg": -kg, "after": left, "pos": b["position_id"], "note": f"Roasted in {code}",
               "by": body.operator, "ref": f"{body.client_ref}-{b['code']}", "at": at})
        # the farmer lots behind this green, by weight
        for s in (await db.execute(text("""
            SELECT intake_lot_id, kg, (SELECT SUM(kg) FROM stock_batch_sources WHERE batch_id = :b) AS total
            FROM stock_batch_sources WHERE batch_id = :b
        """), {"b": b["id"]})).mappings().all():
            if s["total"]:
                lots[s["intake_lot_id"]] += kg * s["kg"] / s["total"]

    # roasted coffee into the store, resting
    lot_total = sum(lots.values()) or Decimal("1")
    micro = len(body.inputs) == 1 and bs[body.inputs[0].batch_code]["kind"] == "MICRO"
    bcode = await next_code(db, "stock_batches", "BAT")
    grade = bs[body.inputs[0].batch_code]["grade"] if len(body.inputs) == 1 else None
    out_id = (await db.execute(text("""
        INSERT INTO stock_batches (code, kind, product, location_id, kg, position_id, grade, roast_id, rest_until, roast_level, created_at)
        VALUES (:code, :kind, 'ROASTED_BEANS', :loc, :kg, :pos, :g, :r, :until, :lvl, :at) RETURNING id
    """), {"code": bcode, "kind": "MICRO" if micro else "MIXED", "loc": store, "kg": roasted, "pos": body.position_id,
           "g": grade, "r": rid, "until": at + timedelta(days=REST_DAYS), "lvl": body.level, "at": at})).scalar()
    for lot, w in lots.items():
        share = q(roasted * w / lot_total)
        if share > 0:
            await db.execute(text("INSERT INTO stock_batch_sources (batch_id, intake_lot_id, kg) VALUES (:b, :l, :kg)"),
                             {"b": out_id, "l": lot, "kg": share})
    await db.execute(text("""
        INSERT INTO stock_movements (batch_id, kind, kg_change, kg_after, to_position_id, note, recorded_by, client_ref, at)
        VALUES (:b, 'RECEIPT', :kg, :kg, :pos, :note, :by, :ref, :at)
    """), {"b": out_id, "kg": roasted, "pos": body.position_id, "note": f"Roasted in {code} ({LEVELS[body.level]})",
           "by": body.operator, "ref": f"roast-{body.client_ref}", "at": at})
    await db.commit()
    # unusual roast loss for the level -> flagged for the admin
    usual = (await setting(db, "roast_loss")).get(body.level)
    tol = (await setting(db, "approvals"))["roast_loss_tolerance_pts"]
    if usual is not None and tol is not None and abs(float(loss) - float(usual)) > float(tol):
        await request_approval(
            db, kind="ROAST_LOSS", mode="REVIEW", ref_code=code,
            title=f"Roast loss {float(loss):g} % on {code} ({LEVELS[body.level].lower()}, usual {float(usual):g} %)",
            detail=f"{float(green):g} kg green → {float(roasted):g} kg roasted. Check the scale, or the level recorded.",
            payload={"loss": float(loss), "usual": float(usual), "level": body.level}, requested_by=body.operator)
        await db.commit()
    return {"code": code, "batch": bcode, "green_kg": float(green), "roasted_kg": float(roasted), "loss_pct": float(loss),
            "dtr_pct": f(dtr), "ready_on": (at + timedelta(days=REST_DAYS)).isoformat()}


@router.get("/roasts/{code}")
async def detail(code: str, db: AsyncSession = Depends(get_db_session)):
    r = (await db.execute(text("SELECT * FROM roasts WHERE code = :c"), {"c": code})).mappings().first()
    if not r:
        raise HTTPException(status_code=404, detail="Roast not found.")
    inputs = (await db.execute(text("""
        SELECT b.code, b.grade, b.kind, i.kg, mr.code AS mill_run FROM roast_inputs i JOIN stock_batches b ON b.id = i.batch_id
        LEFT JOIN mill_runs mr ON mr.id = b.mill_run_id WHERE i.roast_id = :r ORDER BY b.code
    """), {"r": r["id"]})).mappings().all()
    out = (await db.execute(text("""
        SELECT b.code, b.kg, b.status, b.rest_until, p.code AS position FROM stock_batches b
        LEFT JOIN store_positions p ON p.id = b.position_id WHERE b.roast_id = :r
    """), {"r": r["id"]})).mappings().first()
    farmers = (await db.execute(text("""
        SELECT s.full_name, s.district, s.altitude_masl, SUM(src.kg) AS kg
        FROM stock_batches b JOIN stock_batch_sources src ON src.batch_id = b.id
        JOIN intake_lots il ON il.id = src.intake_lot_id JOIN suppliers s ON s.id = il.supplier_id
        WHERE b.roast_id = :r GROUP BY s.full_name, s.district, s.altitude_masl ORDER BY kg DESC
    """), {"r": r["id"]})).mappings().all()
    prev = (await db.execute(text("""
        SELECT code, curve FROM roasts WHERE profile = :p AND id <> :id AND curve IS NOT NULL AND roasted_at < :at
        ORDER BY roasted_at DESC LIMIT 1
    """), {"p": r["profile"], "id": r["id"], "at": r["roasted_at"]})).mappings().first() if r["profile"] else None
    return roast_json(r, {
        "curve": r["curve"],
        "inputs": [{"code": i["code"], "grade": i["grade"], "kind": i["kind"], "kg": float(i["kg"]), "mill_run": i["mill_run"]} for i in inputs],
        "output": {"code": out["code"], "kg": float(out["kg"]), "status": out["status"], "position": out["position"],
                   "rest_until": out["rest_until"].isoformat() if out["rest_until"] else None} if out else None,
        "farmers": [{"name": x["full_name"], "district": x["district"], "altitude": x["altitude_masl"], "kg": round(float(x["kg"]), 2)} for x in farmers],
        "previous": {"code": prev["code"], "curve": prev["curve"]} if prev else None,
    })
