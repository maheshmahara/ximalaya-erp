"""Procurement hub: season overview, supplier register, price board and bulk purchases.

Suppliers: FARMER, SAHAKARI (cooperative), COLLECTOR, TRADER. Farmers can belong to a sahakari or
collector (member_of).

Bulk purchases (parchment / green / dry cherry from traders): purchase order -> one or more
receipts at the Central store. Each receipt creates an intake lot (so Farmer payments shows what
is owed and pays it, and traceability works as for field intake) and a store batch.
"""
import json
from datetime import date, datetime, timedelta, timezone
from decimal import ROUND_HALF_UP, Decimal
from typing import List, Literal, Optional
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.src.core.database import get_db_session
from apps.api.src.modules.procurement.payments import ADVANCE_SQL, LOT_PAID_SQL
from apps.api.src.modules.procurement.transfers import next_code
from apps.api.src.modules.procurement.governance import check_rate

router = APIRouter(prefix="/hub", tags=["Procurement hub"])

PRODUCTS = ("RED_CHERRY", "DRY_CHERRY", "PARCHMENT", "GREEN_BEANS")
TYPES = ("FARMER", "SAHAKARI", "COLLECTOR", "TRADER")
TYPE_PREFIX = {"FARMER": "F", "SAHAKARI": "C", "COLLECTOR": "K", "TRADER": "T"}
KG = Decimal("0.001")


def f(x):
    return float(x) if x is not None else None


def season_start(today: date) -> date:
    """Nepal coffee season: harvest from about November; count it from 1 September."""
    s = date(today.year, 9, 1)
    return s if today >= s else date(today.year - 1, 9, 1)


# ------------------------------------------------------------------ season overview

@router.get("/season")
async def season(start: Optional[date] = None, end: Optional[date] = None, db: AsyncSession = Depends(get_db_session)):
    today = (datetime.now(timezone.utc) + timedelta(hours=5, minutes=45)).date()
    start = start or season_start(today)
    end = end or today
    p = {"a": start, "b": end + timedelta(days=1)}
    lots = """
        SELECT l.*, s.supplier_type, s.district, s.full_name, s.supplier_code, s.id AS sid
        FROM intake_lots l JOIN suppliers s ON s.id = l.supplier_id
        WHERE l.intake_timestamp >= :a AND l.intake_timestamp < :b
    """
    by_product = (await db.execute(text(f"""
        SELECT raw_variety AS product, COUNT(*) AS n, SUM(net_weight_kg) AS kg, SUM(total_payout_npr) AS npr,
               MIN(rate_per_kg_npr) AS min_rate, MAX(rate_per_kg_npr) AS max_rate
        FROM ({lots}) x GROUP BY raw_variety
    """), p)).mappings().all()
    by_district = (await db.execute(text(f"""
        SELECT district, raw_variety AS product, SUM(net_weight_kg) AS kg, SUM(total_payout_npr) AS npr
        FROM ({lots}) x GROUP BY district, raw_variety
    """), p)).mappings().all()
    by_type = (await db.execute(text(f"""
        SELECT supplier_type AS type, COUNT(DISTINCT sid) AS suppliers, SUM(net_weight_kg) AS kg, SUM(total_payout_npr) AS npr
        FROM ({lots}) x GROUP BY supplier_type
    """), p)).mappings().all()
    # weekly kg and weighted average rate per product (price trend)
    weekly = (await db.execute(text(f"""
        SELECT date_trunc('week', intake_timestamp + INTERVAL '5 hours 45 minutes')::date AS week, raw_variety AS product,
               SUM(net_weight_kg) AS kg, SUM(total_payout_npr) / NULLIF(SUM(net_weight_kg), 0) AS rate
        FROM ({lots}) x GROUP BY 1, 2 ORDER BY 1
    """), p)).mappings().all()
    top = (await db.execute(text(f"""
        SELECT sid, full_name, supplier_code, supplier_type, district, SUM(net_weight_kg) AS kg, SUM(total_payout_npr) AS npr, COUNT(*) AS n
        FROM ({lots}) x GROUP BY sid, full_name, supplier_code, supplier_type, district ORDER BY kg DESC LIMIT 10
    """), p)).mappings().all()
    owed = (await db.execute(text(f"""
        SELECT COALESCE(SUM(l.total_payout_npr - COALESCE(pd.paid, 0)), 0)
        FROM intake_lots l LEFT JOIN ({LOT_PAID_SQL}) pd ON pd.intake_lot_id = l.id
        WHERE l.total_payout_npr - COALESCE(pd.paid, 0) > 0.005
    """))).scalar()
    open_po = (await db.execute(text("""
        SELECT COUNT(*) AS n, COALESCE(SUM(po.kg_ordered - COALESCE(r.kg, 0)), 0) AS kg_due
        FROM purchase_orders po LEFT JOIN (SELECT po_id, SUM(net_kg) AS kg FROM purchase_receipts GROUP BY po_id) r ON r.po_id = po.id
        WHERE po.status IN ('OPEN', 'PARTIAL')
    """))).mappings().first()
    prices = await current_prices(db)
    return {
        "start": start.isoformat(), "end": end.isoformat(),
        "by_product": [{"product": r["product"], "deliveries": r["n"], "kg": f(r["kg"]), "npr": f(r["npr"]),
                        "avg_rate": round(float(r["npr"]) / float(r["kg"]), 2) if r["kg"] else None,
                        "min_rate": f(r["min_rate"]), "max_rate": f(r["max_rate"])} for r in by_product],
        "by_district": [{"district": r["district"], "product": r["product"], "kg": f(r["kg"]), "npr": f(r["npr"])} for r in by_district],
        "by_type": [{"type": r["type"], "suppliers": r["suppliers"], "kg": f(r["kg"]), "npr": f(r["npr"])} for r in by_type],
        "weekly": [{"week": r["week"].isoformat(), "product": r["product"], "kg": f(r["kg"]),
                    "rate": round(float(r["rate"]), 2) if r["rate"] is not None else None} for r in weekly],
        "top": [{"id": str(r["sid"]), "name": r["full_name"], "code": r["supplier_code"], "type": r["supplier_type"],
                 "district": r["district"], "kg": f(r["kg"]), "npr": f(r["npr"]), "deliveries": r["n"]} for r in top],
        "owed_npr": f(owed),
        "open_orders": {"count": open_po["n"], "kg_due": f(open_po["kg_due"])},
        "prices": prices,
    }


