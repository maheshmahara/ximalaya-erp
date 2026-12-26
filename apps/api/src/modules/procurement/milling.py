"""Milling: Central store batches go into a milling run and come back to the store as new batches.

DRY run (hulling)  parchment / dry cherry
    issue from store -> CHECK: weigh + moisture (3+ readings)
        <= 11 %  -> READY (hull now)
        >  11 %  -> DRYING -> drying checks until <= 11 % -> READY
    -> finish: weigh every output (screen 17, 16, 15, below 15 & rejects, husk)
       -> green bean batches back to the Central store, yield % recorded.

WET run  red cherry, method washed / natural / honey / anaerobic
    issue from store -> PROCESSING (pulping, fermentation) -> DRYING -> <= target -> READY
    -> finish: parchment (or dry cherry for natural) + pulp weighed -> batch back to the store.

Every kg is accounted for in the store ledger (ISSUE out, RECEIPT in, RETURN on cancel) and each
output batch keeps the farmer lots it came from (stock_batch_sources), shared out by weight.
"""
import json
from collections import defaultdict
from datetime import datetime, timezone
from decimal import ROUND_HALF_UP, Decimal
from typing import List, Literal, Optional
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.src.core.database import get_db_session
from apps.api.src.modules.procurement.governance import setting, request_approval

from apps.api.src.modules.procurement.store import BATCH_SQL, batch_json, default_store
from apps.api.src.modules.procurement.transfers import next_code

router = APIRouter(prefix="/milling", tags=["Milling"])

KG = Decimal("0.001")
MILL_MAX_MOISTURE = Decimal("11.0")  # Ximalaya rule: hull only at 11 % or below, otherwise dry first
MIN_READINGS = 3
DRY_INPUTS = ("PARCHMENT", "DRY_CHERRY")
WET_INPUTS = ("RED_CHERRY",)
METHODS = ("WASHED", "NATURAL", "HONEY", "ANAEROBIC")
GREEN_GRADES = ("SCREEN_17", "SCREEN_16", "SCREEN_15", "REJECT")  # graded on screens 17, 16 and 15 only
GRADE_LABEL = {
    "SCREEN_17": "Screen 17", "SCREEN_16": "Screen 16", "SCREEN_15": "Screen 15", "REJECT": "Below 15 & rejects",
    # older runs, graded before screens 15-17 only
    "SCREEN_18": "Screen 18+", "SCREEN_14": "Screen 14–15", "SCREEN_LOW": "Below 14", "HUSK": "Husk", "PARCHMENT": "Parchment", "DRY_CHERRY": "Dry cherry", "PULP": "Pulp & skin",
}
# what each output grade is stored as
OUTPUT_PRODUCT = {g: "GREEN_BEANS" for g in GREEN_GRADES} | {"PARCHMENT": "PARCHMENT", "DRY_CHERRY": "DRY_CHERRY"}


def q(x) -> Decimal:
    return Decimal(str(x)).quantize(KG, rounding=ROUND_HALF_UP)


def avg(readings: List[float]) -> Decimal:
    return (sum(Decimal(str(r)) for r in readings) / len(readings)).quantize(Decimal("0.1"), rounding=ROUND_HALF_UP)


def f(x):
    return float(x) if x is not None else None


async def _run(db: AsyncSession, code: str, lock: bool = False):
    r = (await db.execute(text(f"SELECT * FROM mill_runs WHERE code = :c{' FOR UPDATE' if lock else ''}"), {"c": code})).mappings().first()
    if not r:
        raise HTTPException(status_code=404, detail="Milling run not found.")
    return r


