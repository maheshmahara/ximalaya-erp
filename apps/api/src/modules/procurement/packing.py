"""Packing: rested roasted coffee approved by the QC grader -> retail packs with labels.

A pack run takes one roasted batch and turns it into lines of packs (size + grind). Each line is a
finished lot (PKG code on the bag) with units in stock for sales. Packing materials are deducted
once they are being counted (after their first delivery is received).

The public story (GET /packing/story/{code}) is what the QR code on the bag opens: origin, farmers
who agreed to have their name on the bag, milling, roast and cupping - real records only.
"""
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from typing import List, Literal, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.src.core.database import get_db_session
from apps.api.src.modules.procurement.transfers import next_code

router = APIRouter(prefix="/packing", tags=["Packing"])

GRINDS = {"WHOLE": "Whole bean", "ESPRESSO": "Ground for espresso", "FILTER": "Ground for filter", "FRENCH_PRESS": "Ground for French press"}
SHELF_DAYS = {"WHOLE": 180, "GROUND": 90}   # best before, from the roast date
LEVELS = {"LIGHT": "Light", "MEDIUM_LIGHT": "Medium-light", "MEDIUM": "Medium", "MEDIUM_DARK": "Medium-dark", "DARK": "Dark"}
METHODS = {"WASHED": "Washed", "NATURAL": "Natural", "HONEY": "Honey", "ANAEROBIC": "Anaerobic"}
SCREENS = {"SCREEN_17": "Screen 17", "SCREEN_16": "Screen 16", "SCREEN_15": "Screen 15", "REJECT": "Below 15 & rejects",
           "SCREEN_18": "Screen 18+", "SCREEN_14": "Screen 14–15", "SCREEN_LOW": "Below screen 14"}  # last three: older runs
USES = {"FILTER": "Filter", "ESPRESSO": "Espresso", "OMNI": "Filter & espresso", "DRIP_BAG": "Drip bags", "BLEND": "Blend"}

ROASTED_SQL = """
    SELECT b.id, b.code, b.kg, b.kind, b.grade, b.roast_level, b.position_id, b.location_id, b.rest_until, b.cup_score, b.cup_notes, b.cup_approved, b.created_at,
           r.code AS roast, r.profile, r.roasted_at, p.code AS position,
           (SELECT cr.recommended_use FROM cupping_samples cs JOIN cupping_results cr ON cr.sample_id = cs.id
             WHERE cs.batch_id = b.id ORDER BY cr.decided_at DESC LIMIT 1) AS use,
           (SELECT cs.status FROM cupping_samples cs WHERE cs.batch_id = b.id ORDER BY cs.sent_at DESC LIMIT 1) AS sample_status,
           (SELECT string_agg(DISTINCT sp.district, ', ') FROM stock_batch_sources s JOIN intake_lots il ON il.id = s.intake_lot_id
              JOIN suppliers sp ON sp.id = il.supplier_id WHERE s.batch_id = b.id) AS districts
    FROM stock_batches b JOIN roasts r ON r.id = b.roast_id LEFT JOIN store_positions p ON p.id = b.position_id
    WHERE b.product = 'ROASTED_BEANS' AND b.status = 'IN_STOCK' AND b.kg > 0
"""


def f(x):
    return float(x) if x is not None else None


def batch_state(b, now):
    if b["cup_approved"] is None:
        why = ("the cupping result waits for admin approval" if b["sample_status"] == "FINAL"
               else "waiting for the cupping result" if b["sample_status"] else "no cupping sample sent yet")
        return "NOT_CUPPED", why
    if not b["cup_approved"]:
        return "REJECTED", "the QC grader did not approve it for packing"
    if b["rest_until"] and b["rest_until"] > now:
        return "RESTING", f"resting until {(b['rest_until'] + timedelta(hours=5, minutes=45)).strftime('%d %b, %H:%M')}"
    return "READY", None