# ------------------------------------------------------------------ suppliers

SUP_COLS = """s.id, s.supplier_code, s.supplier_type, s.full_name, s.phone_number, s.pan_number, s.district, s.altitude_masl,
              s.payment_method_pref, s.name_on_bag_consent, s.address, s.contact_person, s.member_of, s.vat_registered,
              s.bank_name, s.bank_account_name, s.wallet_id, s.notes, s.active, s.created_at"""


def sup_json(r) -> dict:
    return {"id": str(r["id"]), "code": r["supplier_code"], "type": r["supplier_type"], "name": r["full_name"],
            "phone": r["phone_number"], "pan": r["pan_number"], "district": r["district"], "altitude": r["altitude_masl"],
            "pay_method": r["payment_method_pref"], "consent": bool(r["name_on_bag_consent"]), "address": r["address"],
            "contact_person": r["contact_person"], "member_of": str(r["member_of"]) if r["member_of"] else None,
            "vat_registered": bool(r["vat_registered"]), "bank_name": r["bank_name"], "bank_account_name": r["bank_account_name"],
            "wallet_id": r["wallet_id"], "notes": r["notes"], "active": bool(r["active"]),
            "created_at": r["created_at"].isoformat() if r["created_at"] else None}


@router.get("/suppliers")
async def suppliers(q: Optional[str] = None, type: Optional[str] = None, district: Optional[str] = None,
                    include_inactive: bool = False, db: AsyncSession = Depends(get_db_session)):
    start = season_start((datetime.now(timezone.utc) + timedelta(hours=5, minutes=45)).date())
    where, p = ["TRUE"], {"st": start}
    if not include_inactive:
        where.append("s.active")
    if type:
        where.append("s.supplier_type = :t")
        p["t"] = type
    if district:
        where.append("s.district = :d")
        p["d"] = district
    if q:
        where.append("(s.full_name ILIKE :q OR s.supplier_code ILIKE :q OR s.phone_number ILIKE :q)")
        p["q"] = f"%{q.strip()}%"
    rows = (await db.execute(text(f"""
        SELECT {SUP_COLS}, m.full_name AS member_of_name,
               (SELECT COUNT(*) FROM suppliers x WHERE x.member_of = s.id) AS members,
               (SELECT COUNT(*) FROM farm_plots fp WHERE fp.supplier_id = s.id) AS plots,
               st.n AS deliveries, st.kg, st.npr, st.last_at,
               COALESCE(due.due, 0) AS due, COALESCE(adv.outstanding, 0) AS advance
        FROM suppliers s
        LEFT JOIN suppliers m ON m.id = s.member_of
        LEFT JOIN (SELECT supplier_id, COUNT(*) AS n, SUM(net_weight_kg) AS kg, SUM(total_payout_npr) AS npr, MAX(intake_timestamp) AS last_at
                   FROM intake_lots WHERE intake_timestamp >= :st GROUP BY supplier_id) st ON st.supplier_id = s.id
        LEFT JOIN (SELECT l.supplier_id, SUM(l.total_payout_npr - COALESCE(pd.paid, 0)) AS due
                   FROM intake_lots l LEFT JOIN ({LOT_PAID_SQL}) pd ON pd.intake_lot_id = l.id
                   WHERE l.total_payout_npr - COALESCE(pd.paid, 0) > 0.005 GROUP BY l.supplier_id) due ON due.supplier_id = s.id
        LEFT JOIN ({ADVANCE_SQL}) adv ON adv.supplier_id = s.id
        WHERE {' AND '.join(where)}
        ORDER BY COALESCE(st.kg, 0) DESC, s.full_name
    """), p)).mappings().all()
    districts = (await db.execute(text("SELECT DISTINCT district FROM suppliers WHERE district IS NOT NULL ORDER BY 1"))).scalars().all()
    return {
        "season_start": start.isoformat(), "districts": districts,
        "suppliers": [sup_json(r) | {"member_of_name": r["member_of_name"], "members": r["members"], "plots": r["plots"],
                                     "deliveries": r["deliveries"] or 0, "kg": f(r["kg"]) or 0, "npr": f(r["npr"]) or 0,
                                     "last_at": r["last_at"].isoformat() if r["last_at"] else None,
                                     "due": f(r["due"]), "advance": f(r["advance"])} for r in rows],
    }


