"""Central store: positions, put-away, moisture checks, weight adjustments, stock counts.

Every change to a stock batch writes a stock_movements line (see migration 009), so a batch's
weight can always be explained from its history.
"""
import json
from datetime import datetime, timezone
from decimal import Decimal
from typing import List, Literal, Optional
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.src.core.database import get_db_session

router = APIRouter(prefix="/store", tags=["Central store"])

KG = Decimal("0.001")
# Safe storage moisture (%). "watch" = above Grade A limit, "re-dry" = above Grade B limit.
# Same limits as DRY_RULES in procurement/service.py.
MOISTURE_LIMITS = {
    "DRY_CHERRY": (12.5, 14.0),
    "PARCHMENT": (12.5, 13.5),
    "GREEN_BEANS": (12.5, 13.0),
}
CHECK_EVERY_DAYS = 14  # how often stored coffee gets a moisture check; the store team sets it (weekly, monthly, 3-monthly…)
SCHEDULES = {7: "every week", 14: "every 2 weeks", 30: "every month", 90: "every 3 months"}


async def load_schedule(db: AsyncSession) -> int:
    global CHECK_EVERY_DAYS
    v = (await db.execute(text("SELECT value FROM app_settings WHERE key = 'store_schedule'"))).scalar()
    try:
        d = int((v if isinstance(v, dict) else json.loads(v or "{}")).get("moisture_check_days", 14))
        CHECK_EVERY_DAYS = d if d in SCHEDULES else 14
    except (ValueError, TypeError, AttributeError):
        CHECK_EVERY_DAYS = 14
    return CHECK_EVERY_DAYS
RACK_KG = Decimal("240")
BOX_KG = Decimal("240")  # each of the 12 boxes of a Ximalaya rack holds 240 kg
ADJUST_REASONS = ("DRYING_LOSS", "SPILLAGE", "DAMAGE", "PEST", "CORRECTION", "OTHER")
DESTINATIONS = {
    "WET_MILL": "Wet mill", "DRY_MILL": "Dry mill", "ROASTERY": "Roastery",
    "EXPORT": "Export", "SALE": "Local sale", "REDRY": "Re-drying", "HOLD": "Hold in store",
}
# Usual next step when nothing is planned yet (shown as a suggestion, never stored automatically)
SUGGESTED_NEXT = {"RED_CHERRY": "WET_MILL", "DRY_CHERRY": "DRY_MILL", "PARCHMENT": "DRY_MILL", "GREEN_BEANS": "ROASTERY", "ROASTED_BEANS": "SALE"}


def moisture_flag(product: str, m) -> Optional[str]:
    lim = MOISTURE_LIMITS.get(product)
    if not lim or m is None:
        return None
    m = float(m)
    return "REDRY" if m > lim[1] else "WATCH" if m > lim[0] else "OK"


async def default_store(db: AsyncSession, location_id: Optional[UUID]):
    if location_id:
        return location_id
    lid = (await db.execute(text(
        "SELECT id FROM stock_locations WHERE kind = 'STORE' AND active ORDER BY name LIMIT 1"))).scalar()
    if not lid:
        raise HTTPException(status_code=404, detail="No store location. Add one under Transfers → Places.")
    return lid


async def lock_batch(db: AsyncSession, code: str):
    b = (await db.execute(text("""
        SELECT id, code, product, kg, status, position_id, bag_count, location_id FROM stock_batches
        WHERE code = :c FOR UPDATE
    """), {"c": code})).mappings().first()
    if not b:
        raise HTTPException(status_code=404, detail="Batch not found.")
    return b


async def already(db: AsyncSession, client_ref: Optional[str]) -> bool:
    if not client_ref:
        return False
    return bool((await db.execute(text("SELECT 1 FROM stock_movements WHERE client_ref = :c"), {"c": client_ref})).scalar())


async def log(db: AsyncSession, **f):
    await db.execute(text("""
        INSERT INTO stock_movements (batch_id, kind, kg_change, kg_after, reason, from_position_id, to_position_id,
                                     bag_count, moisture_pct, moisture_readings, note, recorded_by, client_ref)
        VALUES (:batch_id, :kind, :kg_change, :kg_after, :reason, :from_pos, :to_pos, :bags, :m, CAST(:mr AS jsonb),
                :note, :by, :cref)
    """), {"batch_id": f["batch_id"], "kind": f["kind"], "kg_change": f.get("kg_change", 0), "kg_after": f["kg_after"],
           "reason": f.get("reason"), "from_pos": f.get("from_pos"), "to_pos": f.get("to_pos"), "bags": f.get("bags"),
           "m": f.get("m"), "mr": json.dumps(f["mr"]) if f.get("mr") else None, "note": f.get("note"),
           "by": f.get("by"), "cref": f.get("cref")})


def avg(readings: List[Decimal]) -> Decimal:
    if any(r < 5 or r > 75 for r in readings):
        raise HTTPException(status_code=422, detail="Moisture readings must be between 5% and 75%.")
    return (sum(readings) / len(readings)).quantize(Decimal("0.1"))