@router.get("/overview")
async def overview(db: AsyncSession = Depends(get_db_session)):
    now = datetime.now(timezone.utc)
    rows = (await db.execute(text(ROASTED_SQL + " ORDER BY b.created_at"))).mappings().all()
    roasted = []
    for b in rows:
        st, why = batch_state(b, now)
        roasted.append({"code": b["code"], "kg": float(b["kg"]), "kind": b["kind"], "grade": b["grade"], "level": b["roast_level"],
                        "roast": b["roast"], "profile": b["profile"], "roasted_at": b["roasted_at"].isoformat(), "position": b["position"],
                        "districts": b["districts"], "score": f(b["cup_score"]), "notes": b["cup_notes"] or [], "use": b["use"],
                        "state": st, "why": why,
                        "rest_until": b["rest_until"].isoformat() if b["rest_until"] else None})
    skus = (await db.execute(text("SELECT code, name, grams, kind FROM pack_skus WHERE active ORDER BY sort"))).mappings().all()
    stock = (await db.execute(text("""
        SELECT k.code AS sku, k.name, COALESCE(SUM(p.units_left), 0) AS units, COUNT(p.id) FILTER (WHERE p.units_left > 0) AS lots
        FROM pack_skus k LEFT JOIN packs p ON p.sku = k.code WHERE k.active GROUP BY k.code, k.name, k.sort ORDER BY k.sort
    """))).mappings().all()
    packs = (await db.execute(text("""
        SELECT p.code, p.sku, k.name, k.grams, p.grind, p.units, p.units_left, p.roasted_on, p.best_before, p.created_at,
               b.code AS batch, b.cup_score, b.cup_notes, b.roast_level, r.profile, pr.code AS run
        FROM packs p JOIN pack_skus k ON k.code = p.sku JOIN stock_batches b ON b.id = p.batch_id
        LEFT JOIN roasts r ON r.id = b.roast_id JOIN pack_runs pr ON pr.id = p.run_id
        ORDER BY p.created_at DESC LIMIT 200
    """))).mappings().all()
    mats = (await db.execute(text("""
        SELECT m.code, m.name, m.unit, m.on_hand, m.low_at,
               (SELECT string_agg(k.name, ', ') FROM sku_materials sm JOIN pack_skus k ON k.code = sm.sku WHERE sm.material = m.code) AS used_for
        FROM packing_materials m ORDER BY m.sort
    """))).mappings().all()
    return {
        "roasted": roasted,
        "skus": [dict(s) for s in skus],
        "grinds": GRINDS,
        "stock": [{"sku": s["sku"], "name": s["name"], "units": int(s["units"]), "lots": s["lots"]} for s in stock],
        "packs": [{"code": p["code"], "sku": p["sku"], "name": p["name"], "grams": p["grams"], "grind": p["grind"], "units": p["units"],
                   "units_left": p["units_left"], "roasted_on": p["roasted_on"].isoformat(), "best_before": p["best_before"].isoformat(),
                   "packed_at": p["created_at"].isoformat(), "batch": p["batch"], "score": f(p["cup_score"]), "notes": p["cup_notes"] or [],
                   "level": p["roast_level"], "profile": p["profile"], "run": p["run"]} for p in packs],
        "materials": [{"code": m["code"], "name": m["name"], "unit": m["unit"], "on_hand": m["on_hand"], "low_at": m["low_at"],
                       "used_for": m["used_for"], "low": m["on_hand"] is not None and m["on_hand"] <= m["low_at"]} for m in mats],
    }


# ------------------------------------------------------------------ pack run

class Line(BaseModel):
    sku: str
    grind: Literal["WHOLE", "ESPRESSO", "FILTER", "FRENCH_PRESS"] = "WHOLE"
    units: int = Field(..., ge=1, le=5000)


class RunIn(BaseModel):
    client_ref: str = Field(..., min_length=8, max_length=80)
    batch_code: str
    lines: List[Line] = Field(..., min_length=1, max_length=12)
    loss_g: int = Field(0, ge=0, le=50000)
    pack_early: bool = False          # pack before the rest is over (recorded)
    operator: Optional[str] = Field(default=None, max_length=80)
    note: Optional[str] = Field(default=None, max_length=300)