def run_json(r, extra: Optional[dict] = None) -> dict:
    now = datetime.now(timezone.utc)
    d = {
        "id": str(r["id"]), "code": r["code"], "kind": r["kind"], "method": r["method"], "product_in": r["product_in"],
        "status": r["status"], "input_kg": f(r["input_kg"]), "checked_kg": f(r["checked_kg"]),
        "start_moisture_pct": f(r["start_moisture_pct"]), "moisture_pct": f(r["moisture_pct"]),
        "target_moisture_pct": f(r["target_moisture_pct"]), "process_note": r["process_note"],
        "fermentation_hours": f(r["fermentation_hours"]),
        "output_kg": f(r["output_kg"]), "byproduct_kg": f(r["byproduct_kg"]), "reject_kg": f(r["reject_kg"]),
        "yield_pct": f(r["yield_pct"]), "out_moisture_pct": f(r["out_moisture_pct"]), "note": r["note"],
        "started_at": r["started_at"].isoformat(), "ready_at": r["ready_at"].isoformat() if r["ready_at"] else None,
        "finished_at": r["finished_at"].isoformat() if r["finished_at"] else None,
        "days": (((r["finished_at"] or now) - r["started_at"]).total_seconds() / 86400),
        "cancelled_reason": r["cancelled_reason"],
    }
    if extra:
        d.update(extra)
    return d


# ------------------------------------------------------------------ overview

@router.get("/overview")
async def overview(db: AsyncSession = Depends(get_db_session)):
    store = await default_store(db, None)
    rows = (await db.execute(text(BATCH_SQL + """
        WHERE b.location_id = :l AND b.status = 'IN_STOCK' AND b.kg > 0
          AND b.product IN ('RED_CHERRY', 'DRY_CHERRY', 'PARCHMENT')
        ORDER BY b.next_destination IN ('DRY_MILL', 'WET_MILL') DESC NULLS LAST, b.created_at
    """), {"l": store})).mappings().all()
    runs = (await db.execute(text("""
        SELECT r.*, (SELECT string_agg(b.code, ', ' ORDER BY b.code) FROM mill_run_inputs i JOIN stock_batches b ON b.id = i.batch_id
                     WHERE i.run_id = r.id) AS inputs,
               (SELECT json_agg(json_build_object('moisture', c.moisture_pct, 'at', c.at) ORDER BY c.at)
                  FROM mill_checks c WHERE c.run_id = r.id AND c.kind IN ('PRE', 'DRYING')) AS trend
        FROM mill_runs r
        WHERE r.status NOT IN ('DONE', 'CANCELLED') OR r.finished_at > CURRENT_TIMESTAMP - INTERVAL '60 days'
        ORDER BY r.started_at DESC
    """))).mappings().all()
    done = [r for r in runs if r["status"] == "DONE" and r["kind"] == "DRY" and r["yield_pct"] is not None]
    month = datetime.now(timezone.utc).replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    lim = await setting(db, "limits")
    return {
        "store_id": str(store),
        "rule": {"max_moisture": float(lim["mill_max_moisture"]), "min_readings": int(lim["min_readings"])},
        "grades": GRADE_LABEL,
        "available": [batch_json(r) for r in rows],
        "runs": [run_json(r, {"inputs": r["inputs"], "trend": r["trend"] or []}) for r in runs],
        "stats": {
            "checking": sum(1 for r in runs if r["status"] in ("CHECK", "PROCESSING")),
            "drying": sum(1 for r in runs if r["status"] == "DRYING"),
            "ready": sum(1 for r in runs if r["status"] == "READY"),
            "green_this_month_kg": round(sum(float(r["output_kg"] or 0) for r in done if r["finished_at"] >= month), 3),
            "avg_yield_pct": round(sum(float(r["yield_pct"]) for r in done) / len(done), 1) if done else None,
        },
    }


# ------------------------------------------------------------------ start a run

class RunInput(BaseModel):
    batch_code: str
    kg: Decimal = Field(..., gt=0)


class RunStart(BaseModel):
    client_ref: str = Field(..., min_length=8, max_length=80)
    kind: Literal["DRY", "WET"]
    method: Optional[Literal["WASHED", "NATURAL", "HONEY", "ANAEROBIC"]] = None
    inputs: List[RunInput] = Field(..., min_length=1, max_length=40)
    note: Optional[str] = Field(default=None, max_length=300)
    recorded_by: Optional[str] = Field(default=None, max_length=80)
    # the store sends it to the mill; milling starts only once the mill has received it
    handover: bool = False


