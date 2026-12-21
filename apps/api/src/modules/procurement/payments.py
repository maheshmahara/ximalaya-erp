"""Farmer / collector payments: delivery payments, advances and advance recovery.

All amounts are NPR. A delivery (intake lot) is owed its total_payout_npr; it is settled by
DELIVERY payments and ADVANCE_RECOVERY deductions. See migration 007 for the ledger rules.
"""
import json
from datetime import datetime
from decimal import Decimal
from typing import List, Literal, Optional
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.src.core.database import get_db_session

router = APIRouter(prefix="/payments", tags=["Farmer payments"])

CENT = Decimal("0.01")

# Paid amount per lot (DELIVERY + ADVANCE_RECOVERY), voided rows excluded
LOT_PAID_SQL = """
    SELECT intake_lot_id, SUM(amount_npr) AS paid
    FROM farmer_payments
    WHERE voided_at IS NULL AND intake_lot_id IS NOT NULL
    GROUP BY intake_lot_id
"""
ADVANCE_SQL = """
    SELECT supplier_id,
           COALESCE(SUM(amount_npr) FILTER (WHERE kind = 'ADVANCE'), 0)
         - COALESCE(SUM(amount_npr) FILTER (WHERE kind = 'ADVANCE_RECOVERY'), 0) AS outstanding
    FROM farmer_payments WHERE voided_at IS NULL
    GROUP BY supplier_id
"""


async def advance_outstanding(db: AsyncSession, supplier_id) -> Decimal:
    v = (await db.execute(text(f"SELECT outstanding FROM ({ADVANCE_SQL}) a WHERE supplier_id = :s"), {"s": supplier_id})).scalar()
    return Decimal(v or 0)


async def unpaid_lots(db: AsyncSession, supplier_id, lot_ids: Optional[List[UUID]] = None):
    """Deliveries of this supplier with money still due, oldest first."""
    sql = f"""
        SELECT l.id, l.master_lot_code, l.intake_timestamp, l.raw_variety, l.net_weight_kg,
               l.rate_per_kg_npr, l.total_payout_npr, COALESCE(p.paid, 0) AS paid,
               l.total_payout_npr - COALESCE(p.paid, 0) AS due
        FROM intake_lots l LEFT JOIN ({LOT_PAID_SQL}) p ON p.intake_lot_id = l.id
        WHERE l.supplier_id = :s AND l.total_payout_npr - COALESCE(p.paid, 0) > 0
    """
    params = {"s": supplier_id}
    if lot_ids:
        sql += " AND l.id = ANY(CAST(:ids AS uuid[]))"
        params["ids"] = [str(i) for i in lot_ids]
    sql += " ORDER BY l.intake_timestamp, l.master_lot_code"
    return (await db.execute(text(sql), params)).mappings().all()


async def insert_payment(db: AsyncSession, *, supplier_id, lot_id, kind, method, amount, reference=None,
                         note=None, client_ref=None, recorded_by=None, paid_at=None):
    await db.execute(text("""
        INSERT INTO farmer_payments (supplier_id, intake_lot_id, kind, method, amount_npr, reference, note,
                                     client_ref, recorded_by, paid_at)
        VALUES (:s, :lot, :kind, :method, :amount, :ref, :note, :cref, :by, COALESCE(:at, CURRENT_TIMESTAMP))
        ON CONFLICT (client_ref) DO NOTHING
    """), {"s": supplier_id, "lot": lot_id, "kind": kind, "method": method, "amount": amount,
           "ref": reference, "note": note, "cref": client_ref, "by": recorded_by, "at": paid_at})


async def settle_at_intake(db: AsyncSession, *, supplier_id, lot_id, payout: Decimal, method: str,
                           reference: Optional[str], advance_deduction: Decimal, client_ref: str,
                           paid_at: datetime):
    """Called inside the intake transaction: deduct advance, then record what was handed over."""
    deducted = Decimal("0")
    if advance_deduction and advance_deduction > 0:
        deducted = min(advance_deduction, await advance_outstanding(db, supplier_id), payout).quantize(CENT)
        if deducted > 0:
            await insert_payment(db, supplier_id=supplier_id, lot_id=lot_id, kind="ADVANCE_RECOVERY",
                                 method="ADVANCE", amount=deducted, client_ref=f"{client_ref}-adv",
                                 note="Deducted from advance at intake", paid_at=paid_at, recorded_by="field_intake")
    paid = Decimal("0")
    remaining = (payout - deducted).quantize(CENT)
    if method != "LATER" and remaining > 0:
        paid = remaining
        await insert_payment(db, supplier_id=supplier_id, lot_id=lot_id, kind="DELIVERY", method=method,
                             amount=paid, reference=reference, client_ref=f"{client_ref}-pay",
                             note="Paid at intake", paid_at=paid_at, recorded_by="field_intake")
    return {"advance_deducted_npr": deducted, "paid_npr": paid,
            "balance_due_npr": (payout - deducted - paid).quantize(CENT)}