# ------------------------------------------------------------------ read

BATCH_SQL = """
    SELECT b.id, b.code, b.kind, b.product, b.kg, b.status, b.created_at, b.bag_count, b.bag_type,
           b.moisture_pct AS arrival_moisture_pct, b.last_moisture_pct, b.last_checked_at,
           p.id AS position_id, p.code AS position, l.name AS location, c.code AS consignment_code,
           b.next_destination, b.planned_for, nl.name AS next_location, b.shelf_level, b.shelf_bay,
           b.grade, b.process_method, mr.code AS mill_run,
           (SELECT COUNT(*) FROM stock_batch_sources s WHERE s.batch_id = b.id) AS deliveries,
           (SELECT COUNT(DISTINCT il.supplier_id) FROM stock_batch_sources s JOIN intake_lots il ON il.id = s.intake_lot_id
             WHERE s.batch_id = b.id) AS farmers
    FROM stock_batches b
    JOIN stock_locations l ON l.id = b.location_id
    LEFT JOIN store_positions p ON p.id = b.position_id
    LEFT JOIN consignments c ON c.id = b.consignment_id
    LEFT JOIN stock_locations nl ON nl.id = b.next_location_id
    LEFT JOIN mill_runs mr ON mr.id = b.mill_run_id
"""


def batch_json(r) -> dict:
    now = datetime.now(timezone.utc)
    last = r["last_checked_at"]
    due = r["product"] in MOISTURE_LIMITS and (last is None or (now - last).days >= CHECK_EVERY_DAYS)
    return {
        "id": str(r["id"]), "code": r["code"], "kind": r["kind"], "product": r["product"], "kg": float(r["kg"]),
        "status": r["status"], "created_at": r["created_at"].isoformat(), "age_days": (now - r["created_at"]).days,
        "bag_count": r["bag_count"], "bag_type": r["bag_type"],
        "arrival_moisture_pct": float(r["arrival_moisture_pct"]) if r["arrival_moisture_pct"] is not None else None,
        "last_moisture_pct": float(r["last_moisture_pct"]) if r["last_moisture_pct"] is not None else None,
        "last_checked_at": last.isoformat() if last else None,
        "moisture_flag": moisture_flag(r["product"], r["last_moisture_pct"]),
        "check_due": bool(due),
        "position_id": str(r["position_id"]) if r["position_id"] else None, "position": r["position"],
        "location": r["location"], "consignment_code": r["consignment_code"],
        "deliveries": r["deliveries"], "farmers": r["farmers"],
        "next_destination": r["next_destination"],
        "next_location": r["next_location"],
        "planned_for": r["planned_for"].isoformat() if r["planned_for"] else None,
        "suggested_next": SUGGESTED_NEXT.get(r["product"]),
        "shelf_level": r["shelf_level"], "shelf_bay": r["shelf_bay"],
        "grade": r["grade"], "process_method": r["process_method"], "mill_run": r["mill_run"],
    }


def _mix(bs):
    out = {}
    for b in bs:
        x = out.setdefault(b["product"], {"product": b["product"], "kg": 0.0, "bags": 0})
        x["kg"] = round(x["kg"] + b["kg"], 3)
        x["bags"] += b["bag_count"] or 0
    return sorted(out.values(), key=lambda x: -x["kg"])


def _worst(bs):
    flags = {b["moisture_flag"] for b in bs}
    return "REDRY" if "REDRY" in flags else "WATCH" if "WATCH" in flags else ("DUE" if any(b["check_due"] for b in bs) else None)