@router.post("/runs")
async def start_run(body: RunStart, db: AsyncSession = Depends(get_db_session)):
    seen = (await db.execute(text("SELECT code FROM mill_runs WHERE client_ref = :r"), {"r": body.client_ref})).scalar()
    if seen:
        return {"code": seen, "duplicate": True}
    if body.kind == "WET" and not body.method:
        raise HTTPException(status_code=422, detail="Choose the processing method: washed, natural, honey or anaerobic.")
    proc = await setting(db, "process")
    lim = await setting(db, "limits")
    if body.kind == "WET" and body.method not in proc["wet_methods"]:
        raise HTTPException(status_code=422, detail=f"{body.method.title()} processing is switched off in the admin's process rules.")
    codes = [i.batch_code for i in body.inputs]
    if len(set(codes)) != len(codes):
        raise HTTPException(status_code=422, detail="The same batch is listed twice.")
    bs = {r["code"]: r for r in (await db.execute(text("""
        SELECT id, code, product, kg, status, location_id, position_id FROM stock_batches WHERE code = ANY(:c) FOR UPDATE
    """), {"c": codes})).mappings().all()}
    allowed = tuple(p for p, k in proc["routing"].items() if k == body.kind)
    from apps.api.src.modules.procurement.governance import require_placed
    await require_placed(db, list(bs.values()))
    products = set()
    for i in body.inputs:
        b = bs.get(i.batch_code)
        if not b or b["status"] != "IN_STOCK":
            raise HTTPException(status_code=422, detail=f"{i.batch_code} is not in the store.")
        if b["product"] not in allowed:
            what = "parchment or dry cherry" if body.kind == "DRY" else "red cherry"
            raise HTTPException(status_code=422, detail=f"{i.batch_code} is {b['product'].replace('_', ' ').lower()}; this run takes {what}.")
        if q(i.kg) > b["kg"]:
            raise HTTPException(status_code=422, detail=f"{i.batch_code} has only {float(b['kg']):g} kg.")
        products.add(b["product"])
    if len(products) > 1:
        raise HTTPException(status_code=422, detail="Mill parchment and dry cherry in separate runs.")
    store = next(iter(bs.values()))["location_id"]
    total = sum(q(i.kg) for i in body.inputs)
    code = await next_code(db, "mill_runs", "MIL")
    status = "ISSUED" if body.handover else ("CHECK" if body.kind == "DRY" else "PROCESSING")
    run_id = (await db.execute(text("""
        INSERT INTO mill_runs (code, kind, method, product_in, status, store_id, input_kg, note, client_ref, target_moisture_pct)
        VALUES (:code, :k, :m, :p, :s, :store, :kg, :note, :ref, :t) RETURNING id
    """), {"code": code, "k": body.kind, "m": body.method, "p": products.pop(), "s": status, "store": store, "kg": total,
           "note": body.note, "ref": body.client_ref, "t": Decimal(str(lim["mill_max_moisture"]))})).scalar()
    for i in body.inputs:
        b = bs[i.batch_code]
        kg = q(i.kg)
        left = b["kg"] - kg
        await db.execute(text("INSERT INTO mill_run_inputs (run_id, batch_id, kg) VALUES (:r, :b, :kg)"),
                         {"r": run_id, "b": b["id"], "kg": kg})
        await db.execute(text("""
            UPDATE stock_batches SET kg = :left,
                   status = CASE WHEN CAST(:left AS numeric) <= 0 THEN 'USED' ELSE status END,
                   position_id = CASE WHEN CAST(:left AS numeric) <= 0 THEN NULL ELSE position_id END
            WHERE id = :id
        """), {"left": left, "id": b["id"]})
        await db.execute(text("""
            INSERT INTO stock_movements (batch_id, kind, kg_change, kg_after, from_position_id, note, recorded_by, client_ref)
            VALUES (:b, 'ISSUE', :chg, :after, :pos, :note, :by, :ref)
        """), {"b": b["id"], "chg": -kg, "after": left, "pos": b["position_id"], "note": f"Issued to milling run {code}",
               "by": body.recorded_by, "ref": f"{body.client_ref}-{b['code']}"})
    await db.commit()
    return {"code": code, "status": status, "input_kg": float(total)}