# ------------------------------------------------------------------ endpoints

class PaymentCreate(BaseModel):
    client_ref: str = Field(..., min_length=8, max_length=80)
    supplier_id: UUID
    kind: Literal["DELIVERY", "ADVANCE", "ADVANCE_RECOVERY"]
    method: Literal["CASH", "ESEWA", "KHALTI", "BANK", "ADVANCE"]
    amount_npr: Decimal = Field(..., gt=0, max_digits=14, decimal_places=2)
    reference: Optional[str] = Field(default=None, max_length=64)
    note: Optional[str] = Field(default=None, max_length=200)
    lot_ids: Optional[List[UUID]] = None  # DELIVERY / ADVANCE_RECOVERY: settle these lots (default: oldest unpaid first)


class VoidRequest(BaseModel):
    reason: str = Field(..., min_length=3, max_length=200)


@router.get("/unpaid")
async def list_unpaid(db: AsyncSession = Depends(get_db_session)):
    """Every supplier with money due, and their outstanding advance."""
    rows = (await db.execute(text(f"""
        SELECT s.id AS supplier_id, s.full_name, s.supplier_code, s.phone_number, s.supplier_type,
               s.payment_method_pref,
               l.id AS lot_id, l.master_lot_code, l.intake_timestamp, l.raw_variety, l.net_weight_kg,
               l.rate_per_kg_npr, l.total_payout_npr, COALESCE(p.paid, 0) AS paid,
               l.total_payout_npr - COALESCE(p.paid, 0) AS due,
               COALESCE(a.outstanding, 0) AS advance_outstanding,
               (SELECT ap.code FROM approvals ap WHERE ap.kind = 'RATE' AND ap.status <> 'APPROVED'
                 AND ap.ref_code = l.master_lot_code LIMIT 1) AS held
        FROM intake_lots l
        JOIN suppliers s ON s.id = l.supplier_id
        LEFT JOIN ({LOT_PAID_SQL}) p ON p.intake_lot_id = l.id
        LEFT JOIN ({ADVANCE_SQL}) a ON a.supplier_id = s.id
        WHERE l.total_payout_npr - COALESCE(p.paid, 0) > 0
        ORDER BY s.full_name, l.intake_timestamp
    """))).mappings().all()
    out = {}
    for r in rows:
        k = str(r["supplier_id"])
        if k not in out:
            out[k] = {
                "supplier_id": k, "full_name": r["full_name"], "supplier_code": r["supplier_code"],
                "phone_number": r["phone_number"], "supplier_type": r["supplier_type"],
                "payment_method_pref": r["payment_method_pref"],
                "advance_outstanding": float(r["advance_outstanding"]), "total_due": 0.0,
                "oldest": r["intake_timestamp"].isoformat(), "lots": [],
            }
        out[k]["total_due"] += float(r["due"])
        out[k]["lots"].append({
            "lot_id": str(r["lot_id"]), "lot_code": r["master_lot_code"],
            "intake_timestamp": r["intake_timestamp"].isoformat(), "product": r["raw_variety"],
            "net_kg": float(r["net_weight_kg"]), "rate": float(r["rate_per_kg_npr"]),
            "payout": float(r["total_payout_npr"]), "paid": float(r["paid"]), "due": float(r["due"]),
            "held_for_approval": r["held"],
        })
    for v in out.values():
        v["total_due"] = round(v["total_due"], 2)
    return sorted(out.values(), key=lambda v: v["oldest"])


@router.get("/advances")
async def list_advances(db: AsyncSession = Depends(get_db_session)):
    """Suppliers with an advance still outstanding."""
    rows = (await db.execute(text(f"""
        SELECT s.id AS supplier_id, s.full_name, s.supplier_code, s.phone_number, a.outstanding,
               (SELECT MAX(paid_at) FROM farmer_payments f WHERE f.supplier_id = s.id AND f.kind = 'ADVANCE'
                AND f.voided_at IS NULL) AS last_advance_at
        FROM ({ADVANCE_SQL}) a JOIN suppliers s ON s.id = a.supplier_id
        WHERE a.outstanding > 0
        ORDER BY a.outstanding DESC
    """))).mappings().all()
    return [{**dict(r), "supplier_id": str(r["supplier_id"]), "outstanding": float(r["outstanding"]),
             "last_advance_at": r["last_advance_at"].isoformat() if r["last_advance_at"] else None} for r in rows]