@router.post("/runs")
async def pack(body: RunIn, db: AsyncSession = Depends(get_db_session)):
    seen = (await db.execute(text("SELECT code FROM pack_runs WHERE client_ref = :r"), {"r": body.client_ref})).scalar()
    if seen:
        return {"code": seen, "duplicate": True}
    b = (await db.execute(text(ROASTED_SQL.replace("WHERE b.product", "WHERE b.code = :c AND b.product") + " FOR UPDATE OF b"),
                          {"c": body.batch_code})).mappings().first()
    if not b:
        raise HTTPException(status_code=422, detail=f"{body.batch_code} is not roasted coffee in the store.")
    from apps.api.src.modules.procurement.governance import require_placed
    await require_placed(db, [dict(b)])
    now = datetime.now(timezone.utc)
    st, why = batch_state(b, now)
    if st in ("NOT_CUPPED", "REJECTED"):
        raise HTTPException(status_code=422, detail=f"{b['code']} cannot be packed: {why}.")
    if st == "RESTING" and not body.pack_early:
        raise HTTPException(status_code=422, detail=f"{b['code']} is still {why}. Tick 'pack before the rest is over' if you mean to.")
    skus = {s["code"]: s for s in (await db.execute(text("SELECT code, name, grams, kind FROM pack_skus WHERE active"))).mappings().all()}
    lines = {}
    for ln in body.lines:
        if ln.sku not in skus:
            raise HTTPException(status_code=422, detail=f"Unknown pack size {ln.sku}.")
        grind = "FILTER" if skus[ln.sku]["kind"] == "DRIP" else ln.grind      # drip bags are always filter grind
        key = (ln.sku, grind)
        lines[key] = lines.get(key, 0) + ln.units
    need = sum(Decimal(skus[s]["grams"]) * u for (s, _), u in lines.items()) / 1000
    loss = Decimal(body.loss_g) / 1000
    if need + loss > b["kg"]:
        raise HTTPException(status_code=422, detail=f"That needs {float(need + loss):g} kg; {b['code']} has {float(b['kg']):g} kg.")
    # materials: only those being counted are checked
    use = {}
    for (s, _), u in lines.items():
        for m in (await db.execute(text("SELECT material, qty FROM sku_materials WHERE sku = :s"), {"s": s})).mappings().all():
            use[m["material"]] = use.get(m["material"], 0) + m["qty"] * u
    mats = {m["code"]: m for m in (await db.execute(text("SELECT code, name, on_hand FROM packing_materials WHERE code = ANY(:c) FOR UPDATE"),
                                                    {"c": list(use)})).mappings().all()}
    short = [f"{mats[c]['name']} ({mats[c]['on_hand']} left, {q} needed)" for c, q in use.items()
             if mats.get(c) and mats[c]["on_hand"] is not None and mats[c]["on_hand"] < q]
    if short:
        raise HTTPException(status_code=422, detail="Not enough packing material: " + "; ".join(short) + ".")

    code = await next_code(db, "pack_runs", "PKR")
    rid = (await db.execute(text("""
        INSERT INTO pack_runs (code, batch_id, kg_packed, loss_kg, early, operator, note, client_ref)
        VALUES (:c, :b, :kg, :loss, :early, :op, :n, :r) RETURNING id
    """), {"c": code, "b": b["id"], "kg": need, "loss": loss, "early": st == "RESTING", "op": body.operator, "n": body.note,
           "r": body.client_ref})).scalar()
    roasted_on = (b["roasted_at"] + timedelta(hours=5, minutes=45)).date()
    from apps.api.src.modules.procurement.governance import setting
    shelf = await setting(db, "limits")
    made = []
    for (s, grind), u in lines.items():
        pcode = await next_code(db, "packs", "PKG")
        bb = roasted_on + timedelta(days=int(shelf["shelf_days_whole"] if grind == "WHOLE" else shelf["shelf_days_ground"]))
        await db.execute(text("""
            INSERT INTO packs (code, run_id, batch_id, sku, grind, units, units_left, roasted_on, best_before)
            VALUES (:c, :r, :b, :s, :g, :u, :u, :ro, :bb)
        """), {"c": pcode, "r": rid, "b": b["id"], "s": s, "g": grind, "u": u, "ro": roasted_on, "bb": bb})
        made.append({"code": pcode, "sku": s, "name": skus[s]["name"], "grind": grind, "units": u, "best_before": bb.isoformat()})
    left = b["kg"] - need - loss
    await db.execute(text("""
        UPDATE stock_batches SET kg = :left, status = CASE WHEN CAST(:left AS numeric) <= 0 THEN 'USED' ELSE status END,
               position_id = CASE WHEN CAST(:left AS numeric) <= 0 THEN NULL ELSE position_id END WHERE id = :id
    """), {"left": left, "id": b["id"]})
    await db.execute(text("""
        INSERT INTO stock_movements (batch_id, kind, kg_change, kg_after, note, recorded_by, client_ref)
        VALUES (:b, 'ISSUE', :chg, :after, :note, :by, :ref)
    """), {"b": b["id"], "chg": -(need + loss), "after": left,
           "note": f"Packed in {code}: " + ", ".join(f"{m['units']} × {m['name']}" for m in made) + (f" (+{body.loss_g} g loss)" if body.loss_g else ""),
           "by": body.operator, "ref": f"pack-{body.client_ref}"})
    for c, q in use.items():
        if mats.get(c) and mats[c]["on_hand"] is not None:
            after = mats[c]["on_hand"] - q
            await db.execute(text("UPDATE packing_materials SET on_hand = :a WHERE code = :c"), {"a": after, "c": c})
            await db.execute(text("""
                INSERT INTO material_moves (material, change, on_hand_after, reason, run_id) VALUES (:m, :ch, :a, 'USED', :r)
            """), {"m": c, "ch": -q, "a": after, "r": rid})
    await db.commit()
    return {"code": code, "packs": made, "kg_packed": float(need), "kg_left": float(left), "early": st == "RESTING"}