@router.get("/suppliers/{sid}")
async def supplier(sid: UUID, db: AsyncSession = Depends(get_db_session)):
    s = (await db.execute(text(f"SELECT {SUP_COLS}, m.full_name AS member_of_name FROM suppliers s LEFT JOIN suppliers m ON m.id = s.member_of WHERE s.id = :id"),
                          {"id": sid})).mappings().first()
    if not s:
        raise HTTPException(status_code=404, detail="Supplier not found.")
    lots = (await db.execute(text(f"""
        SELECT l.master_lot_code, l.raw_variety, l.net_weight_kg, l.rate_per_kg_npr, l.total_payout_npr, l.intake_timestamp,
               l.assigned_grade, l.moisture_pct, l.lot_state, COALESCE(pd.paid, 0) AS paid
        FROM intake_lots l LEFT JOIN ({LOT_PAID_SQL}) pd ON pd.intake_lot_id = l.id
        WHERE l.supplier_id = :id ORDER BY l.intake_timestamp DESC LIMIT 30
    """), {"id": sid})).mappings().all()
    pays = (await db.execute(text("""
        SELECT kind, method, amount_npr, reference, paid_at, voided_at FROM farmer_payments WHERE supplier_id = :id ORDER BY paid_at DESC LIMIT 20
    """), {"id": sid})).mappings().all()
    members = (await db.execute(text("SELECT id, supplier_code, full_name, district FROM suppliers WHERE member_of = :id ORDER BY full_name"),
                                {"id": sid})).mappings().all()
    orders = (await db.execute(text("""
        SELECT code, product, kg_ordered, rate_npr, status, created_at FROM purchase_orders WHERE supplier_id = :id ORDER BY created_at DESC LIMIT 10
    """), {"id": sid})).mappings().all()
    plots = (await db.execute(text("SELECT plot_label, area_hectares, altitude_masl, is_eudr_verified, location_point IS NOT NULL AS mapped FROM farm_plots WHERE supplier_id = :id"),
                              {"id": sid})).mappings().all()
    return sup_json(s) | {
        "member_of_name": s["member_of_name"],
        "lots": [{"code": l["master_lot_code"], "product": l["raw_variety"], "kg": f(l["net_weight_kg"]), "rate": f(l["rate_per_kg_npr"]),
                  "npr": f(l["total_payout_npr"]), "paid": f(l["paid"]), "at": l["intake_timestamp"].isoformat() if l["intake_timestamp"] else None,
                  "grade": l["assigned_grade"], "moisture": f(l["moisture_pct"]), "state": l["lot_state"]} for l in lots],
        "payments": [{"kind": x["kind"], "method": x["method"], "npr": f(x["amount_npr"]), "reference": x["reference"],
                      "at": x["paid_at"].isoformat() if x["paid_at"] else None, "voided": x["voided_at"] is not None} for x in pays],
        "members": [{"id": str(m["id"]), "code": m["supplier_code"], "name": m["full_name"], "district": m["district"]} for m in members],
        "orders": [{"code": o["code"], "product": o["product"], "kg": f(o["kg_ordered"]), "rate": f(o["rate_npr"]), "status": o["status"],
                    "at": o["created_at"].isoformat()} for o in orders],
        "plots": [{"label": x["plot_label"], "ha": f(x["area_hectares"]), "altitude": x["altitude_masl"], "eudr": x["is_eudr_verified"],
                   "mapped": x["mapped"]} for x in plots],
    }