@router.get("/overview")
async def overview(location_id: Optional[UUID] = None, db: AsyncSession = Depends(get_db_session)):
    loc = await default_store(db, location_id)
    await load_schedule(db)
    rows = (await db.execute(text(BATCH_SQL + " WHERE b.location_id = :l AND b.status = 'IN_STOCK'"), {"l": loc})).mappings().all()
    batches = [batch_json(r) for r in rows]
    by_product = {}
    for b in batches:
        p = by_product.setdefault(b["product"], {"product": b["product"], "kg": 0.0, "batches": 0, "bags": 0})
        p["kg"] = round(p["kg"] + b["kg"], 3)
        p["batches"] += 1
        p["bags"] += b["bag_count"] or 0
    positions = (await db.execute(text("""
        SELECT p.id, p.code, p.label, p.capacity_kg, p.active, p.grid_row, p.grid_col, p.zone,
               p.pos_type, p.levels, p.bays, p.rack_unit, p.rack_face, p.rack_level,
               COALESCE(SUM(b.kg) FILTER (WHERE b.status = 'IN_STOCK'), 0) AS kg,
               COUNT(b.id) FILTER (WHERE b.status = 'IN_STOCK') AS batches
        FROM store_positions p LEFT JOIN stock_batches b ON b.position_id = p.id
        WHERE p.location_id = :l GROUP BY p.id ORDER BY p.code
    """), {"l": loc})).mappings().all()
    locs = (await db.execute(text("SELECT id, name FROM stock_locations WHERE kind = 'STORE' AND active ORDER BY name"))).mappings().all()
    return {
        "location_id": str(loc),
        "stores": [{"id": str(x["id"]), "name": x["name"]} for x in locs],
        "total_kg": round(sum(b["kg"] for b in batches), 3),
        "by_product": sorted(by_product.values(), key=lambda x: x["product"]),
        "alerts": {
            "redry": [b["code"] for b in batches if b["moisture_flag"] == "REDRY"],
            "watch": [b["code"] for b in batches if b["moisture_flag"] == "WATCH"],
            "check_due": [b["code"] for b in batches if b["check_due"]],
            "unplaced": [b["code"] for b in batches if not b["position_id"]],
        },
        "positions": [{"id": str(p["id"]), "code": p["code"], "label": p["label"], "active": p["active"],
                       "capacity_kg": float(p["capacity_kg"]) if p["capacity_kg"] is not None else None,
                       "kg": float(p["kg"]), "batches": p["batches"],
                       "grid_row": p["grid_row"], "grid_col": p["grid_col"], "zone": p["zone"],
                       "pos_type": p["pos_type"], "levels": p["levels"], "bays": p["bays"],
                       "rack_unit": p["rack_unit"], "rack_face": p["rack_face"], "rack_level": p["rack_level"],
                       # batches on this position, for drawing racks shelf by shelf
                       "items": [{"code": b["code"], "product": b["product"], "kg": b["kg"], "bags": b["bag_count"],
                                  "level": b["shelf_level"], "bay": b["shelf_bay"], "flag": b["moisture_flag"]}
                                 for b in batches if b["position_id"] == str(p["id"])],
                       # what is in it, for the floor map
                       "products": _mix([b for b in batches if b["position_id"] == str(p["id"])]),
                       "flag": _worst([b for b in batches if b["position_id"] == str(p["id"])])}
                      for p in positions],
        "batches": batches,
        "limits": MOISTURE_LIMITS,
    }


COUNT_EVERY_DAYS = 30


@router.get("/today")
async def store_today(location_id: Optional[UUID] = None, db: AsyncSession = Depends(get_db_session)):
    """What the store team did today (Nepal time), and the places whose stock has not been counted for a while."""
    loc = await default_store(db, location_id)
    done = (await db.execute(text("""
        SELECT m.kind, m.kg_change, m.kg_after, m.moisture_pct, m.note, m.recorded_by, m.at,
               b.code, b.product, fp.code AS from_pos, tp.code AS to_pos
        FROM stock_movements m JOIN stock_batches b ON b.id = m.batch_id
        LEFT JOIN store_positions fp ON fp.id = m.from_position_id
        LEFT JOIN store_positions tp ON tp.id = m.to_position_id
        WHERE b.location_id = :l
          AND (m.at AT TIME ZONE 'Asia/Kathmandu')::date = (now() AT TIME ZONE 'Asia/Kathmandu')::date
        ORDER BY m.at DESC LIMIT 80
    """), {"l": loc})).mappings().all()
    due = (await db.execute(text("""
        SELECT p.id, p.code, p.label, SUM(b.kg) AS kg, COUNT(b.id) AS batches,
               MAX(c.last_count) AS last_count, MIN(b.created_at) AS since
        FROM store_positions p
        JOIN stock_batches b ON b.position_id = p.id AND b.status = 'IN_STOCK' AND b.kg > 0
        LEFT JOIN LATERAL (SELECT MAX(m.at) AS last_count FROM stock_movements m
                           WHERE m.batch_id = b.id AND m.kind = 'STOCK_COUNT') c ON TRUE
        WHERE p.location_id = :l
        GROUP BY p.id, p.code, p.label
        HAVING COALESCE(MAX(c.last_count), MIN(b.created_at)) < now() - make_interval(days => :d)
        ORDER BY COALESCE(MAX(c.last_count), MIN(b.created_at))
    """), {"l": loc, "d": COUNT_EVERY_DAYS})).mappings().all()
    f = lambda v: float(v) if v is not None else None
    return {
        "location_id": str(loc),
        "count_every_days": COUNT_EVERY_DAYS,
        "done": [{"kind": r["kind"], "kg_change": f(r["kg_change"]), "kg_after": f(r["kg_after"]), "moisture_pct": f(r["moisture_pct"]),
                  "note": r["note"], "by": r["recorded_by"], "at": r["at"].isoformat(), "code": r["code"], "product": r["product"],
                  "from_pos": r["from_pos"], "to_pos": r["to_pos"]} for r in done],
        "count_due": [{"position_id": str(r["id"]), "code": r["code"], "label": r["label"], "kg": f(r["kg"]), "batches": r["batches"],
                       "last_count": r["last_count"].isoformat() if r["last_count"] else None,
                       "since": r["since"].isoformat() if r["since"] else None} for r in due],
    }