class MillReceive(BaseModel):
    received_kg: Decimal = Field(..., gt=0, max_digits=12, decimal_places=3)
    received_by: Optional[str] = Field(default=None, max_length=80)
    note: Optional[str] = Field(default=None, max_length=300)


@router.post("/runs/{code}/receive")
async def mill_receive(code: str, body: MillReceive, db: AsyncSession = Depends(get_db_session)):
    """The mill confirms the coffee the store sent. The run then starts (dry: moisture check, wet: processing).
    A weight more than 1 % off what the store sent is written in the run's note for the manager to see."""
    r = (await db.execute(text("SELECT id, kind, status, input_kg, note FROM mill_runs WHERE code = :c FOR UPDATE"), {"c": code})).mappings().first()
    if not r:
        raise HTTPException(status_code=404, detail="Run not found.")
    if r["status"] != "ISSUED":
        raise HTTPException(status_code=422, detail=f"{code} is already received.")
    sent = Decimal(r["input_kg"])
    got = q(body.received_kg)
    if got > sent * Decimal("1.02"):
        raise HTTPException(status_code=422, detail=f"More than the store sent ({sent:g} kg). Weigh again.")
    diff = sent - got
    note = r["note"] or ""
    if sent and abs(diff) / sent > Decimal("0.01"):
        note = (note + " · " if note else "") + f"Mill received {got:g} kg of {sent:g} kg sent ({diff:+g} kg)"
    if body.note:
        note = (note + " · " if note else "") + body.note
    nxt = "CHECK" if r["kind"] == "DRY" else "PROCESSING"
    await db.execute(text("""
        UPDATE mill_runs SET status = :s, received_kg = :g, received_at = CURRENT_TIMESTAMP, received_by = :by, note = :n WHERE id = :id
    """), {"s": nxt, "g": got, "by": body.received_by, "n": note or None, "id": r["id"]})
    await db.commit()
    return {"code": code, "status": nxt, "received_kg": float(got), "sent_kg": float(sent), "difference_kg": float(diff)}


# ------------------------------------------------------------------ wet processing step

class Process(BaseModel):
    fermentation_hours: Optional[Decimal] = Field(default=None, ge=0, le=500)
    note: Optional[str] = Field(default=None, max_length=300)


@router.post("/runs/{code}/process")
async def processed(code: str, body: Process, db: AsyncSession = Depends(get_db_session)):
    r = await _run(db, code, lock=True)
    if r["status"] != "PROCESSING":
        raise HTTPException(status_code=409, detail="This run is not at the processing step.")
    await db.execute(text("""
        UPDATE mill_runs SET status = 'DRYING', fermentation_hours = :h, process_note = :n WHERE id = :id
    """), {"h": body.fermentation_hours, "n": body.note, "id": r["id"]})
    await db.commit()
    return {"code": code, "status": "DRYING"}


# ------------------------------------------------------------------ moisture checks

class Check(BaseModel):
    client_ref: str = Field(..., min_length=8, max_length=80)
    readings: List[float] = Field(..., min_length=1, max_length=12)
    kg: Optional[Decimal] = Field(default=None, gt=0)
    note: Optional[str] = Field(default=None, max_length=200)
    recorded_by: Optional[str] = Field(default=None, max_length=80)


