"""Collection point -> wet mill / store / dry mill.

A consignment is one trip carrying farmer deliveries (intake lots). On arrival every delivery is
re-weighed (and, for dry products, moisture re-checked). Deliveries marked keep_separate become
their own MICRO batch; the rest are mixed into one MIXED batch per product. stock_batch_sources
keeps the link from every batch back to each farmer delivery. See migration 008.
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

router = APIRouter(tags=["Transfers & stock"])

KG = Decimal("0.001")
LOCATION_KINDS = ("COLLECTION_POINT", "WET_MILL", "STORE", "DRY_MILL")


def bs_year(d: datetime) -> int:
    """Nepali (Bikram Sambat) year, as used in lot codes: the BS year starts in mid-April."""
    return d.year + (57 if (d.month, d.day) >= (4, 14) else 56)


async def next_code(db: AsyncSession, table: str, prefix: str) -> str:
    year = bs_year(datetime.now(timezone.utc))
    n = (await db.execute(text(f"SELECT COUNT(*) FROM {table} WHERE code LIKE :p"), {"p": f"{prefix}-{year}-%"})).scalar() or 0
    return f"{prefix}-{year}-{n + 1:06d}"


# ------------------------------------------------------------------ locations

class LocationIn(BaseModel):
    name: str = Field(..., min_length=2, max_length=80)
    kind: Literal["COLLECTION_POINT", "WET_MILL", "STORE", "DRY_MILL"]
    district: Optional[str] = Field(default=None, max_length=64)
    active: bool = True


@router.get("/locations")
async def list_locations(db: AsyncSession = Depends(get_db_session)):
    rows = (await db.execute(text("""
        SELECT l.id, l.name, l.kind, l.district, l.active,
               COALESCE((SELECT SUM(b.kg) FROM stock_batches b WHERE b.location_id = l.id AND b.status = 'IN_STOCK'), 0) AS stock_kg
        FROM stock_locations l ORDER BY array_position(ARRAY['COLLECTION_POINT','WET_MILL','STORE','DRY_MILL'], l.kind::text), l.name
    """))).mappings().all()
    return [{**dict(r), "id": str(r["id"]), "stock_kg": float(r["stock_kg"])} for r in rows]


@router.post("/locations", status_code=201)
async def add_location(body: LocationIn, db: AsyncSession = Depends(get_db_session)):
    try:
        lid = (await db.execute(text("""
            INSERT INTO stock_locations (name, kind, district, active) VALUES (:n, :k, :d, :a) RETURNING id
        """), {"n": body.name.strip(), "k": body.kind, "d": body.district, "a": body.active})).scalar()
    except Exception:
        await db.rollback()
        raise HTTPException(status_code=409, detail="A location with this name already exists.")
    await db.commit()
    return {"id": str(lid)}


@router.put("/locations/{location_id}")
async def update_location(location_id: UUID, body: LocationIn, db: AsyncSession = Depends(get_db_session)):
    try:
        res = await db.execute(text("""
            UPDATE stock_locations SET name = :n, kind = :k, district = :d, active = :a WHERE id = :id RETURNING id
        """), {"id": location_id, "n": body.name.strip(), "k": body.kind, "d": body.district, "a": body.active})
    except Exception:
        await db.rollback()
        raise HTTPException(status_code=409, detail="A location with this name already exists.")
    if not res.scalar():
        raise HTTPException(status_code=404, detail="Location not found.")
    await db.commit()
    return {"status": "updated"}


# ------------------------------------------------------------- ready to send

@router.get("/transfers/ready")
async def ready_to_send(db: AsyncSession = Depends(get_db_session)):
    """Deliveries still at a collection point (not yet on a truck)."""
    rows = (await db.execute(text("""
        SELECT l.id, l.master_lot_code, l.intake_timestamp, l.raw_variety, l.net_weight_kg, l.assigned_grade,
               l.moisture_pct, l.brix_reading, l.status, s.full_name, s.supplier_code, l.delivery_mode, l.sacks
        FROM intake_lots l JOIN suppliers s ON s.id = l.supplier_id
        WHERE l.lot_state = 'AT_COLLECTION'
        ORDER BY l.intake_timestamp
    """))).mappings().all()
    return [{**dict(r), "id": str(r["id"]), "intake_timestamp": r["intake_timestamp"].isoformat(),
             "net_weight_kg": float(r["net_weight_kg"]),
             "moisture_pct": float(r["moisture_pct"]) if r["moisture_pct"] is not None else None,
             "brix_reading": float(r["brix_reading"] or 0)} for r in rows]


# ----------------------------------------------------------------- dispatch

class DispatchItem(BaseModel):
    lot_id: UUID
    keep_separate: bool = False


class DispatchIn(BaseModel):
    client_ref: str = Field(..., min_length=8, max_length=80)
    from_location_id: UUID
    to_location_id: UUID
    vehicle_no: Optional[str] = Field(default=None, max_length=32)
    driver_name: Optional[str] = Field(default=None, max_length=80)
    driver_phone: Optional[str] = Field(default=None, max_length=16)
    seal_no: Optional[str] = Field(default=None, max_length=32)
    notes: Optional[str] = Field(default=None, max_length=300)
    expected_at: Optional[datetime] = None          # when the truck should reach the store (Delivery schedule)
    kind: Literal["TRUCK", "BUS", "FARMER"] = "TRUCK"   # our truck, a bus or jeep, or the farmer brings it
    carrier: Optional[str] = Field(default=None, max_length=80)   # bus / jeep name
    sacks: Optional[int] = Field(default=None, ge=0, le=100000)
    items: List[DispatchItem] = Field(..., min_length=1, max_length=500)


@router.post("/transfers", status_code=201)
async def dispatch(body: DispatchIn, db: AsyncSession = Depends(get_db_session)):
    done = (await db.execute(text("SELECT id, code FROM consignments WHERE client_ref = :c"), {"c": body.client_ref})).mappings().first()
    if done:
        return {"id": str(done["id"]), "code": done["code"], "status": "already recorded"}
    if body.from_location_id == body.to_location_id:
        raise HTTPException(status_code=422, detail="From and To must be different places.")
    kinds = dict((await db.execute(text("SELECT id, kind FROM stock_locations WHERE id IN (:a, :b) AND active"),
                                   {"a": body.from_location_id, "b": body.to_location_id})).all())
    if len(kinds) != 2:
        raise HTTPException(status_code=422, detail="Choose two active locations.")
    if kinds[body.from_location_id] != "COLLECTION_POINT":
        raise HTTPException(status_code=422, detail="Deliveries are sent from a collection point.")

    ids = [str(i.lot_id) for i in body.items]
    if len(set(ids)) != len(ids):
        raise HTTPException(status_code=422, detail="A delivery is listed twice.")
    # Lock the lots so two people cannot put the same delivery on two trucks
    lots = (await db.execute(text("""
        SELECT id, master_lot_code, net_weight_kg, lot_state FROM intake_lots
        WHERE id = ANY(CAST(:ids AS uuid[])) FOR UPDATE
    """), {"ids": ids})).mappings().all()
    if len(lots) != len(ids):
        raise HTTPException(status_code=404, detail="One or more deliveries were not found.")
    busy = [l["master_lot_code"] for l in lots if l["lot_state"] != "AT_COLLECTION"]
    if busy:
        raise HTTPException(status_code=409, detail=f"Already sent: {', '.join(busy[:5])}")

    code = await next_code(db, "consignments", "CON")
    cid = (await db.execute(text("""
        INSERT INTO consignments (code, from_location_id, to_location_id, vehicle_no, driver_name, driver_phone,
                                  seal_no, notes, client_ref, expected_at, kind, carrier, sacks)
        VALUES (:code, :f, :t, :v, :dn, :dp, :seal, :notes, :cref, :exp, :kind, :car,
                COALESCE(CAST(:sacks AS int), (SELECT SUM(sacks) FROM intake_lots WHERE id = ANY(CAST(:ids AS uuid[]))))) RETURNING id
    """), {"code": code, "f": body.from_location_id, "t": body.to_location_id, "v": body.vehicle_no,
           "dn": body.driver_name, "dp": body.driver_phone, "seal": body.seal_no, "notes": body.notes,
           "cref": body.client_ref, "exp": body.expected_at, "kind": body.kind, "car": body.carrier, "sacks": body.sacks,
           "ids": ids})).scalar()
    sep = {str(i.lot_id): i.keep_separate for i in body.items}
    for l in lots:
        await db.execute(text("""
            INSERT INTO consignment_items (consignment_id, intake_lot_id, sent_kg, keep_separate)
            VALUES (:c, :l, :kg, :sep)
        """), {"c": cid, "l": l["id"], "kg": l["net_weight_kg"], "sep": sep[str(l["id"])]})
    await db.execute(text("""
        UPDATE intake_lots SET lot_state = 'IN_TRANSIT', current_location_id = NULL WHERE id = ANY(CAST(:ids AS uuid[]))
    """), {"ids": ids})
    await db.commit()
    return {"id": str(cid), "code": code, "status": "dispatched",
            "sent_kg": float(sum((Decimal(l["net_weight_kg"]) for l in lots), Decimal("0")))}


@router.get("/transfers")
async def list_transfers(status: Optional[str] = Query(None, pattern="^(DISPATCHED|RECEIVED|CANCELLED)$"),
                         days: int = Query(60, ge=1, le=730), db: AsyncSession = Depends(get_db_session)):
    rows = (await db.execute(text("""
        SELECT c.*, COALESCE(f.name, 'Farmer, direct') AS from_name, t.name AS to_name, t.kind AS to_kind
        FROM consignments c
        LEFT JOIN stock_locations f ON f.id = c.from_location_id
        JOIN stock_locations t ON t.id = c.to_location_id
        WHERE (CAST(:st AS text) IS NULL OR c.status = CAST(:st AS text))
          AND c.dispatched_at >= now() - make_interval(days => CAST(:days AS int))
        ORDER BY c.dispatched_at DESC
    """), {"st": status, "days": days})).mappings().all()
    if not rows:
        return []
    items = (await db.execute(text("""
        SELECT i.*, l.master_lot_code, l.raw_variety, l.moisture_pct AS intake_moisture_pct, l.assigned_grade,
               s.full_name, s.supplier_code
        FROM consignment_items i
        JOIN intake_lots l ON l.id = i.intake_lot_id
        JOIN suppliers s ON s.id = l.supplier_id
        WHERE i.consignment_id = ANY(CAST(:ids AS uuid[]))
        ORDER BY l.raw_variety, s.full_name
    """), {"ids": [str(r["id"]) for r in rows]})).mappings().all()
    by_c = {}
    for i in items:
        by_c.setdefault(str(i["consignment_id"]), []).append({
            "lot_id": str(i["intake_lot_id"]), "lot_code": i["master_lot_code"], "product": i["raw_variety"],
            "farmer": i["full_name"], "supplier_code": i["supplier_code"], "grade": i["assigned_grade"],
            "sent_kg": float(i["sent_kg"]), "keep_separate": i["keep_separate"],
            "received_kg": float(i["received_kg"]) if i["received_kg"] is not None else None,
            "intake_moisture_pct": float(i["intake_moisture_pct"]) if i["intake_moisture_pct"] is not None else None,
            "received_moisture_pct": float(i["received_moisture_pct"]) if i["received_moisture_pct"] is not None else None,
        })
    out = []
    for r in rows:
        its = by_c.get(str(r["id"]), [])
        sent = sum(x["sent_kg"] for x in its)
        recv = sum(x["received_kg"] or 0 for x in its) if r["status"] == "RECEIVED" else None
        out.append({
            "id": str(r["id"]), "code": r["code"], "status": r["status"],
            "from_name": r["from_name"], "to_name": r["to_name"], "to_kind": r["to_kind"],
            "vehicle_no": r["vehicle_no"], "driver_name": r["driver_name"], "driver_phone": r["driver_phone"],
            "seal_no": r["seal_no"], "notes": r["notes"],
            "kind": r.get("kind") or "TRUCK", "carrier": r.get("carrier"), "sacks": r.get("sacks"),
            "expected_at": r["expected_at"].isoformat() if r.get("expected_at") else None,
            "dispatched_at": r["dispatched_at"].isoformat(),
            "received_at": r["received_at"].isoformat() if r["received_at"] else None,
            "received_by": r["received_by"], "receive_note": r["receive_note"],
            "sent_kg": round(sent, 3), "received_kg": round(recv, 3) if recv is not None else None,
            "loss_kg": round(sent - recv, 3) if recv is not None else None,
            "items": its,
        })
    return out


@router.post("/transfers/{consignment_id}/cancel")
async def cancel_transfer(consignment_id: UUID, db: AsyncSession = Depends(get_db_session)):
    """Undo a dispatch that has not arrived yet: the deliveries go back to the collection point."""
    st = (await db.execute(text("SELECT status FROM consignments WHERE id = :id FOR UPDATE"), {"id": consignment_id})).scalar()
    if st is None:
        raise HTTPException(status_code=404, detail="Consignment not found.")
    if st != "DISPATCHED":
        raise HTTPException(status_code=409, detail="Only a consignment still in transit can be cancelled.")
    await db.execute(text("""
        UPDATE intake_lots SET lot_state = 'AT_COLLECTION'
        WHERE id IN (SELECT intake_lot_id FROM consignment_items WHERE consignment_id = :id)
    """), {"id": consignment_id})
    await db.execute(text("UPDATE consignments SET status = 'CANCELLED' WHERE id = :id"), {"id": consignment_id})
    await db.commit()
    return {"status": "cancelled"}


# ------------------------------------------------------------------ receive

class ReceiveItem(BaseModel):
    lot_id: UUID
    received_kg: Decimal = Field(..., ge=0, max_digits=12, decimal_places=3)
    moisture_readings: Optional[List[Decimal]] = Field(default=None, max_length=20)
    note: Optional[str] = Field(default=None, max_length=200)


class ReceiveIn(BaseModel):
    received_by: Optional[str] = Field(default=None, max_length=80)
    note: Optional[str] = Field(default=None, max_length=300)
    items: List[ReceiveItem] = Field(..., min_length=1)
    # where each new batch goes in the store: product (mixed batch) or lot id (kept-separate micro-lot) -> store place
    places: Optional[dict] = None
    # sacks each new batch is in (same keys as places)
    bags: Optional[dict] = None


def _groups(items):
    """The batches a receipt makes: one mixed batch per product, one per kept-separate delivery."""
    out = {}
    for i in items:
        w = float(i["sent_kg"])
        if i["keep_separate"]:
            out[str(i["intake_lot_id"])] = {"key": str(i["intake_lot_id"]), "product": i["raw_variety"], "kind": "MICRO",
                                            "kg": w, "lots": [i["master_lot_code"]]}
        else:
            g = out.setdefault(i["raw_variety"], {"key": i["raw_variety"], "product": i["raw_variety"], "kind": "MIXED", "kg": 0.0, "lots": []})
            g["kg"] += w
            g["lots"].append(i["master_lot_code"])
    return list(out.values())


async def place_groups(db, consignment_id):
    """Where the coffee on this truck should go in the store, suggested per batch it will make."""
    from apps.api.src.modules.procurement.governance import places_needed, suggest_places
    c = (await db.execute(text("SELECT id, to_location_id FROM consignments WHERE id = :id"), {"id": consignment_id})).mappings().first()
    if not c:
        raise HTTPException(status_code=404, detail="Consignment not found.")
    items = (await db.execute(text("""
        SELECT i.intake_lot_id, i.sent_kg, i.keep_separate, l.raw_variety, l.master_lot_code
        FROM consignment_items i JOIN intake_lots l ON l.id = i.intake_lot_id WHERE i.consignment_id = :id
    """), {"id": consignment_id})).mappings().all()
    need = await places_needed(db, c["to_location_id"])
    groups = _groups(items)
    taken = set()
    for g in groups:
        g["options"] = await suggest_places(db, c["to_location_id"], g["kg"]) if need else []
        best = next((o for o in g["options"] if o["fits"] and o["id"] not in taken), None) or (g["options"][0] if g["options"] else None)
        g["suggested"] = best["id"] if best else None
        if best:
            taken.add(best["id"])
    return {"needs_place": need, "groups": groups}


@router.get("/transfers/{consignment_id}/places")
async def receive_places(consignment_id: UUID, db: AsyncSession = Depends(get_db_session)):
    """Suggested store places for each batch this truck will make."""
    return await place_groups(db, consignment_id)


@router.post("/transfers/{consignment_id}/receive")
async def receive(consignment_id: UUID, body: ReceiveIn, db: AsyncSession = Depends(get_db_session)):
    c = (await db.execute(text("SELECT id, code, status, to_location_id FROM consignments WHERE id = :id FOR UPDATE"),
                          {"id": consignment_id})).mappings().first()
    if not c:
        raise HTTPException(status_code=404, detail="Consignment not found.")
    if c["status"] != "DISPATCHED":
        raise HTTPException(status_code=409, detail=f"This consignment is already {c['status'].lower()}.")
    items = (await db.execute(text("""
        SELECT i.intake_lot_id, i.sent_kg, i.keep_separate, l.raw_variety, l.master_lot_code
        FROM consignment_items i JOIN intake_lots l ON l.id = i.intake_lot_id
        WHERE i.consignment_id = :id
    """), {"id": consignment_id})).mappings().all()
    given = {str(i.lot_id): i for i in body.items}
    missing = [i["master_lot_code"] for i in items if str(i["intake_lot_id"]) not in given]
    if missing:
        raise HTTPException(status_code=422, detail=f"Enter the arrival weight for every delivery (missing {', '.join(missing[:5])}).")
    extra = set(given) - {str(i["intake_lot_id"]) for i in items}
    if extra:
        raise HTTPException(status_code=422, detail="A delivery that is not on this consignment was sent.")

    now = datetime.now(timezone.utc)
    mixed = {}   # product -> list of (lot_id, kg, moisture)
    micro = []   # (lot_id, product, kg, moisture)
    for i in items:
        g = given[str(i["intake_lot_id"])]
        if g.received_kg > Decimal(i["sent_kg"]) * Decimal("1.05"):
            raise HTTPException(status_code=422, detail=f"{i['master_lot_code']}: arrival weight is more than 5% above what was sent. Check the scale.")
        readings = [Decimal(str(m)) for m in (g.moisture_readings or [])]
        if any(m < 5 or m > 75 for m in readings):
            raise HTTPException(status_code=422, detail="Moisture readings must be between 5% and 75%.")
        moist = (sum(readings) / len(readings)).quantize(Decimal("0.1")) if readings else None
        await db.execute(text("""
            UPDATE consignment_items SET received_kg = :kg, received_moisture_pct = :m,
                   received_moisture_readings = CAST(:mr AS jsonb), note = :note
            WHERE consignment_id = :c AND intake_lot_id = :l
        """), {"kg": g.received_kg, "m": moist, "mr": json.dumps([float(x) for x in readings]) if readings else None,
               "note": g.note, "c": consignment_id, "l": i["intake_lot_id"]})
        entry = (i["intake_lot_id"], g.received_kg.quantize(KG), moist)
        if i["keep_separate"]:
            micro.append((i["raw_variety"],) + entry)
        else:
            mixed.setdefault(i["raw_variety"], []).append(entry)

    batches = []
    from apps.api.src.modules.procurement.governance import places_needed
    need_place = await places_needed(db, c["to_location_id"])
    places = {str(k): str(v) for k, v in (body.places or {}).items() if v}
    keys = set(mixed) | {str(m[1]) for m in micro}
    if need_place:
        if any(k not in places for k in keys):
            raise HTTPException(status_code=422, detail="Choose a store place for each batch before confirming the arrival: "
                                                        "coffee goes into a store place as it arrives.")
        ok = {str(r[0]) for r in (await db.execute(text(
            "SELECT id FROM store_positions WHERE active AND location_id = :l AND id = ANY(CAST(:p AS uuid[]))"),
            {"l": c["to_location_id"], "p": list(set(places.values()))})).all()}
        if any(places[k] not in ok for k in keys):
            raise HTTPException(status_code=422, detail="A chosen place is not in the store this truck went to.")

    async def make_batch(kind, product, parts, key=None):
        pos = places.get(key) if need_place else None
        code = await next_code(db, "stock_batches", "BAT")
        kg = sum((p[1] for p in parts), Decimal("0"))
        ms = [(p[1], p[2]) for p in parts if p[2] is not None and p[1] > 0]
        wkg = sum((w for w, _ in ms), Decimal("0"))
        moist = (sum((w * m for w, m in ms), Decimal("0")) / wkg).quantize(Decimal("0.1")) if wkg > 0 else None
        bid = (await db.execute(text("""
            INSERT INTO stock_batches (code, kind, product, location_id, consignment_id, kg, moisture_pct, created_at,
                                       last_moisture_pct, last_checked_at, position_id)
            VALUES (:code, :kind, :p, :loc, :c, :kg, :m, :at, :m, CASE WHEN CAST(:m AS numeric) IS NULL THEN NULL ELSE CAST(:at AS timestamptz) END,
                    CAST(:pos AS uuid))
            RETURNING id
        """), {"code": code, "kind": kind, "p": product, "loc": c["to_location_id"], "c": consignment_id,
               "kg": kg, "m": moist, "at": now, "pos": pos})).scalar()
        for lot_id, w, _ in parts:
            await db.execute(text("INSERT INTO stock_batch_sources (batch_id, intake_lot_id, kg) VALUES (:b, :l, :kg)"),
                             {"b": bid, "l": lot_id, "kg": w})
        await db.execute(text("""
            INSERT INTO stock_movements (batch_id, kind, kg_change, kg_after, moisture_pct, to_position_id, note, recorded_by, at, client_ref)
            VALUES (:b, 'RECEIPT', :kg, :kg, :m, CAST(:pos AS uuid), :note, :by, :at, :cref)
        """), {"b": bid, "kg": kg, "m": moist, "pos": pos, "note": f"Received from {c['code']}" + (" and put away" if pos else ""),
               "by": body.received_by, "at": now, "cref": f"receipt-{bid}"})
        sacks = (body.bags or {}).get(key)
        if sacks:
            await db.execute(text("UPDATE stock_batches SET bag_count = :n, bag_type = COALESCE(bag_type, 'JUTE') WHERE id = :b"),
                             {"n": max(0, min(int(sacks), 10000)), "b": bid})
        place = (await db.execute(text("SELECT code FROM store_positions WHERE id = CAST(:p AS uuid)"), {"p": pos})).scalar() if pos else None
        batches.append({"code": code, "kind": kind, "product": product, "kg": float(kg), "place": place,
                        "moisture_pct": float(moist) if moist is not None else None, "deliveries": len(parts)})

    for product, parts in sorted(mixed.items()):
        await make_batch("MIXED", product, parts, product)
    for product, lot_id, w, m in micro:
        await make_batch("MICRO", product, [(lot_id, w, m)], str(lot_id))

    await db.execute(text("""
        UPDATE intake_lots SET lot_state = 'RECEIVED', current_location_id = :loc
        WHERE id IN (SELECT intake_lot_id FROM consignment_items WHERE consignment_id = :c)
    """), {"loc": c["to_location_id"], "c": consignment_id})
    await db.execute(text("""
        UPDATE consignments SET status = 'RECEIVED', received_at = :at, received_by = :by, receive_note = :note
        WHERE id = :c
    """), {"at": now, "by": body.received_by, "note": body.note, "c": consignment_id})
    sent = sum((Decimal(i["sent_kg"]) for i in items), Decimal("0"))
    recv = sum((given[str(i["intake_lot_id"])].received_kg for i in items), Decimal("0"))
    from apps.api.src.modules.procurement.governance import setting, request_approval
    lim = (await setting(db, "approvals"))["transfer_loss_pct"]
    if sent and lim is not None and (sent - recv) / sent * 100 > Decimal(str(lim)):
        pct = float((sent - recv) / sent * 100)
        await request_approval(
            db, kind="TRANSFER_LOSS", mode="REVIEW", ref_code=c["code"],
            title=f"{float(sent - recv):g} kg ({pct:.1f} %) lost on the road on {c['code']}",
            detail=f"Sent {float(sent):g} kg, arrived {float(recv):g} kg. Limit {float(lim):g} %. Check the truck and the scale."
                   + (f" Note: {body.note}" if body.note else ""),
            payload={"sent": float(sent), "received": float(recv)}, requested_by=body.received_by)
    await db.commit()
    return {"code": c["code"], "status": "received", "sent_kg": float(sent), "received_kg": float(recv),
            "loss_kg": float(sent - recv), "loss_pct": float(((sent - recv) / sent * 100).quantize(Decimal("0.1"))) if sent else 0,
            "batches": batches}


# -------------------------------------------------------------------- stock

@router.get("/stock")
async def stock(location_id: Optional[UUID] = None, db: AsyncSession = Depends(get_db_session)):
    rows = (await db.execute(text("""
        SELECT b.id, b.code, b.kind, b.product, b.kg, b.moisture_pct, b.status, b.created_at,
               loc.name AS location, loc.kind AS location_kind, c.code AS consignment_code,
               COUNT(src.intake_lot_id) AS deliveries, COUNT(DISTINCT l.supplier_id) AS farmers
        FROM stock_batches b
        JOIN stock_locations loc ON loc.id = b.location_id
        LEFT JOIN consignments c ON c.id = b.consignment_id
        LEFT JOIN stock_batch_sources src ON src.batch_id = b.id
        LEFT JOIN intake_lots l ON l.id = src.intake_lot_id
        WHERE (CAST(:loc AS uuid) IS NULL OR b.location_id = CAST(:loc AS uuid))
        GROUP BY b.id, loc.name, loc.kind, c.code
        ORDER BY b.created_at DESC
    """), {"loc": location_id})).mappings().all()
    return [{**dict(r), "id": str(r["id"]), "kg": float(r["kg"]),
             "moisture_pct": float(r["moisture_pct"]) if r["moisture_pct"] is not None else None,
             "created_at": r["created_at"].isoformat()} for r in rows]


@router.get("/stock/{batch_code}/sources")
async def batch_sources(batch_code: str, db: AsyncSession = Depends(get_db_session)):
    """Every farmer delivery inside a batch: the traceability view."""
    rows = (await db.execute(text("""
        SELECT l.master_lot_code, l.intake_timestamp, l.assigned_grade, l.moisture_pct, src.kg,
               s.full_name, s.supplier_code, s.district, p.plot_label
        FROM stock_batches b
        JOIN stock_batch_sources src ON src.batch_id = b.id
        JOIN intake_lots l ON l.id = src.intake_lot_id
        JOIN suppliers s ON s.id = l.supplier_id
        LEFT JOIN farm_plots p ON p.id = l.plot_id
        WHERE b.code = :code
        ORDER BY src.kg DESC
    """), {"code": batch_code})).mappings().all()
    if not rows:
        raise HTTPException(status_code=404, detail="Batch not found.")
    return [{**dict(r), "intake_timestamp": r["intake_timestamp"].isoformat(), "kg": float(r["kg"]),
             "moisture_pct": float(r["moisture_pct"]) if r["moisture_pct"] is not None else None} for r in rows]