# ------------------------------------------------------------------ materials

class MatIn(BaseModel):
    qty: int = Field(..., ge=-100000, le=100000)
    reason: Literal["RECEIVED", "COUNT"] = "RECEIVED"   # COUNT = set the counted number
    low_at: Optional[int] = Field(default=None, ge=0, le=100000)
    note: Optional[str] = Field(default=None, max_length=200)


@router.post("/materials/{code}")
async def material(code: str, body: MatIn, db: AsyncSession = Depends(get_db_session)):
    m = (await db.execute(text("SELECT code, on_hand FROM packing_materials WHERE code = :c FOR UPDATE"), {"c": code})).mappings().first()
    if not m:
        raise HTTPException(status_code=404, detail="Material not found.")
    if body.reason == "COUNT":
        if body.qty < 0:
            raise HTTPException(status_code=422, detail="A count cannot be below zero.")
        after, change = body.qty, body.qty - (m["on_hand"] or 0)
    else:
        if body.qty <= 0:
            raise HTTPException(status_code=422, detail="Enter how many arrived.")
        after, change = (m["on_hand"] or 0) + body.qty, body.qty
    await db.execute(text("UPDATE packing_materials SET on_hand = :a, low_at = COALESCE(:l, low_at) WHERE code = :c"),
                     {"a": after, "l": body.low_at, "c": code})
    await db.execute(text("INSERT INTO material_moves (material, change, on_hand_after, reason, note) VALUES (:m, :ch, :a, :r, :n)"),
                     {"m": code, "ch": change, "a": after, "r": body.reason, "n": body.note})
    await db.commit()
    return {"code": code, "on_hand": after}


# ------------------------------------------------------------------ label + public story