@router.post("/runs/{code}/check")
async def check(code: str, body: Check, db: AsyncSession = Depends(get_db_session)):
    """Weigh + moisture before milling (CHECK), or a drying check (DRYING). <= target -> READY."""
    seen = (await db.execute(text("SELECT result, moisture_pct FROM mill_checks WHERE client_ref = :r"), {"r": body.client_ref})).first()
    r = await _run(db, code, lock=True)
    if seen:
        return {"code": code, "status": r["status"], "moisture_pct": f(seen[1]), "duplicate": True}
    if r["status"] not in ("CHECK", "DRYING", "READY"):
        raise HTTPException(status_code=409, detail="Moisture checks are taken before milling and while drying.")
    need = int((await setting(db, "limits"))["min_readings"])
    if len(body.readings) < need:
        raise HTTPException(status_code=422, detail=f"Take at least {need} moisture readings from different bags.")
    if any(x < 5 or x > 70 for x in body.readings):
        raise HTTPException(status_code=422, detail="A moisture reading is out of range (5–70 %).")
    first = r["status"] == "CHECK"
    if first and body.kg is None:
        raise HTTPException(status_code=422, detail="Weigh the coffee before milling.")
    if body.kg is not None and q(body.kg) > r["input_kg"] * Decimal("1.03"):
        raise HTTPException(status_code=422, detail=f"{float(body.kg):g} kg is more than the {float(r['input_kg']):g} kg issued.")
    m = avg(body.readings)
    target = r["target_moisture_pct"]
    ok = m <= target
    status = "READY" if ok else "DRYING"
    await db.execute(text("""
        INSERT INTO mill_checks (run_id, kind, kg, moisture_pct, readings, result, note, recorded_by, client_ref)
        VALUES (:r, :k, :kg, :m, CAST(:rd AS jsonb), :res, :n, :by, :ref)
    """), {"r": r["id"], "k": "PRE" if first else "DRYING", "kg": q(body.kg) if body.kg else None, "m": m,
           "rd": json.dumps(body.readings), "res": "MILL" if ok else "DRY", "n": body.note, "by": body.recorded_by,
           "ref": body.client_ref})
    await db.execute(text("""
        UPDATE mill_runs SET status = CAST(:s AS varchar), moisture_pct = CAST(:m AS numeric),
               start_moisture_pct = COALESCE(start_moisture_pct, CAST(:m AS numeric)),
               checked_kg = COALESCE(CAST(:kg AS numeric), checked_kg),
               ready_at = CASE WHEN :ok THEN COALESCE(ready_at, CURRENT_TIMESTAMP) ELSE NULL END
        WHERE id = :id
    """), {"s": status, "m": m, "ok": ok, "kg": q(body.kg) if body.kg else None, "id": r["id"]})
    await db.commit()
    return {"code": code, "status": status, "moisture_pct": float(m), "target": float(target),
            "decision": ("Ready to hull" if r["kind"] == "DRY" else "Dry enough for the store") if ok
            else f"Too wet ({float(m):g} %) — dry it to {float(target):g} % first"}


# ------------------------------------------------------------------ finish: outputs back to the store

class OutputIn(BaseModel):
    grade: Literal["SCREEN_17", "SCREEN_16", "SCREEN_15", "REJECT", "HUSK", "PARCHMENT", "DRY_CHERRY", "PULP"]
    kg: Decimal = Field(..., ge=0)


class Finish(BaseModel):
    client_ref: str = Field(..., min_length=8, max_length=80)
    outputs: List[OutputIn] = Field(..., min_length=1, max_length=10)
    out_moisture_pct: Optional[Decimal] = Field(default=None, ge=5, le=30)
    position_id: Optional[UUID] = None
    bag_count: Optional[int] = Field(default=None, ge=0, le=500)
    note: Optional[str] = Field(default=None, max_length=300)
    recorded_by: Optional[str] = Field(default=None, max_length=80)