@router.get("/moisture-schedule")
async def get_schedule(db: AsyncSession = Depends(get_db_session)):
    d = await load_schedule(db)
    return {"days": d, "label": SCHEDULES[d], "choices": [{"days": k, "label": v} for k, v in SCHEDULES.items()]}


class ScheduleIn(BaseModel):
    days: int
    set_by: Optional[str] = Field(default=None, max_length=80)


@router.put("/moisture-schedule")
async def set_schedule(body: ScheduleIn, db: AsyncSession = Depends(get_db_session)):
    """How often every stored batch gets a moisture check (weekly, every 2 weeks, monthly, every 3 months)."""
    if body.days not in SCHEDULES:
        raise HTTPException(status_code=422, detail="Choose every week, every 2 weeks, every month or every 3 months.")
    await db.execute(text("""
        INSERT INTO app_settings (key, value, updated_at) VALUES ('store_schedule', CAST(:v AS jsonb), now())
        ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()
    """), {"v": json.dumps({"moisture_check_days": body.days, "set_by": body.set_by})})
    await db.commit()
    return await get_schedule(db)


@router.get("/batches/{code}")
async def batch_detail(code: str, db: AsyncSession = Depends(get_db_session)):
    await load_schedule(db)
    r = (await db.execute(text(BATCH_SQL + " WHERE b.code = :c"), {"c": code})).mappings().first()
    if not r:
        raise HTTPException(status_code=404, detail="Batch not found.")
    moves = (await db.execute(text("""
        SELECT m.kind, m.kg_change, m.kg_after, m.reason, m.bag_count, m.moisture_pct, m.moisture_readings, m.note,
               m.recorded_by, m.at, fp.code AS from_position, tp.code AS to_position
        FROM stock_movements m
        LEFT JOIN store_positions fp ON fp.id = m.from_position_id
        LEFT JOIN store_positions tp ON tp.id = m.to_position_id
        WHERE m.batch_id = :b ORDER BY m.at DESC
    """), {"b": r["id"]})).mappings().all()
    sources = (await db.execute(text("""
        SELECT l.master_lot_code, l.intake_timestamp, l.assigned_grade, src.kg, s.full_name, s.supplier_code, s.district
        FROM stock_batch_sources src JOIN intake_lots l ON l.id = src.intake_lot_id JOIN suppliers s ON s.id = l.supplier_id
        WHERE src.batch_id = :b ORDER BY src.kg DESC
    """), {"b": r["id"]})).mappings().all()
    journey = (await db.execute(text("""
        SELECT c.code, c.dispatched_at, c.received_at, c.vehicle_no, c.driver_name, f.name AS from_name,
               (SELECT MIN(il.intake_timestamp) FROM stock_batch_sources s JOIN intake_lots il ON il.id = s.intake_lot_id WHERE s.batch_id = b.id) AS first_intake,
               (SELECT MAX(il.intake_timestamp) FROM stock_batch_sources s JOIN intake_lots il ON il.id = s.intake_lot_id WHERE s.batch_id = b.id) AS last_intake,
               (SELECT array_agg(DISTINCT sp.district) FROM stock_batch_sources s JOIN intake_lots il ON il.id = s.intake_lot_id
                  JOIN suppliers sp ON sp.id = il.supplier_id WHERE s.batch_id = b.id) AS districts,
               (SELECT MAX(m.at) FROM stock_movements m WHERE m.batch_id = b.id AND m.kind = 'PUT_AWAY') AS placed_at
        FROM stock_batches b
        LEFT JOIN consignments c ON c.id = b.consignment_id
        LEFT JOIN stock_locations f ON f.id = c.from_location_id
        WHERE b.id = :b
    """), {"b": r["id"]})).mappings().first()
    iso = lambda v: v.isoformat() if v else None
    return {
        "journey": {
            "first_intake": iso(journey["first_intake"]), "last_intake": iso(journey["last_intake"]),
            "districts": [d for d in (journey["districts"] or []) if d],
            "collection_point": journey["from_name"], "consignment": journey["code"],
            "dispatched_at": iso(journey["dispatched_at"]), "received_at": iso(journey["received_at"]),
            "vehicle_no": journey["vehicle_no"], "driver_name": journey["driver_name"],
            "placed_at": iso(journey["placed_at"]),
        },
        "batch": batch_json(r),
        "movements": [{**dict(m), "kg_change": float(m["kg_change"]), "kg_after": float(m["kg_after"]),
                       "moisture_pct": float(m["moisture_pct"]) if m["moisture_pct"] is not None else None,
                       "at": m["at"].isoformat()} for m in moves],
        "sources": [{**dict(s), "kg": float(s["kg"]), "intake_timestamp": s["intake_timestamp"].isoformat()} for s in sources],
    }


# ------------------------------------------------------------- positions

