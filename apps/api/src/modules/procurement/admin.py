"""Admin panel API (/api/admin): monitor, live data-flow diagram, approvals, staff, places, process rules,
prices and formulas, record edits, backups and clearing data.

Everything needs an ADMIN sign-in, except approvals (MANAGER or ADMIN) and the one-time first-admin setup.
"""
import hashlib
import json
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from typing import Any, List, Literal, Optional
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.security import OAuth2PasswordBearer
from jose import JWTError, jwt
from pydantic import BaseModel, Field
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.src.core.database import get_db_session
from apps.api.src.core.security import ALGORITHM, SECRET_KEY, create_access_token, hash_password, verify_password
from apps.api.src.modules.procurement.governance import DEFAULTS, save_setting, setting

router = APIRouter(prefix="/admin", tags=["Admin"])
bearer = OAuth2PasswordBearer(tokenUrl="/api/auth/token", auto_error=False)
DEFAULT_SECRET = "ximalaya-super-secret-production-key-2083-change-in-env"
ROLES = ("OPERATOR", "MANAGER", "ADMIN")


def f(x):
    return float(x) if x is not None else None


def iso(t):
    return t.isoformat() if t is not None else None


# ------------------------------------------------------------------ who is asking

async def _user(token: Optional[str], db: AsyncSession) -> dict:
    if not token:
        raise HTTPException(status_code=401, detail="Sign in as an admin.")
    try:
        sub = jwt.decode(token, SECRET_KEY, algorithms=[ALGORITHM]).get("sub")
    except JWTError:
        raise HTTPException(status_code=401, detail="Your sign-in has expired. Sign in again.")
    u = (await db.execute(text("SELECT id, email, full_name, role::text AS role, is_active, hashed_password FROM users WHERE id = CAST(:i AS uuid)"),
                          {"i": sub})).mappings().first()
    if not u or not u["is_active"]:
        raise HTTPException(status_code=401, detail="This account is switched off.")
    return dict(u)


async def admin(token: Optional[str] = Depends(bearer), db: AsyncSession = Depends(get_db_session)) -> dict:
    u = await _user(token, db)
    if u["role"] != "ADMIN":
        raise HTTPException(status_code=403, detail="Only an admin can do this.")
    return u


async def approver(token: Optional[str] = Depends(bearer), db: AsyncSession = Depends(get_db_session)) -> dict:
    u = await _user(token, db)
    if u["role"] not in ("ADMIN", "MANAGER"):
        raise HTTPException(status_code=403, detail="Only a manager or admin can approve.")
    return u


async def audit(db, u: dict, action: str, resource_type: str, resource_id: Any = None, payload: Any = None):
    await db.execute(text("""
        INSERT INTO audit_logs (user_id, user_email, role, action, resource_type, resource_id, payload)
        VALUES (:u, :e, :r, :a, :t, :i, CAST(:p AS jsonb))
    """), {"u": u["id"], "e": u["email"], "r": u["role"], "a": action[:64], "t": resource_type[:64],
           "i": str(resource_id)[:128] if resource_id is not None else None, "p": json.dumps(payload or {}, default=str)})


# ------------------------------------------------------------------ first admin

@router.get("/setup-status")
async def setup_status(db: AsyncSession = Depends(get_db_session)):
    n = (await db.execute(text("SELECT COUNT(*) FROM users WHERE role::text = 'ADMIN' AND is_active"))).scalar()
    code = (await db.execute(text("SELECT 1 FROM app_settings WHERE key = 'admin_setup'"))).scalar()
    return {"has_admin": bool(n), "setup_code_ready": bool(code)}