@router.post("/runs/{code}/finish")
async def finish(code: str, body: Finish, db: AsyncSession = Depends(get_db_session)):
    r = await _run(db, code, lock=True)
    if r["status"] == "DONE" and (await db.execute(text("SELECT 1 FROM stock_movements WHERE client_ref LIKE :p LIMIT 1"),
                                                     {"p": f"mill-{body.client_ref}-%"})).first():
        return {"code": code, "status": "DONE", "duplicate": True}
    if r["status"] == "DONE":
        raise HTTPException(status_code=409, detail="This run is already finished.")
    if r["status"] != "READY":
        raise HTTPException(status_code=409, detail=f"Not ready: moisture must be {float(r['target_moisture_pct']):g} % or below before milling.")
    allowed = (*GREEN_GRADES, "HUSK") if r["kind"] == "DRY" else (("DRY_CHERRY", "PULP") if r["method"] == "NATURAL" else ("PARCHMENT", "PULP"))
    outs = {}
    for o in body.outputs:
        if o.grade not in allowed:
            raise HTTPException(status_code=422, detail=f"{GRADE_LABEL[o.grade]} is not an output of this run.")
        if o.grade in outs:
            raise HTTPException(status_code=422, detail=f"{GRADE_LABEL[o.grade]} is listed twice.")
        outs[o.grade] = q(o.kg)
    stocked = {g: kg for g, kg in outs.items() if g in OUTPUT_PRODUCT and kg > 0}
    if not stocked:
        raise HTTPException(status_code=422, detail="Weigh what came out of the mill.")
    total_out = sum(outs.values())
    base = r["checked_kg"] or r["input_kg"]
    if total_out > base * Decimal("1.02"):
        raise HTTPException(status_code=422, detail=f"Outputs ({float(total_out):g} kg) weigh more than went in ({float(base):g} kg).")
    if body.position_id:
        pos = (await db.execute(text("SELECT location_id FROM store_positions WHERE id = :p AND active"), {"p": body.position_id})).scalar()
        if pos != r["store_id"]:
            raise HTTPException(status_code=422, detail="Choose a position in the Central store.")

    # lineage: the farmer lots behind the coffee issued to this run, by kg
    lots = defaultdict(Decimal)
    for row in (await db.execute(text("""
        SELECT s.intake_lot_id, s.kg AS src_kg, i.kg AS issued,
               (SELECT SUM(s2.kg) FROM stock_batch_sources s2 WHERE s2.batch_id = s.batch_id) AS src_total
        FROM mill_run_inputs i JOIN stock_batch_sources s ON s.batch_id = i.batch_id
        WHERE i.run_id = :r
    """), {"r": r["id"]})).mappings().all():
        if row["src_total"]:
            lots[row["intake_lot_id"]] += row["issued"] * row["src_kg"] / row["src_total"]
    lot_total = sum(lots.values()) or Decimal("1")
    micro = (await db.execute(text("""
        SELECT bool_and(b.kind = 'MICRO') AND COUNT(*) = 1 FROM mill_run_inputs i JOIN stock_batches b ON b.id = i.batch_id WHERE i.run_id = :r
    """), {"r": r["id"]})).scalar()

    now = datetime.now(timezone.utc)
    made = []
    for grade, kg in outs.items():
        batch_id = None
        if grade in stocked:
            bcode = await next_code(db, "stock_batches", "BAT")
            batch_id = (await db.execute(text("""
                INSERT INTO stock_batches (code, kind, product, location_id, kg, moisture_pct, last_moisture_pct, last_checked_at,
                                           position_id, bag_count, grade, mill_run_id, process_method, created_at)
                VALUES (:code, :kind, :p, :loc, :kg, :m, :m, CASE WHEN CAST(:m AS numeric) IS NULL THEN NULL ELSE CAST(:at AS timestamptz) END,
                        :pos, :bags, :g, :run, :meth, :at)
                RETURNING id
            """), {"code": bcode, "kind": "MICRO" if micro else "MIXED", "p": OUTPUT_PRODUCT[grade], "loc": r["store_id"],
                   "kg": kg, "m": body.out_moisture_pct, "at": now,
                   "pos": body.position_id if len(stocked) == 1 else None,
                   "bags": body.bag_count if len(stocked) == 1 else None, "g": grade, "run": r["id"], "meth": r["method"]})).scalar()
            for lot, w in lots.items():
                share = q(kg * w / lot_total)
                if share > 0:
                    await db.execute(text("INSERT INTO stock_batch_sources (batch_id, intake_lot_id, kg) VALUES (:b, :l, :kg)"),
                                     {"b": batch_id, "l": lot, "kg": share})
            await db.execute(text("""
                INSERT INTO stock_movements (batch_id, kind, kg_change, kg_after, moisture_pct, to_position_id, note, recorded_by, at, client_ref)
                VALUES (:b, 'RECEIPT', :kg, :kg, :m, :pos, :note, :by, :at, :ref)
            """), {"b": batch_id, "kg": kg, "m": body.out_moisture_pct, "pos": body.position_id if len(stocked) == 1 else None,
                   "note": f"{GRADE_LABEL[grade]} from milling run {code}", "by": body.recorded_by, "at": now,
                   "ref": f"mill-{body.client_ref}-{grade}"})
            made.append({"code": bcode, "grade": grade, "label": GRADE_LABEL[grade], "product": OUTPUT_PRODUCT[grade], "kg": float(kg)})
        await db.execute(text("INSERT INTO mill_outputs (run_id, grade, kg, batch_id) VALUES (:r, :g, :kg, :b)"),
                         {"r": r["id"], "g": grade, "kg": kg, "b": batch_id})

    saleable = sum(kg for g, kg in outs.items() if g in OUTPUT_PRODUCT and g != "REJECT")
    rejects = outs.get("REJECT", Decimal("0"))
    by = outs.get("HUSK", Decimal("0")) + outs.get("PULP", Decimal("0"))
    yield_pct = (saleable / r["input_kg"] * 100).quantize(Decimal("0.1"), rounding=ROUND_HALF_UP)
    # unusual yield -> flagged for the admin (the run is still finished)
    usual = (await db.execute(text("""
        SELECT AVG(yield_pct) FROM mill_runs WHERE status = 'DONE' AND kind = :k AND product_in = :p
           AND COALESCE(method, '') = COALESCE(CAST(:m AS text), '') AND id <> :id
    """), {"k": r["kind"], "p": r["product_in"], "m": r["method"], "id": r["id"]})).scalar()
    if usual is None:
        split = (await setting(db, "yields")).get(f"{r['kind']}:{r['product_in'] if r['kind'] == 'DRY' else (r['method'] or 'WASHED')}", {})
        usual = Decimal(str(round(sum(v for g, v in split.items() if g in OUTPUT_PRODUCT and g != "REJECT") * 100, 1))) if split else None
    tol = (await setting(db, "approvals"))["yield_tolerance_pts"]
    if usual is not None and tol is not None and abs(yield_pct - Decimal(usual)) > Decimal(str(tol)):
        await request_approval(
            db, kind="MILL_YIELD", mode="REVIEW", ref_code=code,
            title=f"Yield {float(yield_pct):g} % on {code} (usual {float(usual):.1f} %)",
            detail=f"{float(r['input_kg']):g} kg {r['product_in'].replace('_', ' ').lower()} in, {float(saleable):g} kg out. "
                   f"More than {float(tol):g} points from the usual: check the weights.",
            payload={"yield": float(yield_pct), "usual": float(usual), "outputs": {g: float(k) for g, k in outs.items()}},
            requested_by=body.recorded_by)
    await db.execute(text("""
        UPDATE mill_runs SET status = 'DONE', output_kg = :o, reject_kg = :rj, byproduct_kg = :by, yield_pct = :y,
               out_moisture_pct = :m, finished_at = :at, note = COALESCE(:n, note)
        WHERE id = :id
    """), {"o": saleable, "rj": rejects, "by": by, "y": yield_pct, "m": body.out_moisture_pct, "at": now, "n": body.note,
           "id": r["id"]})
    await db.commit()
    unaccounted = base - total_out
    return {"code": code, "status": "DONE", "batches": made, "yield_pct": float(yield_pct),
            "output_kg": float(saleable), "unaccounted_kg": float(unaccounted)}