class PositionIn(BaseModel):
    location_id: Optional[UUID] = None
    code: str = Field(..., min_length=1, max_length=24)
    label: Optional[str] = Field(default=None, max_length=80)
    capacity_kg: Optional[Decimal] = Field(default=None, ge=0, max_digits=12, decimal_places=1)
    active: bool = True
    zone: Optional[str] = Field(default=None, max_length=40)
    pos_type: Literal["RACK", "BAY", "FLOOR", "BOX"] = "BAY"
    # a BOX is one box of a rack structure: which rack, which face, which shelf (1 = bottom)
    rack_unit: Optional[str] = Field(default=None, max_length=20)
    rack_face: Optional[Literal["LEFT", "FRONT_A", "FRONT_B", "RIGHT"]] = None
    rack_level: Optional[int] = Field(default=None, ge=1, le=8)
    levels: int = Field(default=3, ge=1, le=8)
    bays: int = Field(default=2, ge=1, le=6)


@router.post("/positions", status_code=201)
async def add_position(body: PositionIn, db: AsyncSession = Depends(get_db_session)):
    loc = await default_store(db, body.location_id)
    try:
        pid = (await db.execute(text("""
            INSERT INTO store_positions (location_id, code, label, capacity_kg, active, zone, pos_type, levels, bays,
                                         rack_unit, rack_face, rack_level)
            VALUES (:l, :c, :lb, :cap, :a, :z, :t, :lv, :bs, :ru, :rf, :rl) RETURNING id
        """), {"l": loc, "c": body.code.strip().upper(), "lb": body.label,
               "cap": body.capacity_kg if body.capacity_kg is not None else (BOX_KG if body.pos_type == "BOX" else RACK_KG if body.pos_type == "RACK" else None),
               "a": body.active, "z": body.zone, "t": body.pos_type, "lv": body.levels, "bs": body.bays,
               "ru": body.rack_unit, "rf": body.rack_face, "rl": body.rack_level})).scalar()
    except Exception:
        await db.rollback()
        raise HTTPException(status_code=409, detail="That position code already exists in this store.")
    await db.commit()
    return {"id": str(pid)}


@router.put("/positions/{position_id}")
async def update_position(position_id: UUID, body: PositionIn, db: AsyncSession = Depends(get_db_session)):
    try:
        res = await db.execute(text("""
            UPDATE store_positions SET code = :c, label = :lb, capacity_kg = :cap, active = :a, zone = :z,
                   pos_type = :t, levels = :lv, bays = :bs, rack_unit = :ru, rack_face = :rf, rack_level = :rl
            WHERE id = :id RETURNING id
        """), {"id": position_id, "c": body.code.strip().upper(), "lb": body.label, "cap": body.capacity_kg, "a": body.active,
               "z": body.zone, "t": body.pos_type, "lv": body.levels, "bs": body.bays,
               "ru": body.rack_unit, "rf": body.rack_face, "rl": body.rack_level})
    except Exception:
        await db.rollback()
        raise HTTPException(status_code=409, detail="That position code already exists in this store.")
    if not res.scalar():
        raise HTTPException(status_code=404, detail="Position not found.")
    await db.commit()
    return {"status": "updated"}


class Cell(BaseModel):
    id: UUID
    row: Optional[int] = Field(default=None, ge=0, lt=50)
    col: Optional[int] = Field(default=None, ge=0, lt=50)


class LayoutIn(BaseModel):
    positions: List[Cell] = Field(..., max_length=500)


@router.put("/layout")
async def save_layout(body: LayoutIn, db: AsyncSession = Depends(get_db_session)):
    """Save where every position sits on the floor map (all at once, so swaps are allowed)."""
    cells = [(c.row, c.col) for c in body.positions if c.row is not None and c.col is not None]
    if len(cells) != len(set(cells)):
        raise HTTPException(status_code=422, detail="Two positions are in the same square.")
    ids = [str(c.id) for c in body.positions]
    # clear first, then set, so positions can swap squares without hitting the unique index
    await db.execute(text("UPDATE store_positions SET grid_row = NULL, grid_col = NULL WHERE id = ANY(CAST(:ids AS uuid[]))"), {"ids": ids})
    for c in body.positions:
        await db.execute(text("UPDATE store_positions SET grid_row = :r, grid_col = :c WHERE id = :id"),
                         {"r": c.row, "c": c.col, "id": c.id})
    await db.commit()
    return {"status": "saved"}


# ------------------------------------------------------------------ flow