class SupplierIn(BaseModel):
    type: Literal["FARMER", "SAHAKARI", "COLLECTOR", "TRADER"]
    name: str = Field(..., min_length=2, max_length=128)
    phone: Optional[str] = Field(default=None, pattern=r"^(9[678]\d{8}|0\d{6,9})$")
    district: str = Field(..., min_length=2, max_length=64)
    altitude: int = Field(default=0, ge=0, le=4000)
    pan: Optional[str] = Field(default=None, pattern=r"^\d{9}$")
    vat_registered: bool = False
    address: Optional[str] = Field(default=None, max_length=160)
    contact_person: Optional[str] = Field(default=None, max_length=80)
    member_of: Optional[UUID] = None
    pay_method: Literal["CASH", "ESEWA", "KHALTI", "BANK"] = "CASH"
    bank_name: Optional[str] = Field(default=None, max_length=60)
    bank_account_name: Optional[str] = Field(default=None, max_length=80)
    wallet_id: Optional[str] = Field(default=None, max_length=40)
    consent: bool = False
    notes: Optional[str] = Field(default=None, max_length=400)
    active: bool = True


def _clean(body: SupplierIn) -> dict:
    if body.type == "TRADER" and not body.pan:
        raise HTTPException(status_code=422, detail="A trader needs a PAN number (9 digits) for the purchase records.")
    if body.vat_registered and not body.pan:
        raise HTTPException(status_code=422, detail="A VAT-registered supplier needs its PAN number.")
    return {"type": body.type, "name": " ".join(body.name.split()), "phone": body.phone, "district": body.district.strip().title(),
            "alt": body.altitude, "pan": body.pan, "vat": body.vat_registered, "addr": body.address, "cp": body.contact_person,
            "mo": body.member_of, "pay": body.pay_method, "bank": body.bank_name, "ban": body.bank_account_name,
            "wal": body.wallet_id, "consent": body.consent, "notes": body.notes, "active": body.active}


async def _check_member(db, mo: Optional[UUID], self_id: Optional[UUID] = None):
    if not mo:
        return
    if self_id and mo == self_id:
        raise HTTPException(status_code=422, detail="A supplier cannot be a member of itself.")
    t = (await db.execute(text("SELECT supplier_type FROM suppliers WHERE id = :m"), {"m": mo})).scalar()
    if t not in ("SAHAKARI", "COLLECTOR"):
        raise HTTPException(status_code=422, detail="Farmers can belong to a cooperative or a collector only.")


@router.post("/suppliers")
async def add_supplier(body: SupplierIn, db: AsyncSession = Depends(get_db_session)):
    v = _clean(body)
    await _check_member(db, body.member_of)
    if v["phone"]:
        dup = (await db.execute(text("SELECT full_name, supplier_code FROM suppliers WHERE phone_number = :p"), {"p": v["phone"]})).mappings().first()
        if dup:
            raise HTTPException(status_code=409, detail=f"{dup['full_name']} ({dup['supplier_code']}) already has this phone number.")
    if v["pan"]:
        dup = (await db.execute(text("SELECT full_name FROM suppliers WHERE pan_number = :p"), {"p": v["pan"]})).scalar()
        if dup:
            raise HTTPException(status_code=409, detail=f"{dup} already has PAN {v['pan']}.")
    entity = (await db.execute(text("SELECT id FROM operating_entities WHERE code = 'XCC_PROCUREMENT'"))).scalar()
    prefix = f"{TYPE_PREFIX[v['type']]}-{''.join(ch for ch in v['district'].upper() if ch.isalpha())[:3]}-"
    last = (await db.execute(text("SELECT supplier_code FROM suppliers WHERE supplier_code LIKE :p ORDER BY supplier_code DESC LIMIT 1"),
                             {"p": prefix + "%"})).scalar()
    try:
        seq = int(last.rsplit("-", 1)[1]) + 1 if last else 1
    except ValueError:
        seq = 1
    v["code"], v["entity"] = f"{prefix}{seq:04d}", entity
    sid = (await db.execute(text("""
        INSERT INTO suppliers (entity_id, supplier_code, supplier_type, full_name, phone_number, district, altitude_masl, pan_number,
                               vat_registered, address, contact_person, member_of, payment_method_pref, bank_name, bank_account_name,
                               wallet_id, name_on_bag_consent, notes, active)
        VALUES (:entity, :code, :type, :name, :phone, :district, :alt, :pan, :vat, :addr, :cp, :mo, :pay, :bank, :ban, :wal, :consent, :notes, :active)
        RETURNING id
    """), v)).scalar()
    await db.commit()
    return {"id": str(sid), "code": v["code"]}