# ------------------------------------------------------------------ cancel

class Cancel(BaseModel):
    reason: str = Field(..., min_length=3, max_length=200)


@router.post("/runs/{code}/cancel")
async def cancel(code: str, body: Cancel, db: AsyncSession = Depends(get_db_session)):
    """Put the issued coffee back into its store batches (only before anything is milled)."""
    r = await _run(db, code, lock=True)
    if r["status"] in ("DONE", "CANCELLED"):
        raise HTTPException(status_code=409, detail="This run is finished or already cancelled.")
    ins = (await db.execute(text("""
        SELECT i.batch_id, i.kg, b.kg AS now_kg, b.code FROM mill_run_inputs i JOIN stock_batches b ON b.id = i.batch_id
        WHERE i.run_id = :r FOR UPDATE OF b
    """), {"r": r["id"]})).mappings().all()
    for i in ins:
        after = i["now_kg"] + i["kg"]
        await db.execute(text("UPDATE stock_batches SET kg = :a, status = 'IN_STOCK' WHERE id = :b"), {"a": after, "b": i["batch_id"]})
        await db.execute(text("""
            INSERT INTO stock_movements (batch_id, kind, kg_change, kg_after, note, client_ref)
            VALUES (:b, 'RETURN', :kg, :a, :note, :ref)
        """), {"b": i["batch_id"], "kg": i["kg"], "a": after, "note": f"Returned from cancelled run {code}: {body.reason}",
               "ref": f"return-{r['id']}-{i['batch_id']}"})
    await db.execute(text("UPDATE mill_runs SET status = 'CANCELLED', cancelled_reason = :w, finished_at = CURRENT_TIMESTAMP WHERE id = :id"),
                     {"w": body.reason, "id": r["id"]})
    await db.commit()
    return {"code": code, "status": "CANCELLED", "returned": [{"code": i["code"], "kg": float(i["kg"])} for i in ins]}