@router.get("/flow")
async def flow(location_id: Optional[UUID] = None,
               origin: Literal["district", "collection", "farmer"] = "district",
               db: AsyncSession = Depends(get_db_session)):
    """Where the coffee in this store came from, where it sits and where it is going next.

    Source kg are scaled to each batch's current weight, so the two halves of the flow balance.
    """
    loc = await default_store(db, location_id)
    rows = (await db.execute(text("""
        SELECT b.code, b.product, b.kg AS batch_kg, b.next_destination, nl.name AS next_location,
               COALESCE(p.code, '') AS position, src.kg AS src_kg,
               SUM(src.kg) OVER (PARTITION BY b.id) AS src_total,
               sp.district, sp.full_name, COALESCE(f.name, 'Unknown') AS collection_point
        FROM stock_batches b
        JOIN stock_batch_sources src ON src.batch_id = b.id
        JOIN intake_lots il ON il.id = src.intake_lot_id
        JOIN suppliers sp ON sp.id = il.supplier_id
        LEFT JOIN store_positions p ON p.id = b.position_id
        LEFT JOIN consignments c ON c.id = b.consignment_id
        LEFT JOIN stock_locations f ON f.id = c.from_location_id
        LEFT JOIN stock_locations nl ON nl.id = b.next_location_id
        WHERE b.location_id = :l AND b.status = 'IN_STOCK' AND b.kg > 0
    """), {"l": loc})).mappings().all()

    def origin_of(r):
        return r["district"] if origin == "district" else r["collection_point"] if origin == "collection" else r["full_name"]

    # farmer view: keep the 8 biggest, fold the rest into "Other farmers"
    keep = None
    if origin == "farmer":
        tot = {}
        for r in rows:
            tot[r["full_name"]] = tot.get(r["full_name"], 0) + float(r["src_kg"] / r["src_total"] * r["batch_kg"])
        keep = set(sorted(tot, key=tot.get, reverse=True)[:8])

    left, right = {}, {}
    batches = {}
    for r in rows:
        share = float(r["src_kg"] / r["src_total"] * r["batch_kg"]) if r["src_total"] else 0.0
        o = origin_of(r)
        if keep is not None and o not in keep:
            o = "Other farmers"
        mid = r["position"] or "Not placed"
        k = (o, mid, r["product"])
        x = left.setdefault(k, {"kg": 0.0, "batches": set()})
        x["kg"] += share
        x["batches"].add(r["code"])
        if r["code"] not in batches:
            dest = DESTINATIONS.get(r["next_destination"], "Not planned") if r["next_destination"] else "Not planned"
            if r["next_destination"] and r["next_location"] and r["next_location"].lower() != dest.lower():
                dest = f"{dest} · {r['next_location']}"
            batches[r["code"]] = (mid, dest, r["product"], float(r["batch_kg"]))
    for code, (mid, dest, product, kg) in batches.items():
        x = right.setdefault((mid, dest, product), {"kg": 0.0, "batches": set()})
        x["kg"] += kg
        x["batches"].add(code)

    def links(d):
        return [{"source": a, "target": b, "product": p, "kg": round(v["kg"], 3), "batches": sorted(v["batches"])}
                for (a, b, p), v in d.items() if v["kg"] > 0]

    return {"origin": origin, "location_id": str(loc), "in_links": links(left), "out_links": links(right),
            "total_kg": round(sum(b[3] for b in batches.values()), 3)}


class PlanIn(BaseModel):
    client_ref: str = Field(..., min_length=8, max_length=80)
    destination: Optional[Literal["WET_MILL", "DRY_MILL", "ROASTERY", "EXPORT", "SALE", "REDRY", "HOLD"]] = None
    location_id: Optional[UUID] = None
    planned_for: Optional[datetime] = None
    note: Optional[str] = Field(default=None, max_length=300)
    recorded_by: Optional[str] = Field(default=None, max_length=80)


@router.post("/batches/{code}/plan")
async def plan_next(code: str, body: PlanIn, db: AsyncSession = Depends(get_db_session)):
    """Set (or clear, with destination null) where this batch goes next."""
    if await already(db, body.client_ref):
        return {"status": "already recorded"}
    b = await lock_batch(db, code)
    if b["status"] != "IN_STOCK":
        raise HTTPException(status_code=409, detail="This batch is no longer in stock.")
    if body.location_id is not None:
        ok = (await db.execute(text("SELECT 1 FROM stock_locations WHERE id = :l AND active"), {"l": body.location_id})).scalar()
        if not ok:
            raise HTTPException(status_code=422, detail="Choose an active place.")
    day = body.planned_for.date() if body.planned_for else None
    await db.execute(text("""
        UPDATE stock_batches SET next_destination = :d, next_location_id = :l, planned_for = :p WHERE id = :id
    """), {"d": body.destination, "l": body.location_id if body.destination else None, "p": day if body.destination else None, "id": b["id"]})
    what = DESTINATIONS.get(body.destination, "nothing planned") if body.destination else "plan cleared"
    await log(db, batch_id=b["id"], kind="PLAN", kg_after=b["kg"],
              note=f"Next: {what}{f' on {day.isoformat()}' if day else ''}{f' · {body.note}' if body.note else ''}",
              by=body.recorded_by, cref=body.client_ref)
    await db.commit()
    return {"status": "planned", "next_destination": body.destination}


# --------------------------------------------------------------- actions

class PutAway(BaseModel):
    client_ref: str = Field(..., min_length=8, max_length=80)
    position_id: UUID
    shelf_level: Optional[int] = Field(default=None, ge=1, le=8)  # 1 = bottom shelf
    shelf_bay: Optional[int] = Field(default=None, ge=1, le=6)    # 1 = left bay
    bag_count: Optional[int] = Field(default=None, ge=0, le=100000)
    bag_type: Optional[str] = Field(default=None, max_length=24)
    note: Optional[str] = Field(default=None, max_length=300)
    recorded_by: Optional[str] = Field(default=None, max_length=80)