@router.put("/suppliers/{sid}")
async def edit_supplier(sid: UUID, body: SupplierIn, db: AsyncSession = Depends(get_db_session)):
    v = _clean(body)
    await _check_member(db, body.member_of, sid)
    if v["phone"] and (await db.execute(text("SELECT 1 FROM suppliers WHERE phone_number = :p AND id <> :id"), {"p": v["phone"], "id": sid})).first():
        raise HTTPException(status_code=409, detail="Another supplier already has this phone number.")
    v["id"] = sid
    res = await db.execute(text("""
        UPDATE suppliers SET supplier_type = :type, full_name = :name, phone_number = :phone, district = :district, altitude_masl = :alt,
               pan_number = :pan, vat_registered = :vat, address = :addr, contact_person = :cp, member_of = :mo, payment_method_pref = :pay,
               bank_name = :bank, bank_account_name = :ban, wallet_id = :wal, name_on_bag_consent = :consent, notes = :notes, active = :active
        WHERE id = :id RETURNING supplier_code
    """), v)
    code = res.scalar()
    if not code:
        raise HTTPException(status_code=404, detail="Supplier not found.")
    await db.commit()
    return {"id": str(sid), "code": code}


# ------------------------------------------------------------------ price board

async def current_prices(db) -> list:
    rows = (await db.execute(text("""
        SELECT DISTINCT ON (product) product, min_rate, max_rate, effective_from, note, set_by, created_at
        FROM price_board WHERE effective_from <= CURRENT_DATE ORDER BY product, effective_from DESC, created_at DESC
    """))).mappings().all()
    return [{"product": r["product"], "min": f(r["min_rate"]), "max": f(r["max_rate"]), "from": r["effective_from"].isoformat(),
             "note": r["note"], "set_by": r["set_by"]} for r in rows]


@router.get("/prices")
async def prices(db: AsyncSession = Depends(get_db_session)):
    hist = (await db.execute(text("""
        SELECT product, min_rate, max_rate, effective_from, note, set_by, created_at FROM price_board ORDER BY effective_from DESC, created_at DESC LIMIT 100
    """))).mappings().all()
    # what was actually paid in the last 14 days, to compare with the board
    paid = (await db.execute(text("""
        SELECT raw_variety AS product, SUM(total_payout_npr) / NULLIF(SUM(net_weight_kg), 0) AS avg, MIN(rate_per_kg_npr) AS lo,
               MAX(rate_per_kg_npr) AS hi, COUNT(*) AS n
        FROM intake_lots WHERE intake_timestamp > CURRENT_TIMESTAMP - INTERVAL '14 days' GROUP BY raw_variety
    """))).mappings().all()
    return {"current": await current_prices(db),
            "history": [{"product": r["product"], "min": f(r["min_rate"]), "max": f(r["max_rate"]), "from": r["effective_from"].isoformat(),
                         "note": r["note"], "set_by": r["set_by"], "at": r["created_at"].isoformat()} for r in hist],
            "paid_14d": [{"product": r["product"], "avg": round(float(r["avg"]), 2) if r["avg"] else None, "min": f(r["lo"]), "max": f(r["hi"]),
                          "deliveries": r["n"]} for r in paid]}


@router.get("/prices/current")
async def prices_current(db: AsyncSession = Depends(get_db_session)):
    """For Field intake (cached on the tablet): today's reference range per product."""
    return await current_prices(db)


class PriceIn(BaseModel):
    product: Literal["RED_CHERRY", "DRY_CHERRY", "PARCHMENT", "GREEN_BEANS"]
    min: float = Field(..., gt=0, le=10000)
    max: float = Field(..., gt=0, le=10000)
    effective_from: Optional[date] = None
    note: Optional[str] = Field(default=None, max_length=200)
    set_by: Optional[str] = Field(default=None, max_length=80)


@router.post("/prices")
async def set_price(body: PriceIn, db: AsyncSession = Depends(get_db_session)):
    if body.max < body.min:
        raise HTTPException(status_code=422, detail="The highest rate is below the lowest.")
    if body.max > body.min * 2:
        raise HTTPException(status_code=422, detail="That range is very wide (top more than twice the bottom). Check the numbers.")
    await db.execute(text("""
        INSERT INTO price_board (product, min_rate, max_rate, effective_from, note, set_by) VALUES (:p, :a, :b, COALESCE(:d, CURRENT_DATE), :n, :by)
    """), {"p": body.product, "a": body.min, "b": body.max, "d": body.effective_from, "n": body.note, "by": body.set_by})
    await db.commit()
    return {"ok": True}


# ------------------------------------------------------------------ bulk purchases

class OrderIn(BaseModel):
    client_ref: str = Field(..., min_length=8, max_length=80)
    supplier_id: UUID
    product: Literal["DRY_CHERRY", "PARCHMENT", "GREEN_BEANS"]
    kg: Decimal = Field(..., gt=0, le=1000000)
    rate: Decimal = Field(..., gt=0, le=10000)
    max_moisture: Optional[Decimal] = Field(default=None, ge=5, le=30)
    expected_on: Optional[date] = None
    note: Optional[str] = Field(default=None, max_length=300)
    created_by: Optional[str] = Field(default=None, max_length=80)