# ------------------------------------------------------------------ detail

@router.get("/runs/{code}")
async def run_detail(code: str, db: AsyncSession = Depends(get_db_session)):
    r = await _run(db, code)
    inputs = (await db.execute(text("""
        SELECT b.code, b.product, b.kind, i.kg FROM mill_run_inputs i JOIN stock_batches b ON b.id = i.batch_id
        WHERE i.run_id = :r ORDER BY b.code
    """), {"r": r["id"]})).mappings().all()
    checks = (await db.execute(text("""
        SELECT kind, kg, moisture_pct, readings, result, note, recorded_by, at FROM mill_checks WHERE run_id = :r ORDER BY at
    """), {"r": r["id"]})).mappings().all()
    outputs = (await db.execute(text("""
        SELECT o.grade, o.kg, b.code AS batch_code, p.code AS position FROM mill_outputs o
        LEFT JOIN stock_batches b ON b.id = o.batch_id LEFT JOIN store_positions p ON p.id = b.position_id
        WHERE o.run_id = :r
    """), {"r": r["id"]})).mappings().all()
    farmers = (await db.execute(text("""
        SELECT s.full_name, s.supplier_code, s.district, SUM(src.kg * i.kg / NULLIF(t.total, 0)) AS kg
        FROM mill_run_inputs i
        JOIN stock_batch_sources src ON src.batch_id = i.batch_id
        JOIN (SELECT batch_id, SUM(kg) AS total FROM stock_batch_sources GROUP BY batch_id) t ON t.batch_id = i.batch_id
        JOIN intake_lots il ON il.id = src.intake_lot_id
        JOIN suppliers s ON s.id = il.supplier_id
        WHERE i.run_id = :r
        GROUP BY s.full_name, s.supplier_code, s.district ORDER BY kg DESC
    """), {"r": r["id"]})).mappings().all()
    order = {g: k for k, g in enumerate(GRADE_LABEL)}
    return run_json(r, {
        "inputs": [{"code": i["code"], "product": i["product"], "kind": i["kind"], "kg": float(i["kg"])} for i in inputs],
        "checks": [{"kind": c["kind"], "kg": f(c["kg"]), "moisture_pct": float(c["moisture_pct"]), "readings": c["readings"],
                    "result": c["result"], "note": c["note"], "recorded_by": c["recorded_by"], "at": c["at"].isoformat()} for c in checks],
        "outputs": sorted([{"grade": o["grade"], "label": GRADE_LABEL[o["grade"]], "kg": float(o["kg"]), "batch_code": o["batch_code"],
                            "position": o["position"]} for o in outputs], key=lambda o: order[o["grade"]]),
        "farmers": [{"name": x["full_name"], "code": x["supplier_code"], "district": x["district"], "kg": round(float(x["kg"] or 0), 1)}
                    for x in farmers],
    })