@router.post("/batches/{code}/put-away")
async def put_away(code: str, body: PutAway, db: AsyncSession = Depends(get_db_session)):
    if await already(db, body.client_ref):
        return {"status": "already recorded"}
    b = await lock_batch(db, code)
    if b["status"] != "IN_STOCK":
        raise HTTPException(status_code=409, detail="This batch is no longer in stock.")
    pos = (await db.execute(text("SELECT id, location_id, pos_type, levels, bays, code FROM store_positions WHERE id = :p AND active"),
                            {"p": body.position_id})).mappings().first()
    if not pos or pos["location_id"] != b["location_id"]:
        raise HTTPException(status_code=422, detail="Choose a position in the store where this batch is.")
    level, bay = body.shelf_level, body.shelf_bay
    if pos["pos_type"] != "RACK":
        level = bay = None
    elif (level and level > pos["levels"]) or (bay and bay > pos["bays"]):
        raise HTTPException(status_code=422, detail=f"{pos['code']} has {pos['levels']} shelves and {pos['bays']} bays.")
    await db.execute(text("""
        UPDATE stock_batches SET position_id = :p, bag_count = COALESCE(CAST(:bags AS int), bag_count),
               bag_type = COALESCE(CAST(:bt AS text), bag_type), shelf_level = :lv, shelf_bay = :bay
        WHERE id = :id
    """), {"p": body.position_id, "bags": body.bag_count, "bt": body.bag_type, "lv": level, "bay": bay, "id": b["id"]})
    if level:
        body.note = f"Shelf {level}{'' if not bay else ' · bay ' + 'ABCDEF'[bay - 1]}" + (f" · {body.note}" if body.note else "")
    await log(db, batch_id=b["id"], kind="PUT_AWAY", kg_after=b["kg"], from_pos=b["position_id"], to_pos=body.position_id,
              bags=body.bag_count, note=body.note, by=body.recorded_by, cref=body.client_ref)
    await db.commit()
    return {"status": "placed"}


class MoistureCheck(BaseModel):
    client_ref: str = Field(..., min_length=8, max_length=80)
    readings: List[Decimal] = Field(..., min_length=1, max_length=20)
    note: Optional[str] = Field(default=None, max_length=300)
    recorded_by: Optional[str] = Field(default=None, max_length=80)


@router.post("/batches/{code}/moisture")
async def moisture_check(code: str, body: MoistureCheck, db: AsyncSession = Depends(get_db_session)):
    if await already(db, body.client_ref):
        return {"status": "already recorded"}
    b = await lock_batch(db, code)
    m = avg(body.readings)
    now = datetime.now(timezone.utc)
    await db.execute(text("UPDATE stock_batches SET last_moisture_pct = :m, last_checked_at = :at WHERE id = :id"),
                     {"m": m, "at": now, "id": b["id"]})
    await log(db, batch_id=b["id"], kind="MOISTURE_CHECK", kg_after=b["kg"], m=m, mr=[float(x) for x in body.readings],
              note=body.note, by=body.recorded_by, cref=body.client_ref)
    await db.commit()
    return {"status": "recorded", "moisture_pct": float(m), "flag": moisture_flag(b["product"], m)}


class Adjust(BaseModel):
    client_ref: str = Field(..., min_length=8, max_length=80)
    kg_change: Decimal = Field(..., max_digits=12, decimal_places=3)  # negative = loss
    reason: Literal["DRYING_LOSS", "SPILLAGE", "DAMAGE", "PEST", "CORRECTION", "OTHER"]
    note: Optional[str] = Field(default=None, max_length=300)
    recorded_by: Optional[str] = Field(default=None, max_length=80)


@router.post("/batches/{code}/adjust")
async def adjust(code: str, body: Adjust, db: AsyncSession = Depends(get_db_session)):
    """A correction above the admin's limit is saved as a request and done when approved."""
    from apps.api.src.modules.procurement.governance import setting, request_approval
    limit = (await setting(db, "approvals"))["stock_adjust_kg"]
    if limit is not None and abs(float(body.kg_change)) > float(limit):
        seen = (await db.execute(text("SELECT code FROM approvals WHERE payload->'body'->>'client_ref' = :c"), {"c": body.client_ref})).scalar()
        if seen:
            return {"status": "pending_approval", "approval": seen}
        b = await lock_batch(db, code)
        apr = await request_approval(
            db, kind="STOCK_ADJUST", mode="HOLD", ref_code=code,
            title=f"{'Remove' if body.kg_change < 0 else 'Add'} {abs(float(body.kg_change)):g} kg on {code} ({body.reason.replace('_', ' ').lower()})",
            detail=f"Book {float(b['kg']):g} kg → {float(b['kg']) + float(body.kg_change):g} kg. Limit {float(limit):g} kg." + (f" Note: {body.note}" if body.note else ""),
            payload={"code": code, "body": json.loads(body.model_dump_json())}, requested_by=body.recorded_by)
        await db.commit()
        return {"status": "pending_approval", "approval": apr,
                "message": f"A change above {float(limit):g} kg waits for an admin to approve it ({apr})."}
    return await adjust_now(code, body, db)