@router.get("/ledger")
async def ledger(days: int = Query(1, ge=1, le=366), db: AsyncSession = Depends(get_db_session)):
    """Payments recorded in the last `days` days (Nepal time): the cash book."""
    rows = (await db.execute(text("""
        SELECT f.id, f.paid_at, f.kind, f.method, f.amount_npr, f.reference, f.note, f.voided_at, f.voided_reason,
               s.full_name, s.supplier_code, l.master_lot_code
        FROM farmer_payments f
        JOIN suppliers s ON s.id = f.supplier_id
        LEFT JOIN intake_lots l ON l.id = f.intake_lot_id
        WHERE f.paid_at >= ((date_trunc('day', now() AT TIME ZONE 'Asia/Kathmandu')
                            - make_interval(days => CAST(:days AS int) - 1)) AT TIME ZONE 'Asia/Kathmandu')
        ORDER BY f.paid_at DESC
    """), {"days": days})).mappings().all()
    totals = {}
    for r in rows:
        if r["voided_at"]:
            continue
        key = f"{r['kind']}:{r['method']}"
        totals[key] = round(totals.get(key, 0.0) + float(r["amount_npr"]), 2)
    return {
        "days": days,
        "totals": totals,
        "rows": [{**dict(r), "id": str(r["id"]), "paid_at": r["paid_at"].isoformat(),
                  "amount_npr": float(r["amount_npr"]),
                  "voided_at": r["voided_at"].isoformat() if r["voided_at"] else None} for r in rows],
    }


@router.post("", status_code=201)
async def record_payment(p: PaymentCreate, db: AsyncSession = Depends(get_db_session)):
    """Pay later for deliveries, give an advance, or settle deliveries from an advance.
    Above the admin's limit the payment is saved as a request and only paid when approved."""
    from apps.api.src.modules.procurement.governance import setting, request_approval
    rules = await setting(db, "approvals")
    limit = rules["advance_limit_npr"] if p.kind == "ADVANCE" else rules["payment_limit_npr"]
    if p.kind != "ADVANCE_RECOVERY" and limit is not None and float(p.amount_npr) > float(limit):
        seen = (await db.execute(text("SELECT code FROM approvals WHERE payload->>'client_ref' = :c"), {"c": p.client_ref})).scalar()
        if seen:
            return {"status": "pending_approval", "approval": seen}
        name = (await db.execute(text("SELECT full_name FROM suppliers WHERE id = :s"), {"s": p.supplier_id})).scalar()
        if not name:
            raise HTTPException(status_code=404, detail="Supplier not found.")
        what = "Advance" if p.kind == "ADVANCE" else "Payment"
        code = await request_approval(
            db, kind="ADVANCE" if p.kind == "ADVANCE" else "PAYMENT", mode="HOLD", ref_code=None, amount=p.amount_npr,
            title=f"{what} of रु {float(p.amount_npr):,.0f} to {name} by {p.method.lower()}",
            detail=f"Above the limit of रु {float(limit):,.0f}. It is paid when approved." + (f" Note: {p.note}" if p.note else ""),
            payload=json.loads(p.model_dump_json()), requested_by="office")
        await db.commit()
        return {"status": "pending_approval", "approval": code,
                "message": f"{what} above रु {float(limit):,.0f} waits for an admin to approve it ({code})."}
    return await pay_now(p, db)