@router.get("/purchases")
async def purchases(db: AsyncSession = Depends(get_db_session)):
    rows = (await db.execute(text("""
        SELECT po.*, s.full_name, s.supplier_code, s.supplier_type, s.vat_registered,
               COALESCE(r.kg, 0) AS kg_received, COALESCE(r.n, 0) AS receipts, r.last_at
        FROM purchase_orders po JOIN suppliers s ON s.id = po.supplier_id
        LEFT JOIN (SELECT po_id, SUM(net_kg) AS kg, COUNT(*) AS n, MAX(received_at) AS last_at FROM purchase_receipts GROUP BY po_id) r ON r.po_id = po.id
        ORDER BY (po.status IN ('OPEN', 'PARTIAL')) DESC, po.created_at DESC LIMIT 200
    """))).mappings().all()
    recs = (await db.execute(text("""
        SELECT pr.*, po.code AS po, b.code AS batch, l.master_lot_code AS lot,
               l.total_payout_npr - COALESCE(pd.paid, 0) AS due
        FROM purchase_receipts pr JOIN purchase_orders po ON po.id = pr.po_id LEFT JOIN stock_batches b ON b.id = pr.batch_id
        LEFT JOIN intake_lots l ON l.id = pr.intake_lot_id LEFT JOIN (""" + LOT_PAID_SQL + """) pd ON pd.intake_lot_id = l.id
        ORDER BY pr.received_at DESC LIMIT 300
    """))).mappings().all()
    by_po = {}
    for x in recs:
        by_po.setdefault(x["po"], []).append({
            "code": x["code"], "at": x["received_at"].isoformat(), "net_kg": f(x["net_kg"]), "gross_kg": f(x["gross_kg"]), "bags": x["bags"],
            "moisture": f(x["moisture_pct"]), "defect": f(x["defect_pct"]), "rate": f(x["rate_npr"]), "npr": round(float(x["net_kg"] * x["rate_npr"]), 2),
            "invoice_no": x["invoice_no"], "batch": x["batch"], "lot": x["lot"], "due": f(x["due"]), "received_by": x["received_by"], "note": x["note"]})
    return {"orders": [{"code": o["code"], "supplier": {"name": o["full_name"], "code": o["supplier_code"], "type": o["supplier_type"],
                                                        "vat": o["vat_registered"]},
                        "product": o["product"], "kg": f(o["kg_ordered"]), "rate": f(o["rate_npr"]), "max_moisture": f(o["max_moisture_pct"]),
                        "expected_on": o["expected_on"].isoformat() if o["expected_on"] else None, "status": o["status"], "note": o["note"],
                        "kg_received": f(o["kg_received"]), "value": round(float(o["kg_ordered"] * o["rate_npr"]), 2),
                        "created_at": o["created_at"].isoformat(), "receipts": by_po.get(o["code"], [])} for o in rows]}


@router.post("/purchases")
async def new_order(body: OrderIn, db: AsyncSession = Depends(get_db_session)):
    seen = (await db.execute(text("SELECT code FROM purchase_orders WHERE client_ref = :r"), {"r": body.client_ref})).scalar()
    if seen:
        return {"code": seen, "duplicate": True}
    s = (await db.execute(text("SELECT supplier_type, active FROM suppliers WHERE id = :id"), {"id": body.supplier_id})).mappings().first()
    if not s or not s["active"]:
        raise HTTPException(status_code=422, detail="Choose an active supplier.")
    code = await next_code(db, "purchase_orders", "PO")
    await db.execute(text("""
        INSERT INTO purchase_orders (code, supplier_id, product, kg_ordered, rate_npr, max_moisture_pct, expected_on, note, created_by, client_ref)
        VALUES (:c, :s, :p, :kg, :r, :m, :e, :n, :by, :ref)
    """), {"c": code, "s": body.supplier_id, "p": body.product, "kg": body.kg.quantize(KG), "r": body.rate, "m": body.max_moisture,
           "e": body.expected_on, "n": body.note, "by": body.created_by, "ref": body.client_ref})
    await db.commit()
    return {"code": code}