class SetupIn(BaseModel):
    code: str = Field(..., min_length=4, max_length=32)
    email: str = Field(..., min_length=5, max_length=255, pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
    full_name: str = Field(..., min_length=2, max_length=128)
    password: str = Field(..., min_length=10, max_length=72)


@router.post("/setup")
async def setup(body: SetupIn, db: AsyncSession = Depends(get_db_session)):
    """Creates the first admin, once, with the setup code the update script wrote on the server."""
    if (await db.execute(text("SELECT COUNT(*) FROM users WHERE role::text = 'ADMIN' AND is_active"))).scalar():
        raise HTTPException(status_code=409, detail="An admin already exists. Sign in instead.")
    row = (await db.execute(text("SELECT value, updated_at FROM app_settings WHERE key = 'admin_setup'"))).first()
    if not row:
        raise HTTPException(status_code=409, detail="No setup code yet: run the update script on the server once more.")
    v = row[0] if isinstance(row[0], dict) else json.loads(row[0])
    if row[1] < datetime.now(timezone.utc) - timedelta(days=2):
        raise HTTPException(status_code=410, detail="The setup code has expired: run the update script again for a new one.")
    if hashlib.sha256(body.code.strip().upper().encode()).hexdigest() != v.get("hash"):
        raise HTTPException(status_code=403, detail="That setup code is not right.")
    email = body.email.strip().lower()
    uid = (await db.execute(text("SELECT id FROM users WHERE lower(email) = :e"), {"e": email})).scalar()
    if uid:
        await db.execute(text("UPDATE users SET hashed_password = :h, full_name = :n, role = 'ADMIN', is_active = true, note = NULL WHERE id = :i"),
                         {"h": hash_password(body.password), "n": body.full_name.strip(), "i": uid})
    else:
        uid = (await db.execute(text("""
            INSERT INTO users (email, hashed_password, full_name, role, is_active) VALUES (:e, :h, :n, 'ADMIN', true) RETURNING id
        """), {"e": email, "h": hash_password(body.password), "n": body.full_name.strip()})).scalar()
    await db.execute(text("DELETE FROM app_settings WHERE key = 'admin_setup'"))
    u = {"id": uid, "email": email, "role": "ADMIN"}
    await audit(db, u, "ADMIN_SETUP", "USER", uid)
    await db.commit()
    token = create_access_token({"sub": str(uid), "role": "ADMIN", "email": email})
    return {"access_token": token, "role": "ADMIN", "email": email, "full_name": body.full_name.strip()}


@router.get("/me")
async def me(u: dict = Depends(approver)):
    return {"email": u["email"], "full_name": u["full_name"], "role": u["role"]}


# ------------------------------------------------------------------ monitor + live data-flow diagram

DFD_EDGES = [
    # id, from, to, label, sql returning (count, amount, last_at) over the window :a
    ("farm_intake", "FARMERS", "P1", "cherry & parchment",
     "SELECT COUNT(*), SUM(net_weight_kg), MAX(intake_timestamp) FROM intake_lots WHERE assigned_grade <> 'BULK' AND intake_timestamp >= :a", "kg"),
    ("intake_lots", "P1", "D2", "intake lots",
     "SELECT COUNT(*), SUM(net_weight_kg), MAX(intake_timestamp) FROM intake_lots WHERE assigned_grade <> 'BULK' AND intake_timestamp >= :a", "kg"),
    ("suppliers_new", "P1", "D1", "new farmers",
     "SELECT COUNT(*), NULL, MAX(created_at) FROM suppliers WHERE created_at >= :a", None),
    ("trader_buy", "TRADERS", "P2", "parchment & green",
     "SELECT COUNT(*), SUM(net_kg), MAX(received_at) FROM purchase_receipts WHERE received_at >= :a", "kg"),
    ("grn_lots", "P2", "D2", "receipts",
     "SELECT COUNT(*), SUM(net_kg), MAX(received_at) FROM purchase_receipts WHERE received_at >= :a", "kg"),
    ("due", "D2", "P3", "amount due",
     "SELECT COUNT(*), SUM(total_payout_npr), MAX(intake_timestamp) FROM intake_lots WHERE intake_timestamp >= :a", "npr"),
    ("paid", "P3", "FARMERS", "cash · eSewa · bank",
     "SELECT COUNT(*), SUM(amount_npr), MAX(paid_at) FROM farmer_payments WHERE voided_at IS NULL AND method <> 'ADVANCE' AND paid_at >= :a", "npr"),
    ("ledger", "P3", "D3", "payments ledger",
     "SELECT COUNT(*), SUM(amount_npr), MAX(paid_at) FROM farmer_payments WHERE paid_at >= :a", "npr"),
    ("to_send", "D2", "P4", "lots on trucks",
     "SELECT COUNT(*), SUM(i.sent_kg), MAX(c.dispatched_at) FROM consignments c JOIN consignment_items i ON i.consignment_id = c.id WHERE c.dispatched_at >= :a", "kg"),
    ("arrived", "P4", "P5", "received",
     "SELECT COUNT(*), SUM(i.received_kg), MAX(c.received_at) FROM consignments c JOIN consignment_items i ON i.consignment_id = c.id WHERE c.received_at >= :a", "kg"),
    ("to_mill", "P5", "P6", "issued to mill",
     "SELECT COUNT(*), SUM(i.kg), MAX(r.started_at) FROM mill_runs r JOIN mill_run_inputs i ON i.run_id = r.id WHERE r.started_at >= :a", "kg"),
    ("from_mill", "P6", "P5", "green & parchment back",
     "SELECT COUNT(*), SUM(o.kg), MAX(r.finished_at) FROM mill_runs r JOIN mill_outputs o ON o.run_id = r.id WHERE o.batch_id IS NOT NULL AND r.finished_at >= :a", "kg"),
    ("to_roast", "P5", "P7", "green beans",
     "SELECT COUNT(*), SUM(green_kg), MAX(roasted_at) FROM roasts WHERE roasted_at >= :a", "kg"),
    ("roaster", "ROASTER", "P7", "live BT · ET",
     "SELECT COUNT(*), NULL, MAX(roasted_at) FROM roasts WHERE curve IS NOT NULL AND roasted_at >= :a", None),
    ("roasted", "P7", "P5", "roasted, resting",
     "SELECT COUNT(*), SUM(roasted_kg), MAX(roasted_at) FROM roasts WHERE roasted_at >= :a", "kg"),
    ("samples", "P5", "P8", "250 g samples",
     "SELECT COUNT(*), SUM(grams) / 1000.0, MAX(sent_at) FROM cupping_samples WHERE sent_at >= :a", "kg"),
    ("sheets", "GRADER", "P8", "score sheets",
     "SELECT COUNT(*), NULL, MAX(submitted_at) FROM cupping_scores WHERE submitted_at >= :a", None),
    ("released", "P8", "P5", "results",
     "SELECT COUNT(*), AVG(final_score), MAX(decided_at) FROM cupping_results WHERE decided_at >= :a", "score"),
    ("to_pack", "P5", "P9", "approved roast",
     "SELECT COUNT(*), SUM(kg_packed), MAX(packed_at) FROM pack_runs WHERE packed_at >= :a", "kg"),
    ("bags", "P9", "P10", "bags & drip boxes",
     "SELECT COUNT(*), SUM(k.units), MAX(k.created_at) FROM packs k WHERE k.created_at >= :a", "units"),
    ("movements", "P5", "D4", "stock ledger",
     "SELECT COUNT(*), NULL, MAX(at) FROM stock_movements WHERE at >= :a", None),
    ("orders", "P10", "CUSTOMERS", "orders (Sales, next)", None, None),
    ("rules_pay", "D5", "P3", "payment approvals",
     "SELECT COUNT(*), NULL, MAX(COALESCE(decided_at, requested_at)) FROM approvals WHERE kind IN ('PAYMENT','ADVANCE','RATE') AND requested_at >= :a", None),
    ("rules_store", "D5", "P5", "stock & cupping approvals",
     "SELECT COUNT(*), NULL, MAX(COALESCE(decided_at, requested_at)) FROM approvals WHERE kind NOT IN ('PAYMENT','ADVANCE','RATE') AND requested_at >= :a", None),
]


async def _one(db, sql, p):
    try:
        async with db.begin_nested():
            return (await db.execute(text(sql), p)).first()
    except Exception:
        return None


@router.get("/monitor")
async def monitor(hours: int = Query(24, ge=1, le=24 * 400), u: dict = Depends(admin), db: AsyncSession = Depends(get_db_session)):
    now = datetime.now(timezone.utc)
    a = now - timedelta(hours=hours)
    edges = []
    for eid, frm, to, label, sql, unit in DFD_EDGES:
        r = await _one(db, sql, {"a": a}) if sql else None
        last = r[2] if r else None
        if last is not None and isinstance(last, datetime) and last.tzinfo is None:
            last = last.replace(tzinfo=timezone.utc)
        edges.append({"id": eid, "from": frm, "to": to, "label": label, "unit": unit, "planned": sql is None,
                      "count": int(r[0] or 0) if r else 0, "amount": f(r[1]) if r else None,
                      "last_at": iso(last) if isinstance(last, datetime) else None,
                      "live": bool(isinstance(last, datetime) and last > now - timedelta(minutes=15))})

    k = lambda sql, p=None: _one(db, sql, p or {})
    today = (now + timedelta(hours=5, minutes=45)).replace(hour=0, minute=0, second=0, microsecond=0) - timedelta(hours=5, minutes=45)
    intake = await k("SELECT COUNT(*), COALESCE(SUM(net_weight_kg), 0) FROM intake_lots WHERE intake_timestamp >= :t", {"t": today})
    paid = await k("SELECT COALESCE(SUM(amount_npr), 0) FROM farmer_payments WHERE voided_at IS NULL AND method <> 'ADVANCE' AND paid_at >= :t", {"t": today})
    owed = await k("""SELECT COALESCE(SUM(l.total_payout_npr - COALESCE(p.paid, 0)), 0) FROM intake_lots l
                      LEFT JOIN (SELECT intake_lot_id, SUM(amount_npr) AS paid FROM farmer_payments WHERE voided_at IS NULL GROUP BY 1) p
                      ON p.intake_lot_id = l.id""")
    stock = (await db.execute(text("""
        SELECT product, SUM(kg) FROM stock_batches WHERE status = 'IN_STOCK' AND kg > 0 GROUP BY product
    """))).all()
    units = await k("SELECT COALESCE(SUM(units_left), 0) FROM packs")
    pend = (await db.execute(text("SELECT kind, COUNT(*), MIN(requested_at) FROM approvals WHERE status = 'PENDING' GROUP BY kind"))).all()
    staff = await k("SELECT COUNT(*) FILTER (WHERE is_active), COUNT(*) FROM users")

    from apps.api.src.modules.procurement.flow import work as _work
    try:
        async with db.begin_nested():
            w = await _work(db=db)
        jobs = {"open": sum(w["counts"].values()), "by_stage": w["counts"], "urgent": sum(1 for t in w["tasks"] if t["action"] and t["urgent"])}
    except Exception:
        jobs = {"open": None, "by_stage": {}, "urgent": None}

    warnings = []
    if SECRET_KEY == DEFAULT_SECRET:
        warnings.append({"level": "high", "text": "Sign-in tokens use the default secret from the code. Set JWT_SECRET_KEY in the server's .env."})
    demo = await k("""SELECT COUNT(*) FROM users WHERE is_active AND lower(email) IN
                      ('operator.wh1@ximalayacoffee.com','manager.ruru@ximalayacoffee.com','admin@ximalayacoffee.com')""")
    if demo and demo[0]:
        warnings.append({"level": "high", "text": f"{demo[0]} demo account(s) with public passwords are switched on. Switch them off in Staff."})
    old = await k("SELECT COUNT(*) FROM intake_lots WHERE lot_state = 'AT_COLLECTION' AND intake_timestamp < now() - interval '30 days'")
    if old and old[0]:
        warnings.append({"level": "medium", "text": f"{old[0]} deliveries have been at a collection point for over 30 days (old or test records?)."})
    stale = await k("SELECT COUNT(*) FROM approvals WHERE status = 'PENDING' AND requested_at < now() - interval '3 days'")
    if stale and stale[0]:
        warnings.append({"level": "medium", "text": f"{stale[0]} approval(s) have waited more than 3 days."})

    feed = (await db.execute(text("""
        SELECT * FROM (
          SELECT intake_timestamp AS at, 'intake' AS kind, master_lot_code AS code,
                 'Bought ' || net_weight_kg::text || ' kg ' || replace(lower(raw_variety), '_', ' ') AS text FROM intake_lots
          UNION ALL SELECT paid_at, 'payment', COALESCE(reference, kind),
                 initcap(lower(kind)) || ' रु ' || amount_npr::text || ' by ' || lower(method) FROM farmer_payments WHERE voided_at IS NULL
          UNION ALL SELECT dispatched_at, 'transfer', code, 'Truck sent' FROM consignments
          UNION ALL SELECT received_at, 'transfer', code, 'Truck received' FROM consignments WHERE received_at IS NOT NULL
          UNION ALL SELECT started_at, 'mill', code, initcap(lower(kind)) || ' run started, ' || input_kg::text || ' kg' FROM mill_runs
          UNION ALL SELECT finished_at, 'mill', code, 'Run finished, yield ' || yield_pct::text || ' %' FROM mill_runs WHERE finished_at IS NOT NULL
          UNION ALL SELECT roasted_at, 'roast', code, 'Roasted ' || green_kg::text || ' → ' || roasted_kg::text || ' kg' FROM roasts
          UNION ALL SELECT sent_at, 'cupping', code, grams::text || ' g sample sent' FROM cupping_samples
          UNION ALL SELECT packed_at, 'pack', code, 'Packed ' || kg_packed::text || ' kg' FROM pack_runs
          UNION ALL SELECT requested_at, 'approval', code, title FROM approvals
          UNION ALL SELECT decided_at, 'approval', code, initcap(lower(status)) || ': ' || title FROM approvals WHERE decided_at IS NOT NULL
          UNION ALL SELECT created_at, 'admin', COALESCE(resource_id, ''), action || ' · ' || COALESCE(user_email, '') FROM audit_logs
        ) x WHERE at IS NOT NULL ORDER BY at DESC LIMIT 40
    """))).mappings().all()

    return {
        "as_of": iso(now), "hours": hours, "edges": edges,
        "kpis": {
            "intake_today": {"count": int(intake[0]) if intake else 0, "kg": f(intake[1]) if intake else 0},
            "paid_today": f(paid[0]) if paid else 0, "owed": f(owed[0]) if owed else 0,
            "stock": {r[0]: f(r[1]) for r in stock}, "packed_units": int(units[0]) if units else 0,
            "jobs": jobs, "approvals": {r[0]: {"count": r[1], "oldest": iso(r[2])} for r in pend},
            "approvals_total": sum(r[1] for r in pend), "staff": {"active": staff[0], "total": staff[1]} if staff else None,
        },
        "warnings": warnings,
        "feed": [{"at": iso(r["at"]), "kind": r["kind"], "code": r["code"], "text": r["text"]} for r in feed],
    }


# ------------------------------------------------------------------ approvals

@router.get("/approvals")
async def approvals(status: Literal["PENDING", "DONE", "ALL"] = "PENDING", u: dict = Depends(approver), db: AsyncSession = Depends(get_db_session)):
    where = {"PENDING": "status = 'PENDING'", "DONE": "status <> 'PENDING'", "ALL": "true"}[status]
    rows = (await db.execute(text(f"""
        SELECT code, kind, mode, status, ref_code, title, detail, amount, payload, requested_by, requested_at,
               decided_by, decided_at, decision_note, result
        FROM approvals WHERE {where} ORDER BY (status = 'PENDING') DESC, requested_at DESC LIMIT 300
    """))).mappings().all()
    return [{**dict(r), "amount": f(r["amount"]), "requested_at": iso(r["requested_at"]), "decided_at": iso(r["decided_at"])} for r in rows]


class DecideIn(BaseModel):
    decision: Literal["APPROVE", "REJECT"]
    note: Optional[str] = Field(default=None, max_length=300)
    corrected_rate: Optional[Decimal] = Field(default=None, gt=0, max_digits=10, decimal_places=2)


@router.post("/approvals/{code}/decide")
async def decide(code: str, body: DecideIn, u: dict = Depends(approver), db: AsyncSession = Depends(get_db_session)):
    a = (await db.execute(text("SELECT * FROM approvals WHERE code = :c FOR UPDATE"), {"c": code})).mappings().first()
    if not a:
        raise HTTPException(status_code=404, detail="Approval not found.")
    if a["status"] != "PENDING":
        raise HTTPException(status_code=409, detail=f"Already {a['status'].lower()}.")
    if body.decision == "REJECT" and not (body.note or "").strip():
        raise HTTPException(status_code=422, detail="Say why it is rejected.")
    p = a["payload"] if isinstance(a["payload"], dict) else json.loads(a["payload"] or "{}")
    status = "APPROVED" if body.decision == "APPROVE" else "REJECTED"
    who = u["full_name"] or u["email"]
    await db.execute(text("""
        UPDATE approvals SET status = :s, decided_by = :by, decided_at = now(), decision_note = :n WHERE id = :id
    """), {"s": status, "by": who, "n": body.note, "id": a["id"]})
    result: dict = {}
    kind = a["kind"]
    if body.decision == "APPROVE":
        if kind == "RATE" and body.corrected_rate is not None:
            lot = (await db.execute(text("""
                SELECT l.id, l.net_weight_kg, COALESCE((SELECT SUM(amount_npr) FROM farmer_payments x WHERE x.intake_lot_id = l.id AND x.voided_at IS NULL), 0) AS paid
                FROM intake_lots l WHERE l.master_lot_code = :c FOR UPDATE
            """), {"c": a["ref_code"]})).mappings().first()
            if not lot:
                raise HTTPException(status_code=404, detail="The lot is gone.")
            if lot["paid"] > 0:
                raise HTTPException(status_code=409, detail="Part of this lot is already paid; correct the rate after voiding the payment.")
            total = (lot["net_weight_kg"] * body.corrected_rate).quantize(Decimal("0.01"))
            await db.execute(text("UPDATE intake_lots SET rate_per_kg_npr = :r WHERE id = :id"), {"r": body.corrected_rate, "id": lot["id"]})
            await db.execute(text("UPDATE purchase_receipts SET rate_npr = :r WHERE intake_lot_id = :id"), {"r": body.corrected_rate, "id": lot["id"]})
            result = {"rate": float(body.corrected_rate), "total": float(total)}
        elif kind in ("PAYMENT", "ADVANCE"):
            from apps.api.src.modules.procurement.payments import PaymentCreate, pay_now
            await audit(db, u, f"APPROVE_{kind}", "APPROVAL", code, p)
            result = await pay_now(PaymentCreate(**p), db)          # commits
            await db.execute(text("UPDATE approvals SET result = CAST(:r AS jsonb) WHERE id = :id"), {"r": json.dumps(result, default=str), "id": a["id"]})
            await db.commit()
            return {"code": code, "status": status, "result": result}
        elif kind == "STOCK_ADJUST":
            from apps.api.src.modules.procurement.store import Adjust, adjust_now
            await audit(db, u, "APPROVE_STOCK_ADJUST", "APPROVAL", code, p)
            result = await adjust_now(p["code"], Adjust(**p["body"]), db)   # commits
            await db.execute(text("UPDATE approvals SET result = CAST(:r AS jsonb) WHERE id = :id"), {"r": json.dumps(result, default=str), "id": a["id"]})
            await db.commit()
            return {"code": code, "status": status, "result": result}
        elif kind == "STOCK_COUNT":
            from apps.api.src.modules.procurement.store import lock_batch, log
            b = await lock_batch(db, p["batch_code"])
            if abs(float(b["kg"]) - float(p["book_kg"])) > 0.0005:
                raise HTTPException(status_code=409, detail=f"{p['batch_code']} has changed since it was counted ({float(b['kg']):g} kg now). Count it again.")
            counted = Decimal(str(p["counted_kg"]))
            await db.execute(text("""
                UPDATE stock_batches SET kg = :kg, bag_count = COALESCE(CAST(:bags AS int), bag_count),
                       status = CASE WHEN CAST(:kg AS numeric) = 0 THEN 'USED' ELSE status END WHERE id = :id
            """), {"kg": counted, "bags": p.get("bag_count"), "id": b["id"]})
            await log(db, batch_id=b["id"], kind="STOCK_COUNT", kg_change=counted - Decimal(b["kg"]), kg_after=counted, bags=p.get("bag_count"),
                      note=f"Count approved ({code})" + (f": {p['note']}" if p.get("note") else ""), by=p.get("by"), cref=f"apr-{code}")
            result = {"kg": float(counted)}
        elif kind == "CUPPING":
            await db.execute(text("UPDATE stock_batches SET cup_score = :f, cup_notes = :n, cup_approved = :a WHERE id = CAST(:b AS uuid)"),
                             {"f": p["score"], "n": p.get("notes") or [], "a": bool(p.get("approved")), "b": p["batch_id"]})
            result = {"released_for_packing": bool(p.get("approved"))}
    elif kind == "CUPPING":
        # rejected by the admin: the batch is not released for packing
        await db.execute(text("UPDATE stock_batches SET cup_score = :f, cup_notes = :n, cup_approved = false WHERE id = CAST(:b AS uuid)"),
                         {"f": p["score"], "n": p.get("notes") or [], "b": p["batch_id"]})
        result = {"released_for_packing": False}
    await db.execute(text("UPDATE approvals SET result = CAST(:r AS jsonb) WHERE id = :id"), {"r": json.dumps(result, default=str), "id": a["id"]})
    await audit(db, u, f"{body.decision}_{kind}", "APPROVAL", code, {"note": body.note, **result})
    await db.commit()
    return {"code": code, "status": status, "result": result}


class SignOffIn(DecideIn):
    email: str = Field(min_length=3, max_length=200)
    password: str = Field(min_length=1, max_length=200)


@router.post("/approvals/{code}/sign-off")
async def sign_off(code: str, body: SignOffIn, request: Request, db: AsyncSession = Depends(get_db_session)):
    """A manager signs on the operator's screen: their own email and password decide this one approval.
    Nothing is kept on the device. Five wrong passwords in 15 minutes lock that email for a while."""
    email = body.email.strip().lower()
    fails = (await db.execute(text("""
        SELECT COUNT(*) FROM audit_logs WHERE action = 'SIGNOFF_FAILED' AND user_email = :e AND created_at > now() - interval '15 minutes'
    """), {"e": email})).scalar() or 0
    if fails >= 5:
        raise HTTPException(status_code=429, detail="Too many wrong passwords. Wait 15 minutes, or approve in the Admin panel.")
    u = (await db.execute(text("SELECT id, email, full_name, role::text AS role, is_active, hashed_password FROM users WHERE LOWER(email) = :e"),
                          {"e": email})).mappings().first()
    if not u or not u["is_active"] or not verify_password(body.password, u["hashed_password"]):
        await db.execute(text("""
            INSERT INTO audit_logs (user_email, action, resource_type, resource_id, ip_address, payload)
            VALUES (:e, 'SIGNOFF_FAILED', 'APPROVAL', :c, :ip, '{}'::jsonb)
        """), {"e": email, "c": code, "ip": request.client.host if request.client else None})
        await db.commit()
        raise HTTPException(status_code=401, detail="That email and password do not match a manager's account.")
    if u["role"] not in ("ADMIN", "MANAGER"):
        raise HTTPException(status_code=403, detail="Only a manager or admin can sign this off.")
    a = (await db.execute(text("SELECT requested_by FROM approvals WHERE code = :c"), {"c": code})).mappings().first()
    who = {(u["full_name"] or "").strip().lower(), u["email"].lower()}
    if a and (a["requested_by"] or "").strip().lower() in who:
        raise HTTPException(status_code=403, detail="You asked for this yourself: another manager has to sign it off.")
    await audit(db, dict(u), "SIGNOFF_ON_SCREEN", "APPROVAL", code, {"decision": body.decision})
    return await decide(code, DecideIn(decision=body.decision, note=body.note, corrected_rate=body.corrected_rate), dict(u), db)


# ------------------------------------------------------------------ staff

@router.get("/users")
async def users(u: dict = Depends(admin), db: AsyncSession = Depends(get_db_session)):
    rows = (await db.execute(text("""
        SELECT x.id, x.email, x.full_name, x.role::text AS role, x.is_active, x.last_login_at, x.created_at, x.phone, x.note,
               x.location_id, l.name AS location
        FROM users x LEFT JOIN stock_locations l ON l.id = x.location_id
        ORDER BY x.is_active DESC, array_position(ARRAY['ADMIN','MANAGER','OPERATOR'], x.role::text), x.full_name
    """))).mappings().all()
    return [{**dict(r), "id": str(r["id"]), "location_id": str(r["location_id"]) if r["location_id"] else None,
             "last_login_at": iso(r["last_login_at"]), "created_at": iso(r["created_at"])} for r in rows]


class UserIn(BaseModel):
    email: str = Field(..., min_length=5, max_length=255, pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
    full_name: str = Field(..., min_length=2, max_length=128)
    role: Literal["OPERATOR", "MANAGER", "ADMIN"] = "OPERATOR"
    phone: Optional[str] = Field(default=None, max_length=16)
    location_id: Optional[UUID] = None
    password: Optional[str] = Field(default=None, min_length=8, max_length=72)
    is_active: bool = True
    note: Optional[str] = Field(default=None, max_length=200)


async def _admins_left(db, excluding) -> int:
    return (await db.execute(text("SELECT COUNT(*) FROM users WHERE role::text = 'ADMIN' AND is_active AND id <> CAST(:i AS uuid)"),
                             {"i": str(excluding)})).scalar()


@router.post("/users", status_code=201)
async def add_user(body: UserIn, u: dict = Depends(admin), db: AsyncSession = Depends(get_db_session)):
    if not body.password:
        raise HTTPException(status_code=422, detail="Give a starting password (at least 8 characters).")
    email = body.email.strip().lower()
    if (await db.execute(text("SELECT 1 FROM users WHERE lower(email) = :e"), {"e": email})).scalar():
        raise HTTPException(status_code=409, detail="Someone already uses this email.")
    uid = (await db.execute(text("""
        INSERT INTO users (email, hashed_password, full_name, role, is_active, phone, location_id, note)
        VALUES (:e, :h, :n, :r, :a, :ph, :loc, :note) RETURNING id
    """), {"e": email, "h": hash_password(body.password), "n": body.full_name.strip(), "r": body.role, "a": body.is_active,
           "ph": body.phone, "loc": body.location_id, "note": body.note})).scalar()
    await audit(db, u, "ADD_USER", "USER", uid, {"email": email, "role": body.role})
    await db.commit()
    return {"id": str(uid)}


@router.put("/users/{uid}")
async def edit_user(uid: UUID, body: UserIn, u: dict = Depends(admin), db: AsyncSession = Depends(get_db_session)):
    cur = (await db.execute(text("SELECT id, role::text AS role, is_active FROM users WHERE id = :i"), {"i": uid})).mappings().first()
    if not cur:
        raise HTTPException(status_code=404, detail="Not found.")
    if cur["role"] == "ADMIN" and (body.role != "ADMIN" or not body.is_active) and not await _admins_left(db, uid):
        raise HTTPException(status_code=409, detail="This is the last admin: make someone else admin first.")
    email = body.email.strip().lower()
    if (await db.execute(text("SELECT 1 FROM users WHERE lower(email) = :e AND id <> :i"), {"e": email, "i": uid})).scalar():
        raise HTTPException(status_code=409, detail="Someone else uses this email.")
    await db.execute(text("""
        UPDATE users SET email = :e, full_name = :n, role = :r, is_active = :a, phone = :ph, location_id = :loc, note = :note WHERE id = :i
    """), {"e": email, "n": body.full_name.strip(), "r": body.role, "a": body.is_active, "ph": body.phone, "loc": body.location_id,
           "note": body.note, "i": uid})
    if body.password:
        await db.execute(text("UPDATE users SET hashed_password = :h WHERE id = :i"), {"h": hash_password(body.password), "i": uid})
    await audit(db, u, "EDIT_USER", "USER", uid, {"role": body.role, "active": body.is_active, "password_reset": bool(body.password)})
    await db.commit()
    return {"id": str(uid)}


# ------------------------------------------------------------------ places

@router.get("/places")
async def places(u: dict = Depends(admin), db: AsyncSession = Depends(get_db_session)):
    rows = (await db.execute(text("""
        SELECT l.id, l.name, l.kind, l.district, l.active,
               (SELECT COUNT(*) FROM users x WHERE x.location_id = l.id AND x.is_active) AS staff,
               (SELECT COALESCE(SUM(kg), 0) FROM stock_batches b WHERE b.location_id = l.id AND b.status = 'IN_STOCK') AS stock_kg,
               (SELECT COUNT(*) FROM intake_lots i WHERE i.current_location_id = l.id AND i.lot_state = 'AT_COLLECTION') AS waiting,
               (SELECT COUNT(*) FROM store_positions p WHERE p.location_id = l.id AND p.active) AS positions
        FROM stock_locations l
        ORDER BY array_position(ARRAY['COLLECTION_POINT','WET_MILL','STORE','DRY_MILL'], l.kind::text), l.name
    """))).mappings().all()
    return [{**dict(r), "id": str(r["id"]), "stock_kg": f(r["stock_kg"])} for r in rows]


class PlaceIn(BaseModel):
    name: str = Field(..., min_length=2, max_length=80)
    kind: Literal["COLLECTION_POINT", "WET_MILL", "STORE", "DRY_MILL"]
    district: Optional[str] = Field(default=None, max_length=64)
    active: bool = True


@router.post("/places", status_code=201)
async def add_place(body: PlaceIn, u: dict = Depends(admin), db: AsyncSession = Depends(get_db_session)):
    if (await db.execute(text("SELECT 1 FROM stock_locations WHERE lower(name) = lower(:n)"), {"n": body.name.strip()})).scalar():
        raise HTTPException(status_code=409, detail="A place with this name exists.")
    pid = (await db.execute(text("INSERT INTO stock_locations (name, kind, district, active) VALUES (:n, :k, :d, :a) RETURNING id"),
                            {"n": body.name.strip(), "k": body.kind, "d": body.district, "a": body.active})).scalar()
    await audit(db, u, "ADD_PLACE", "PLACE", pid, body.model_dump())
    await db.commit()
    return {"id": str(pid)}


@router.put("/places/{pid}")
async def edit_place(pid: UUID, body: PlaceIn, u: dict = Depends(admin), db: AsyncSession = Depends(get_db_session)):
    if not body.active:
        busy = (await db.execute(text("""
            SELECT (SELECT COUNT(*) FROM stock_batches WHERE location_id = :i AND status = 'IN_STOCK' AND kg > 0)
                 + (SELECT COUNT(*) FROM intake_lots WHERE current_location_id = :i AND lot_state = 'AT_COLLECTION')
        """), {"i": pid})).scalar()
        if busy:
            raise HTTPException(status_code=409, detail="Coffee is still kept here: move it before switching the place off.")
    await db.execute(text("UPDATE stock_locations SET name = :n, kind = :k, district = :d, active = :a WHERE id = :i"),
                     {"n": body.name.strip(), "k": body.kind, "d": body.district, "a": body.active, "i": pid})
    await audit(db, u, "EDIT_PLACE", "PLACE", pid, body.model_dump())
    await db.commit()
    return {"id": str(pid)}


# ------------------------------------------------------------------ settings: rules, formulas, limits, prices

SETTING_KEYS = ("limits", "grade_rules", "tax", "yields", "roast_loss", "approvals", "process")


def _check(key: str, v: Any):
    def num(x, lo, hi, name):
        if not isinstance(x, (int, float)) or isinstance(x, bool) or not (lo <= x <= hi):
            raise HTTPException(status_code=422, detail=f"{name} must be a number between {lo} and {hi}.")
    if not isinstance(v, dict):
        raise HTTPException(status_code=422, detail="Settings must be a set of named values.")
    if key == "limits":
        num(v.get("mill_max_moisture"), 8, 14, "Moisture limit for milling")
        num(v.get("min_readings"), 1, 10, "Moisture readings")
        num(v.get("roaster_capacity_kg"), 0.1, 500, "Roaster capacity")
        num(v.get("roaster_max_charge_kg"), v.get("roaster_capacity_kg", 0), 600, "Most green per roast")
        num(v.get("rest_days"), 0, 30, "Rest days")
        num(v.get("shelf_days_whole"), 7, 730, "Best before, whole bean")
        num(v.get("shelf_days_ground"), 7, 730, "Best before, ground")
    elif key == "grade_rules":
        num(v.get("a_premium_npr"), 0, 200, "Grade A premium")
        num(v.get("b_factor"), 0.3, 1.0, "Grade B share")
        num(v.get("c_factor"), 0.1, 1.0, "Grade C share")
    elif key == "tax":
        num(v.get("vat_pct"), 0, 40, "VAT")
    elif key == "roast_loss":
        for lvl in DEFAULTS["roast_loss"]:
            num(v.get(lvl), 5, 30, f"Roast loss for {lvl.lower()}")
    elif key == "yields":
        for k2, split in v.items():
            if k2 not in DEFAULTS["yields"]:
                raise HTTPException(status_code=422, detail=f"Unknown process {k2}.")
            total = 0
            for g, share in split.items():
                if g not in DEFAULTS["yields"][k2]:
                    raise HTTPException(status_code=422, detail=f"{k2}: {g} is not an output any more (screens 17, 16, 15 only).")
                num(share, 0, 1, f"{k2} {g}")
                total += share
            if total > 1.0001:
                raise HTTPException(status_code=422, detail=f"{k2}: the shares add up to more than 100 %.")
    elif key == "approvals":
        for n_, lo, hi in (("payment_limit_npr", 0, 10_000_000), ("advance_limit_npr", 0, 10_000_000), ("stock_adjust_kg", 0, 10000),
                           ("transfer_loss_pct", 0, 50), ("yield_tolerance_pts", 0, 100), ("roast_loss_tolerance_pts", 0, 50)):
            num(v.get(n_), lo, hi, n_.replace("_", " "))
        for b in ("rate_outside_board", "cupping_needs_admin"):
            if not isinstance(v.get(b), bool):
                raise HTTPException(status_code=422, detail=f"{b.replace('_', ' ')} must be on or off.")
    elif key == "process":
        r = v.get("routing", {})
        if set(r) != {"RED_CHERRY", "DRY_CHERRY", "PARCHMENT"} or any(x not in ("WET", "DRY") for x in r.values()):
            raise HTTPException(status_code=422, detail="Each raw product goes to wet processing or dry milling.")
        if r.get("PARCHMENT") != "DRY":
            raise HTTPException(status_code=422, detail="Parchment can only be hulled (dry milling).")
        m = v.get("wet_methods", [])
        if not m or any(x not in ("WASHED", "NATURAL", "HONEY", "ANAEROBIC") for x in m):
            raise HTTPException(status_code=422, detail="Keep at least one wet process switched on.")


@router.get("/settings")
async def get_settings(u: dict = Depends(admin), db: AsyncSession = Depends(get_db_session)):
    meta = {r[0]: {"updated_by": r[1], "updated_at": iso(r[2])} for r in (await db.execute(text(
        "SELECT key, updated_by, updated_at FROM app_settings WHERE key = ANY(:k)"), {"k": list(SETTING_KEYS)})).all()}
    out = {k: {"value": await setting(db, k), "default": DEFAULTS[k], **meta.get(k, {})} for k in SETTING_KEYS}
    # what actually happened, next to the formulas
    out["history"] = {
        "roast_loss": {r[0]: round(f(r[1]), 2) for r in (await db.execute(text(
            "SELECT level, AVG(loss_pct) FROM roasts WHERE level IS NOT NULL GROUP BY level"))).all()},
        "yield": {f"{r[0]}:{r[1] if r[0] == 'DRY' else (r[2] or 'WASHED')}": round(f(r[3]), 1) for r in (await db.execute(text(
            "SELECT kind, product_in, method, AVG(yield_pct) FROM mill_runs WHERE status = 'DONE' GROUP BY 1, 2, 3"))).all()},
    }
    out["skus"] = [{**dict(r), "grams": f(r["grams"]), "price_npr": f(r["price_npr"])} for r in (await db.execute(text(
        "SELECT code, name, grams, kind, active, price_npr FROM pack_skus ORDER BY sort"))).mappings().all()]
    return out


class SettingIn(BaseModel):
    value: Any


@router.put("/settings/{key}")
async def put_setting(key: str, body: SettingIn, u: dict = Depends(admin), db: AsyncSession = Depends(get_db_session)):
    if key not in SETTING_KEYS:
        raise HTTPException(status_code=404, detail="Unknown setting.")
    merged = {**DEFAULTS[key], **body.value} if isinstance(body.value, dict) and key != "yields" else body.value
    _check(key, merged)
    before = await setting(db, key)
    await save_setting(db, key, merged, u["email"])
    await audit(db, u, "EDIT_SETTING", "SETTING", key, {"before": before, "after": merged})
    await db.commit()
    return {"key": key, "value": await setting(db, key)}


class SkuIn(BaseModel):
    price_npr: Optional[Decimal] = Field(default=None, ge=0, max_digits=10, decimal_places=2)
    active: bool = True


@router.put("/skus/{code}")
async def put_sku(code: str, body: SkuIn, u: dict = Depends(admin), db: AsyncSession = Depends(get_db_session)):
    n = (await db.execute(text("UPDATE pack_skus SET price_npr = :p, active = :a WHERE code = :c"),
                          {"p": body.price_npr, "a": body.active, "c": code})).rowcount
    if not n:
        raise HTTPException(status_code=404, detail="Unknown pack size.")
    await audit(db, u, "EDIT_PACK_PRICE", "PACK_SKU", code, {"price": f(body.price_npr), "active": body.active})
    await db.commit()
    return {"code": code}


# ------------------------------------------------------------------ record edits

@router.get("/records")
async def records(q: str = Query(..., min_length=2, max_length=60), u: dict = Depends(admin), db: AsyncSession = Depends(get_db_session)):
    like = f"%{q.strip()}%"
    lots = (await db.execute(text("""
        SELECT l.master_lot_code AS code, l.raw_variety, l.net_weight_kg, l.rate_per_kg_npr, l.total_payout_npr, l.assigned_grade,
               l.intake_timestamp, s.full_name,
               COALESCE((SELECT SUM(amount_npr) FROM farmer_payments p WHERE p.intake_lot_id = l.id AND p.voided_at IS NULL), 0) AS paid
        FROM intake_lots l JOIN suppliers s ON s.id = l.supplier_id
        WHERE l.master_lot_code ILIKE :q OR s.full_name ILIKE :q ORDER BY l.intake_timestamp DESC LIMIT 30
    """), {"q": like})).mappings().all()
    batches = (await db.execute(text("""
        SELECT code, product, kg, grade, process_method, status, created_at FROM stock_batches WHERE code ILIKE :q ORDER BY created_at DESC LIMIT 30
    """), {"q": like})).mappings().all()
    return {
        "lots": [{"code": r["code"], "product": r["raw_variety"], "kg": f(r["net_weight_kg"]), "rate": f(r["rate_per_kg_npr"]),
                  "total": f(r["total_payout_npr"]), "grade": r["assigned_grade"], "at": iso(r["intake_timestamp"]),
                  "farmer": r["full_name"], "paid": f(r["paid"])} for r in lots],
        "batches": [{"code": r["code"], "product": r["product"], "kg": f(r["kg"]), "grade": r["grade"], "process_method": r["process_method"],
                     "status": r["status"], "at": iso(r["created_at"])} for r in batches],
    }


class LotEdit(BaseModel):
    rate: Optional[Decimal] = Field(default=None, gt=0, max_digits=10, decimal_places=2)
    grade: Optional[Literal["GRADE_A", "GRADE_B", "GRADE_C", "UNGRADED", "BULK"]] = None
    reason: str = Field(..., min_length=3, max_length=200)


@router.put("/lots/{code}")
async def edit_lot(code: str, body: LotEdit, u: dict = Depends(admin), db: AsyncSession = Depends(get_db_session)):
    l = (await db.execute(text("""
        SELECT l.id, l.net_weight_kg, l.rate_per_kg_npr, l.assigned_grade,
               COALESCE((SELECT SUM(amount_npr) FROM farmer_payments p WHERE p.intake_lot_id = l.id AND p.voided_at IS NULL), 0) AS paid
        FROM intake_lots l WHERE l.master_lot_code = :c FOR UPDATE
    """), {"c": code})).mappings().first()
    if not l:
        raise HTTPException(status_code=404, detail="Lot not found.")
    if body.rate is not None and l["paid"] > 0:
        raise HTTPException(status_code=409, detail="This lot is already (partly) paid: void the payment in Farmer payments first.")
    rate = body.rate or l["rate_per_kg_npr"]
    total = (l["net_weight_kg"] * rate).quantize(Decimal("0.01"))
    await db.execute(text("UPDATE intake_lots SET rate_per_kg_npr = :r, assigned_grade = COALESCE(:g, assigned_grade) WHERE id = :i"),
                     {"r": rate, "g": body.grade, "i": l["id"]})
    await audit(db, u, "EDIT_LOT", "INTAKE_LOT", code, {"reason": body.reason, "rate": [f(l["rate_per_kg_npr"]), f(rate)],
                                                       "grade": [l["assigned_grade"], body.grade or l["assigned_grade"]]})
    await db.commit()
    return {"code": code, "rate": float(rate), "total": float(total)}


class BatchEdit(BaseModel):
    grade: Optional[str] = Field(default=None, max_length=16)
    process_method: Optional[Literal["WASHED", "NATURAL", "HONEY", "ANAEROBIC"]] = None
    reason: str = Field(..., min_length=3, max_length=200)


@router.put("/batches/{code}")
async def edit_batch(code: str, body: BatchEdit, u: dict = Depends(admin), db: AsyncSession = Depends(get_db_session)):
    b = (await db.execute(text("SELECT id, grade, process_method FROM stock_batches WHERE code = :c"), {"c": code})).mappings().first()
    if not b:
        raise HTTPException(status_code=404, detail="Batch not found.")
    await db.execute(text("UPDATE stock_batches SET grade = COALESCE(:g, grade), process_method = COALESCE(:m, process_method) WHERE id = :i"),
                     {"g": body.grade, "m": body.process_method, "i": b["id"]})
    await audit(db, u, "EDIT_BATCH", "STOCK_BATCH", code, {"reason": body.reason, "grade": [b["grade"], body.grade],
                                                          "process_method": [b["process_method"], body.process_method]})
    await db.commit()
    return {"code": code}


@router.get("/audit")
async def audit_log(limit: int = Query(100, ge=1, le=500), u: dict = Depends(admin), db: AsyncSession = Depends(get_db_session)):
    rows = (await db.execute(text("""
        SELECT created_at, user_email, role, action, resource_type, resource_id, payload FROM audit_logs ORDER BY created_at DESC LIMIT :l
    """), {"l": limit})).mappings().all()
    return [{**dict(r), "created_at": iso(r["created_at"])} for r in rows]


# ------------------------------------------------------------------ data: backups, clearing, restoring

# Cleared by "Clear all data" (everything except settings), parents first: the order restores use
CLEAR_TABLES = [
    "suppliers", "farm_plots", "intake_lots", "farmer_payments", "consignments", "consignment_items",
    "mill_runs", "roasts", "stock_batches", "stock_batch_sources", "stock_movements", "mill_run_inputs", "mill_checks",
    "mill_outputs", "roast_inputs", "cupping_samples", "cupping_sessions", "cupping_session_samples", "cupping_scores",
    "cupping_results", "pack_runs", "packs", "material_moves", "purchase_orders", "purchase_receipts", "approvals",
]
KEPT = ["users", "audit_logs", "app_settings", "stock_locations", "store_positions", "price_board", "pack_skus",
        "sku_materials", "packing_materials (definitions kept, stock counts emptied)", "roaster_link", "operating_entities"]


async def _existing(db, names) -> List[str]:
    have = {r[0] for r in (await db.execute(text("SELECT tablename FROM pg_tables WHERE schemaname = 'public'"))).all()}
    return [n for n in names if n in have]


async def _cascade_extra(db, base: List[str]) -> List[str]:
    """Other tables that point at the cleared ones (older modules): they would be emptied too."""
    rows = (await db.execute(text("""
        SELECT DISTINCT c.conrelid::regclass::text, c.confrelid::regclass::text FROM pg_constraint c WHERE c.contype = 'f'
    """))).all()
    out, todo = set(base), list(base)
    while todo:
        t = todo.pop()
        for child, parent in rows:
            if parent == t and child not in out:
                out.add(child)
                todo.append(child)
    return [t for t in out if t not in base]


async def _backup(db, label: str, by: str) -> dict:
    tables = await _existing(db, CLEAR_TABLES)
    tables += await _cascade_extra(db, tables)
    tables += await _existing(db, ["packing_materials"])
    data, counts = {}, {}
    for t in tables:
        geo = [r[0] for r in (await db.execute(text("""
            SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = :t AND udt_name = 'geometry'
        """), {"t": t})).all()]
        extra = "".join(f" || jsonb_build_object('{c}', ST_AsEWKT(x.{c}))" for c in geo)
        rows = (await db.execute(text(f"SELECT COALESCE(jsonb_agg(to_jsonb(x){extra}), '[]'::jsonb) FROM {t} x"))).scalar()
        data[t] = rows if isinstance(rows, list) else json.loads(rows)
        counts[t] = len(data[t])
    bid = (await db.execute(text("""
        INSERT INTO data_backups (label, tables, row_counts, created_by) VALUES (:l, CAST(:t AS jsonb), CAST(:c AS jsonb), :by) RETURNING id
    """), {"l": label[:120], "t": json.dumps(data, default=str), "c": json.dumps(counts), "by": by})).scalar()
    return {"id": str(bid), "rows": sum(counts.values()), "tables": counts}


async def _wipe(db) -> None:
    """Empties the cleared tables with DELETE (works with plain row rights; TRUNCATE needs the table owner).
    Children first: tables from older modules that point at ours, then ours in reverse order."""
    tables = await _existing(db, CLEAR_TABLES)
    extra = await _cascade_extra(db, tables)
    todo = list(extra)
    for _ in range(len(todo) + 1):          # extra tables may point at each other: retry until all are empty
        left = []
        for t in todo:
            try:
                async with db.begin_nested():
                    await db.execute(text(f"DELETE FROM {t}"))
            except Exception:
                left.append(t)
        if not left:
            break
        todo = left
    else:
        raise HTTPException(status_code=500, detail=f"Could not empty: {', '.join(todo)}")
    if "suppliers" in tables:
        await db.execute(text("UPDATE suppliers SET member_of = NULL WHERE member_of IS NOT NULL"))
    for t in reversed(tables):
        try:
            async with db.begin_nested():
                await db.execute(text(f"DELETE FROM {t}"))
        except Exception as e:
            raise HTTPException(status_code=500, detail=f"Could not empty {t}: {str(getattr(e, 'orig', e))[:200]}")


@router.get("/data")
async def data_overview(u: dict = Depends(admin), db: AsyncSession = Depends(get_db_session)):
    tables = await _existing(db, CLEAR_TABLES)
    extra = await _cascade_extra(db, tables)
    counts = {}
    for t in tables + extra:
        counts[t] = (await db.execute(text(f"SELECT COUNT(*) FROM {t}"))).scalar()
    backups = (await db.execute(text("""
        SELECT id, label, row_counts, created_by, created_at, pg_column_size(tables) AS bytes FROM data_backups ORDER BY created_at DESC LIMIT 30
    """))).mappings().all()
    return {"clear": counts, "extra": extra, "kept": KEPT,
            "backups": [{"id": str(b["id"]), "label": b["label"], "rows": sum((b["row_counts"] or {}).values()), "by": b["created_by"],
                         "at": iso(b["created_at"]), "bytes": b["bytes"]} for b in backups]}


class BackupIn(BaseModel):
    label: str = Field("Backup from the admin panel", min_length=2, max_length=120)


@router.post("/backups", status_code=201)
async def make_backup(body: BackupIn, u: dict = Depends(admin), db: AsyncSession = Depends(get_db_session)):
    r = await _backup(db, body.label, u["email"])
    await audit(db, u, "BACKUP", "DATA", r["id"], {"rows": r["rows"]})
    await db.commit()
    return r


class DangerIn(BaseModel):
    confirm: str
    password: str = Field(..., min_length=1, max_length=72)


def _danger(body: DangerIn, u: dict, phrase: str):
    if body.confirm.strip() != phrase:
        raise HTTPException(status_code=422, detail=f'Type "{phrase}" exactly to confirm.')
    if not verify_password(body.password, u["hashed_password"]):
        raise HTTPException(status_code=403, detail="Your password is not right.")


@router.post("/clear")
async def clear(body: DangerIn, u: dict = Depends(admin), db: AsyncSession = Depends(get_db_session)):
    """Everything except settings: a backup is taken first, in the same transaction."""
    _danger(body, u, "CLEAR ALL DATA")
    bk = await _backup(db, f"Before clearing all data ({datetime.now(timezone.utc):%Y-%m-%d %H:%M} UTC)", u["email"])
    await _wipe(db)
    await db.execute(text("UPDATE packing_materials SET on_hand = NULL"))
    await audit(db, u, "CLEAR_ALL_DATA", "DATA", bk["id"], {"backup": bk["id"], "rows": bk["rows"]})
    await db.commit()
    return {"status": "cleared", "backup": bk}


@router.post("/backups/{bid}/restore")
async def restore(bid: UUID, body: DangerIn, u: dict = Depends(admin), db: AsyncSession = Depends(get_db_session)):
    """Puts a backup back: today's data is replaced (a backup of it is taken first)."""
    _danger(body, u, "RESTORE")
    row = (await db.execute(text("SELECT label, tables FROM data_backups WHERE id = :i"), {"i": bid})).first()
    if not row:
        raise HTTPException(status_code=404, detail="Backup not found.")
    data = row[1] if isinstance(row[1], dict) else json.loads(row[1])
    before = await _backup(db, f"Before restoring '{row[0]}'", u["email"])
    await _wipe(db)
    order = [t for t in CLEAR_TABLES if t in data] + [t for t in data if t not in CLEAR_TABLES and t != "packing_materials"]
    restored = {}
    for t in order:
        rows = data[t]
        if rows:
            cols = [r[0] for r in (await db.execute(text("""
                SELECT column_name FROM information_schema.columns
                WHERE table_schema = 'public' AND table_name = :t AND is_generated = 'NEVER' ORDER BY ordinal_position
            """), {"t": t})).all()]
            cl = ", ".join(f'"{c}"' for c in cols)
            await db.execute(text(f"INSERT INTO {t} ({cl}) SELECT {cl} FROM jsonb_populate_recordset(NULL::{t}, CAST(:r AS jsonb))"),
                             {"r": json.dumps(rows)})
        restored[t] = len(rows)
    for m in data.get("packing_materials", []):
        await db.execute(text("UPDATE packing_materials SET on_hand = :o WHERE code = :c"), {"o": m.get("on_hand"), "c": m.get("code")})
    await audit(db, u, "RESTORE_BACKUP", "DATA", bid, {"label": row[0], "before": before["id"]})
    await db.commit()
    return {"status": "restored", "rows": sum(restored.values()), "backup_of_today": before}