async def pay_now(p: PaymentCreate, db: AsyncSession):
    """Records the payment (used directly, and by the admin when approving a held payment)."""
    exists = (await db.execute(text("SELECT 1 FROM farmer_payments WHERE client_ref LIKE :c || '%' LIMIT 1"),
                               {"c": p.client_ref})).scalar()
    if exists:
        return {"status": "already recorded"}
    if not (await db.execute(text("SELECT 1 FROM suppliers WHERE id = :s"), {"s": p.supplier_id})).scalar():
        raise HTTPException(status_code=404, detail="Supplier not found.")

    if p.kind == "ADVANCE":
        if p.method == "ADVANCE":
            raise HTTPException(status_code=422, detail="An advance is paid by cash, eSewa, Khalti or bank.")
        await insert_payment(db, supplier_id=p.supplier_id, lot_id=None, kind="ADVANCE", method=p.method,
                             amount=p.amount_npr, reference=p.reference, note=p.note, client_ref=p.client_ref,
                             recorded_by="office")
        await db.commit()
        return {"status": "recorded", "advance_outstanding": float(await advance_outstanding(db, p.supplier_id))}

    if (p.kind == "ADVANCE_RECOVERY") != (p.method == "ADVANCE"):
        raise HTTPException(status_code=422, detail="Use method ADVANCE only to settle deliveries from an advance.")
    if p.kind == "ADVANCE_RECOVERY":
        avail = await advance_outstanding(db, p.supplier_id)
        if p.amount_npr > avail:
            raise HTTPException(status_code=422, detail=f"Only रु {avail} of advance is outstanding.")

    lots = await unpaid_lots(db, p.supplier_id, p.lot_ids)
    held = (await db.execute(text("""
        SELECT ref_code FROM approvals WHERE kind = 'RATE' AND status <> 'APPROVED' AND ref_code = ANY(:c)
    """), {"c": [l["master_lot_code"] for l in lots]})).scalars().all()
    if held:
        if p.lot_ids:
            raise HTTPException(status_code=422, detail=f"The rate on {', '.join(held[:3])} is outside the price board and waits for admin approval.")
        lots = [l for l in lots if l["master_lot_code"] not in held]
    total_due = sum((Decimal(l["due"]) for l in lots), Decimal("0"))
    if p.amount_npr > total_due:
        raise HTTPException(status_code=422, detail=f"Only रु {total_due} is due on these deliveries.")
    left = p.amount_npr
    allocated = []
    for i, lot in enumerate(lots):
        if left <= 0:
            break
        part = min(left, Decimal(lot["due"])).quantize(CENT)
        await insert_payment(db, supplier_id=p.supplier_id, lot_id=lot["id"], kind=p.kind, method=p.method,
                             amount=part, reference=p.reference, note=p.note, client_ref=f"{p.client_ref}-{i}",
                             recorded_by="office")
        allocated.append({"lot_code": lot["master_lot_code"], "amount": float(part)})
        left -= part
    await db.commit()
    return {"status": "recorded", "allocated": allocated, "remaining_due": float(total_due - p.amount_npr)}


@router.post("/{payment_id}/void")
async def void_payment(payment_id: UUID, body: VoidRequest, db: AsyncSession = Depends(get_db_session)):
    """Cancel a payment entered by mistake (kept in the ledger, marked void)."""
    row = (await db.execute(text("SELECT supplier_id, kind, amount_npr FROM farmer_payments WHERE id = :id AND voided_at IS NULL"),
                            {"id": payment_id})).mappings().first()
    if row and row["kind"] == "ADVANCE" and await advance_outstanding(db, row["supplier_id"]) < row["amount_npr"]:
        raise HTTPException(status_code=422, detail="Part of this advance was already deducted from deliveries; void those first.")
    res = await db.execute(text("""
        UPDATE farmer_payments SET voided_at = CURRENT_TIMESTAMP, voided_reason = :r
        WHERE id = :id AND voided_at IS NULL RETURNING id
    """), {"id": payment_id, "r": body.reason})
    if not res.scalar():
        raise HTTPException(status_code=404, detail="Payment not found or already void.")
    await db.commit()
    return {"status": "void"}


class OpeningBalance(BaseModel):
    before: datetime  # deliveries recorded before this moment
    method: Literal["CASH", "ESEWA", "KHALTI", "BANK"] = "CASH"


@router.post("/opening-balance")
async def mark_earlier_paid(body: OpeningBalance, db: AsyncSession = Depends(get_db_session)):
    """One-time: deliveries recorded before the payments module were already paid outside the system."""
    res = await db.execute(text(f"""
        INSERT INTO farmer_payments (supplier_id, intake_lot_id, kind, method, amount_npr, note, client_ref,
                                     recorded_by, paid_at)
        SELECT l.supplier_id, l.id, 'DELIVERY', :m, l.total_payout_npr - COALESCE(p.paid, 0),
               'Paid before the payments module', 'opening-' || l.id::text, 'office', l.intake_timestamp
        FROM intake_lots l LEFT JOIN ({LOT_PAID_SQL}) p ON p.intake_lot_id = l.id
        WHERE l.intake_timestamp < :before AND l.total_payout_npr - COALESCE(p.paid, 0) > 0
        ON CONFLICT (client_ref) DO NOTHING
        RETURNING amount_npr
    """), {"m": body.method, "before": body.before})
    amounts = [Decimal(r[0]) for r in res.fetchall()]
    await db.commit()
    return {"deliveries": len(amounts), "amount_npr": float(sum(amounts, Decimal("0")))}