class ReceiveIn(BaseModel):
    client_ref: str = Field(..., min_length=8, max_length=80)
    gross_kg: Decimal = Field(..., gt=0)
    tare_kg: Decimal = Field(Decimal("0"), ge=0)
    bags: Optional[int] = Field(default=None, ge=0, le=100000)
    moisture_readings: List[float] = Field(default_factory=list, max_length=12)
    defect_pct: Optional[Decimal] = Field(default=None, ge=0, le=100)
    rate: Optional[Decimal] = Field(default=None, gt=0)      # agreed change on delivery; default: the order's rate
    invoice_no: Optional[str] = Field(default=None, max_length=40)
    micro_lot: bool = False
    accept_wet: bool = False                                 # accept although above the order's moisture limit
    received_by: Optional[str] = Field(default=None, max_length=80)
    note: Optional[str] = Field(default=None, max_length=300)
    position_id: Optional[UUID] = None                       # store place it goes into (needed when the store has places)


@router.get("/places")
async def places_for(kg: float = Query(..., gt=0), db: AsyncSession = Depends(get_db_session)):
    """Suggested places in the Central store for a delivery of `kg`."""
    from apps.api.src.modules.procurement.governance import places_needed, suggest_places
    store = (await db.execute(text("SELECT id FROM stock_locations WHERE name ILIKE 'Central store' LIMIT 1"))).scalar()
    need = await places_needed(db, store)
    return {"needs_place": need, "options": await suggest_places(db, store, kg) if need else []}