async def adjust_now(code: str, body: Adjust, db: AsyncSession):
    if await already(db, body.client_ref):
        return {"status": "already recorded"}
    if body.kg_change == 0:
        raise HTTPException(status_code=422, detail="Enter how many kg changed.")
    if body.reason == "OTHER" and not (body.note or "").strip():
        raise HTTPException(status_code=422, detail="Say what happened in the note.")
    b = await lock_batch(db, code)
    if b["status"] != "IN_STOCK":
        raise HTTPException(status_code=409, detail="This batch is no longer in stock.")
    new = (Decimal(b["kg"]) + body.kg_change).quantize(KG)
    if new < 0:
        raise HTTPException(status_code=422, detail=f"Only {b['kg']} kg is in this batch.")
    if body.kg_change > 0 and body.reason not in ("CORRECTION", "OTHER"):
        raise HTTPException(status_code=422, detail="Weight can only go up as a correction.")
    await db.execute(text("UPDATE stock_batches SET kg = CAST(:kg AS numeric), status = CASE WHEN CAST(:kg AS numeric) = 0 THEN 'USED' ELSE status END WHERE id = :id"),
                     {"kg": new, "id": b["id"]})
    await log(db, batch_id=b["id"], kind="ADJUSTMENT", kg_change=body.kg_change, kg_after=new, reason=body.reason,
              note=body.note, by=body.recorded_by, cref=body.client_ref)
    await db.commit()
    return {"status": "adjusted", "kg": float(new)}


class CountLine(BaseModel):
    batch_code: str
    counted_kg: Decimal = Field(..., ge=0, max_digits=12, decimal_places=3)
    bag_count: Optional[int] = Field(default=None, ge=0)


class StockCount(BaseModel):
    client_ref: str = Field(..., min_length=8, max_length=80)
    lines: List[CountLine] = Field(..., min_length=1, max_length=1000)
    note: Optional[str] = Field(default=None, max_length=300)
    recorded_by: Optional[str] = Field(default=None, max_length=80)


@router.post("/stock-count")
async def stock_count(body: StockCount, db: AsyncSession = Depends(get_db_session)):
    """Physical count: set each batch to the counted weight; differences are logged."""
    from apps.api.src.modules.procurement.governance import setting, request_approval
    if await already(db, f"{body.client_ref}-0") or (await db.execute(
            text("SELECT 1 FROM approvals WHERE payload->>'count_ref' = :c LIMIT 1"), {"c": body.client_ref})).scalar():
        return {"status": "already recorded"}
    limit = (await setting(db, "approvals"))["stock_adjust_kg"]
    out = []
    held = []
    for i, line in enumerate(body.lines):
        b = await lock_batch(db, line.batch_code)
        if b["status"] != "IN_STOCK":
            raise HTTPException(status_code=409, detail=f"{line.batch_code} is no longer in stock.")
        diff = (line.counted_kg - Decimal(b["kg"])).quantize(KG)
        if limit is not None and abs(float(diff)) > float(limit):
            apr = await request_approval(
                db, kind="STOCK_COUNT", mode="HOLD", ref_code=line.batch_code,
                title=f"Count of {line.batch_code}: {float(line.counted_kg):g} kg, book says {float(b['kg']):g} kg ({float(diff):+g} kg)",
                detail=f"Difference above {float(limit):g} kg. The book is set to the count when approved." + (f" Note: {body.note}" if body.note else ""),
                payload={"count_ref": body.client_ref, "batch_code": line.batch_code, "counted_kg": float(line.counted_kg),
                         "book_kg": float(b["kg"]), "bag_count": line.bag_count, "by": body.recorded_by, "note": body.note},
                requested_by=body.recorded_by)
            held.append({"batch_code": line.batch_code, "difference_kg": float(diff), "approval": apr})
            continue
        await db.execute(text("""
            UPDATE stock_batches SET kg = CAST(:kg AS numeric), bag_count = COALESCE(CAST(:bags AS int), bag_count),
                   status = CASE WHEN CAST(:kg AS numeric) = 0 THEN 'USED' ELSE status END
            WHERE id = :id
        """), {"kg": line.counted_kg, "bags": line.bag_count, "id": b["id"]})
        await log(db, batch_id=b["id"], kind="STOCK_COUNT", kg_change=diff, kg_after=line.counted_kg, bags=line.bag_count,
                  note=body.note, by=body.recorded_by, cref=f"{body.client_ref}-{i}")
        out.append({"batch_code": line.batch_code, "book_kg": float(b["kg"]), "counted_kg": float(line.counted_kg),
                    "difference_kg": float(diff)})
    await db.commit()
    return {"status": "counted", "lines": out, "held_for_approval": held,
            "total_difference_kg": round(sum(x["difference_kg"] for x in out), 3)}