async def pack_story(db: AsyncSession, code: str, public: bool):
    p = (await db.execute(text("""
        SELECT p.code, p.sku, k.name, k.grams, k.kind, p.grind, p.units, p.roasted_on, p.best_before, p.created_at,
               b.id AS batch_id, b.code AS batch, b.kind AS batch_kind, b.grade, b.roast_level, b.cup_score, b.cup_notes,
               r.code AS roast, r.profile, r.roasted_at, r.drop_time, r.dev_time, r.dtr_pct, r.curve,
               (SELECT cr.recommended_use FROM cupping_samples cs JOIN cupping_results cr ON cr.sample_id = cs.id
                 WHERE cs.batch_id = b.id ORDER BY cr.decided_at DESC LIMIT 1) AS use,
               (SELECT cr.comment FROM cupping_samples cs JOIN cupping_results cr ON cr.sample_id = cs.id
                 WHERE cs.batch_id = b.id ORDER BY cr.decided_at DESC LIMIT 1) AS cup_comment
        FROM packs p JOIN pack_skus k ON k.code = p.sku JOIN stock_batches b ON b.id = p.batch_id LEFT JOIN roasts r ON r.id = b.roast_id
        WHERE p.code = :c
    """), {"c": code})).mappings().first()
    if not p:
        raise HTTPException(status_code=404, detail="We could not find this pack code.")
    origin = (await db.execute(text("""
        SELECT s.full_name, s.district, s.altitude_masl, s.name_on_bag_consent, s.supplier_type, SUM(src.kg) AS kg,
               MIN(il.intake_timestamp) AS first_at, MAX(il.intake_timestamp) AS last_at
        FROM stock_batch_sources src JOIN intake_lots il ON il.id = src.intake_lot_id JOIN suppliers s ON s.id = il.supplier_id
        WHERE src.batch_id = :b GROUP BY s.id ORDER BY kg DESC
    """), {"b": p["batch_id"]})).mappings().all()
    green = (await db.execute(text("""
        SELECT gb.grade, gb.process_method, mr.code AS mill_run, mr.finished_at, mr.product_in
        FROM roast_inputs ri JOIN roasts r ON r.id = ri.roast_id JOIN stock_batches gb ON gb.id = ri.batch_id
        LEFT JOIN mill_runs mr ON mr.id = gb.mill_run_id
        WHERE r.id = (SELECT roast_id FROM stock_batches WHERE id = :b)
    """), {"b": p["batch_id"]})).mappings().all()
    total = sum(float(o["kg"]) for o in origin) or 1
    alts = [o["altitude_masl"] for o in origin if o["altitude_masl"]]
    named = [o for o in origin if o["name_on_bag_consent"]]
    methods = sorted({METHODS.get(g["process_method"], g["process_method"]) for g in green if g["process_method"]})
    months = [o["first_at"] for o in origin if o["first_at"]] + [o["last_at"] for o in origin if o["last_at"]]
    d = {
        "code": p["code"], "product": p["name"], "grams": p["grams"], "kind": p["kind"],
        "grind": p["grind"], "grind_label": GRINDS[p["grind"]],
        "roasted_on": p["roasted_on"].isoformat(), "best_before": p["best_before"].isoformat(),
        "name": p["profile"] or "Nepal specialty coffee",
        "level": LEVELS.get(p["roast_level"], p["roast_level"]),
        "score": f(p["cup_score"]), "notes": p["cup_notes"] or [], "use": USES.get(p["use"]) if p["use"] else None,
        "cup_comment": p["cup_comment"],
        "screen": SCREENS.get(p["grade"]) if p["grade"] else None,
        "process": ", ".join(methods) or None,
        "districts": sorted({o["district"] for o in origin if o["district"]}),
        "altitude": [min(alts), max(alts)] if alts else None,
        "micro_lot": p["batch_kind"] == "MICRO",
        "farmers_total": len(origin),
        # only farmers who agreed to have their name on the bag
        "farmers": [{"name": o["full_name"], "district": o["district"], "altitude": o["altitude_masl"],
                     "share_pct": round(float(o["kg"]) / total * 100)} for o in named],
        "harvest": [min(months).isoformat(), max(months).isoformat()] if months else None,
        "milled_on": max((g["finished_at"] for g in green if g["finished_at"]), default=None),
        "roast": {"code": p["roast"], "total_time": p["drop_time"], "dev_time": p["dev_time"], "dtr_pct": f(p["dtr_pct"]),
                  "curve": (p["curve"] or {}).get("bt") and {"t": p["curve"]["t"], "bt": p["curve"]["bt"]} if p["curve"] else None},
    }
    if d["milled_on"]:
        d["milled_on"] = d["milled_on"].isoformat()
    if not public:
        d.update({"batch": p["batch"], "units": p["units"]})
    return d


@router.get("/packs/{code}")
async def pack_detail(code: str, db: AsyncSession = Depends(get_db_session)):
    return await pack_story(db, code, public=False)


@router.get("/story/{code}")
async def story(code: str, db: AsyncSession = Depends(get_db_session)):
    """Public: what the QR code on the bag opens. No internal codes, no locations, only consented names."""
    return await pack_story(db, code.strip().upper(), public=True)