@router.post("/purchases/{code}/receive")
async def receive(code: str, body: ReceiveIn, db: AsyncSession = Depends(get_db_session)):
    seen = (await db.execute(text("SELECT code FROM purchase_receipts WHERE client_ref = :r"), {"r": body.client_ref})).scalar()
    if seen:
        return {"code": seen, "duplicate": True}
    po = (await db.execute(text("""
        SELECT po.*, s.entity_id FROM purchase_orders po JOIN suppliers s ON s.id = po.supplier_id WHERE po.code = :c FOR UPDATE OF po
    """), {"c": code})).mappings().first()
    if not po:
        raise HTTPException(status_code=404, detail="Purchase order not found.")
    if po["status"] not in ("OPEN", "PARTIAL"):
        raise HTTPException(status_code=409, detail="This order is closed.")
    net = (body.gross_kg - body.tare_kg).quantize(KG)
    if net <= 0:
        raise HTTPException(status_code=422, detail="Net weight must be above zero (gross minus bags).")
    got = (await db.execute(text("SELECT COALESCE(SUM(net_kg), 0) FROM purchase_receipts WHERE po_id = :p"), {"p": po["id"]})).scalar()
    if got + net > po["kg_ordered"] * Decimal("1.05"):
        raise HTTPException(status_code=422, detail=f"That brings the order to {float(got + net):g} kg, over the {float(po['kg_ordered']):g} kg ordered (+5 %). Raise the order first.")
    moist = None
    if body.moisture_readings:
        if len(body.moisture_readings) < 3:
            raise HTTPException(status_code=422, detail="Take at least 3 moisture readings from different bags.")
        moist = (sum(Decimal(str(x)) for x in body.moisture_readings) / len(body.moisture_readings)).quantize(Decimal("0.1"), rounding=ROUND_HALF_UP)
        if po["max_moisture_pct"] is not None and moist > po["max_moisture_pct"] and not body.accept_wet:
            raise HTTPException(status_code=422, detail=f"Moisture {float(moist):g} % is above the order's limit of {float(po['max_moisture_pct']):g} %. Refuse it, or tick 'accept anyway'.")
    rate = body.rate or po["rate_npr"]
    store = (await db.execute(text("SELECT id FROM stock_locations WHERE name ILIKE 'Central store' LIMIT 1"))).scalar()
    from apps.api.src.modules.procurement.governance import places_needed
    if await places_needed(db, store):
        if not body.position_id:
            raise HTTPException(status_code=422, detail="Choose the store place this delivery goes into.")
        if (await db.execute(text("SELECT location_id FROM store_positions WHERE id = :p AND active"), {"p": body.position_id})).scalar() != store:
            raise HTTPException(status_code=422, detail="That place is not in the Central store.")
    if not store:
        raise HTTPException(status_code=500, detail="The Central store is not set up.")
    rcode = await next_code(db, "purchase_receipts", "GRN")
    now = datetime.now(timezone.utc)
    # an intake lot: Farmer payments pays it, traceability follows it like any delivery
    lot = (await db.execute(text("""
        INSERT INTO intake_lots (master_lot_code, entity_id, supplier_id, raw_variety, harvest_timestamp, intake_timestamp, gross_weight_kg,
                                 tare_weight_kg, brix_reading, floaters_pct, defect_pct, assigned_grade, rate_per_kg_npr, status,
                                 moisture_pct, moisture_readings, rate_basis, lot_state, current_location_id, client_ref)
        VALUES (:code, :e, :s, :p, :at, :at, :g, :t, 0, 0, :d, 'BULK', :r, 'INTAKE_APPROVED', :m, CAST(:mr AS jsonb), 'NEGOTIATED',
                'RECEIVED', :loc, :ref)
        RETURNING id
    """), {"code": rcode, "e": po["entity_id"], "s": po["supplier_id"], "p": po["product"], "at": now, "g": body.gross_kg, "t": body.tare_kg,
           "d": body.defect_pct or 0, "r": rate, "m": moist, "mr": json.dumps(body.moisture_readings) if body.moisture_readings else None,
           "loc": store, "ref": f"po-{body.client_ref}"})).scalar()
    bcode = await next_code(db, "stock_batches", "BAT")
    batch = (await db.execute(text("""
        INSERT INTO stock_batches (code, kind, product, location_id, kg, moisture_pct, last_moisture_pct, last_checked_at, bag_count, created_at, position_id)
        VALUES (:c, :k, :p, :loc, :kg, :m, :m, CASE WHEN CAST(:m AS numeric) IS NULL THEN NULL ELSE CAST(:at AS timestamptz) END, :bags, :at, :pos)
        RETURNING id
    """), {"c": bcode, "k": "MICRO" if body.micro_lot else "MIXED", "p": po["product"], "loc": store, "kg": net, "m": moist,
           "at": now, "bags": body.bags, "pos": body.position_id})).scalar()
    await db.execute(text("INSERT INTO stock_batch_sources (batch_id, intake_lot_id, kg) VALUES (:b, :l, :kg)"), {"b": batch, "l": lot, "kg": net})
    await db.execute(text("""
        INSERT INTO stock_movements (batch_id, kind, kg_change, kg_after, moisture_pct, to_position_id, note, recorded_by, at, client_ref)
        VALUES (:b, 'RECEIPT', :kg, :kg, :m, :pos, :note, :by, :at, :ref)
    """), {"b": batch, "kg": net, "m": moist, "pos": body.position_id, "note": f"Bought: {rcode} on {code}" + (f", invoice {body.invoice_no}" if body.invoice_no else ""),
           "by": body.received_by, "at": now, "ref": f"grn-{body.client_ref}"})
    await db.execute(text("""
        INSERT INTO purchase_receipts (code, po_id, received_at, gross_kg, tare_kg, net_kg, bags, moisture_pct, moisture_readings, defect_pct,
                                       rate_npr, invoice_no, intake_lot_id, batch_id, received_by, note, client_ref)
        VALUES (:c, :po, :at, :g, :t, :n, :bags, :m, CAST(:mr AS jsonb), :d, :r, :inv, :l, :b, :by, :note, :ref)
    """), {"c": rcode, "po": po["id"], "at": now, "g": body.gross_kg, "t": body.tare_kg, "n": net, "bags": body.bags, "m": moist,
           "mr": json.dumps(body.moisture_readings) if body.moisture_readings else None, "d": body.defect_pct, "r": rate,
           "inv": body.invoice_no, "l": lot, "b": batch, "by": body.received_by, "note": body.note, "ref": body.client_ref})
    sname = (await db.execute(text("SELECT full_name FROM suppliers WHERE id = :s"), {"s": po["supplier_id"]})).scalar()
    await check_rate(db, lot_code=rcode, product=po["product"], rate=float(rate), kg=float(net), farmer=sname, by=body.received_by)
    total = got + net
    status = "RECEIVED" if total >= po["kg_ordered"] * Decimal("0.98") else "PARTIAL"
    await db.execute(text("UPDATE purchase_orders SET status = :s WHERE id = :id"), {"s": status, "id": po["id"]})
    await db.commit()
    return {"code": rcode, "batch": bcode, "net_kg": float(net), "moisture": f(moist), "npr": round(float(net * rate), 2),
            "order_status": status, "order_received_kg": float(total)}


class CloseIn(BaseModel):
    action: Literal["CLOSE", "CANCEL"]
    note: Optional[str] = Field(default=None, max_length=300)


@router.post("/purchases/{code}/close")
async def close_order(code: str, body: CloseIn, db: AsyncSession = Depends(get_db_session)):
    po = (await db.execute(text("SELECT id, status, (SELECT COUNT(*) FROM purchase_receipts WHERE po_id = po.id) AS n FROM purchase_orders po WHERE code = :c"),
                           {"c": code})).mappings().first()
    if not po:
        raise HTTPException(status_code=404, detail="Purchase order not found.")
    if body.action == "CANCEL" and po["n"]:
        raise HTTPException(status_code=409, detail="Coffee has already arrived on this order: close it instead of cancelling.")
    await db.execute(text("UPDATE purchase_orders SET status = :s, note = COALESCE(:n, note) WHERE id = :id"),
                     {"s": "CANCELLED" if body.action == "CANCEL" else "CLOSED", "n": body.note, "id": po["id"]})
    await db.commit()
    return {"code": code, "status": "CANCELLED" if body.action == "CANCEL" else "CLOSED"}
