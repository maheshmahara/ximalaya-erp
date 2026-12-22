"""Cupping (QC): roasted batch -> 250 g sample to the QC grader -> blind cupping session with his
class (each cupper scores on their phone through the session's share link) -> the grader compares
the class with his own scores and sets the final result -> packing and labels follow the result.

Form: SCA cupping form, 100 points.
  Fragrance/Aroma, Flavor, Aftertaste, Acidity, Body, Balance, Overall   6.00-10.00 in 0.25 steps
  Uniformity, Clean cup, Sweetness                                        cups out of 5, 2 points each
  Defects: taint = 2 x cups, fault = 4 x cups (subtracted)
"""
import json
import random
import secrets
import statistics
from datetime import date, datetime, timezone
from decimal import Decimal
from typing import Dict, List, Literal, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.src.core.database import get_db_session
from apps.api.src.modules.procurement.transfers import next_code

router = APIRouter(prefix="/cupping", tags=["Cupping"])

SCALE = ("fragrance", "flavor", "aftertaste", "acidity", "body", "balance", "overall")
CUPS = ("uniformity", "clean_cup", "sweetness")
ATTR_LABEL = {"fragrance": "Fragrance / aroma", "flavor": "Flavor", "aftertaste": "Aftertaste", "acidity": "Acidity",
              "body": "Body", "balance": "Balance", "uniformity": "Uniformity", "clean_cup": "Clean cup",
              "sweetness": "Sweetness", "overall": "Overall"}
USES = {"FILTER": "Filter", "ESPRESSO": "Espresso", "OMNI": "Filter & espresso", "DRIP_BAG": "Drip bags", "BLEND": "Blend"}


def grade_of(score: float) -> str:
    if score >= 90:
        return "OUTSTANDING"
    if score >= 85:
        return "EXCELLENT"
    if score >= 80:
        return "VERY_GOOD"
    return "BELOW_SPECIALTY"


class Attrs(BaseModel):
    fragrance: float = Field(..., ge=6, le=10)
    flavor: float = Field(..., ge=6, le=10)
    aftertaste: float = Field(..., ge=6, le=10)
    acidity: float = Field(..., ge=6, le=10)
    body: float = Field(..., ge=6, le=10)
    balance: float = Field(..., ge=6, le=10)
    overall: float = Field(..., ge=6, le=10)
    uniformity: int = Field(5, ge=0, le=5)
    clean_cup: int = Field(5, ge=0, le=5)
    sweetness: int = Field(5, ge=0, le=5)
    taint_cups: int = Field(0, ge=0, le=5)
    fault_cups: int = Field(0, ge=0, le=5)
    acidity_intensity: Optional[Literal["LOW", "MEDIUM", "HIGH"]] = None
    body_level: Optional[Literal["THIN", "MEDIUM", "HEAVY"]] = None


def points(a: dict) -> Dict[str, float]:
    """Each attribute in points (cups x 2), as shown on the form."""
    p = {k: float(a[k]) for k in SCALE}
    p.update({k: 2.0 * int(a[k]) for k in CUPS})
    return p


def total(a: dict) -> float:
    for k in SCALE:
        if round(float(a[k]) * 4) != float(a[k]) * 4:
            raise HTTPException(status_code=422, detail="Scores go in quarter points (e.g. 7.25, 7.50).")
    return round(sum(points(a).values()) - 2 * int(a.get("taint_cups", 0)) - 4 * int(a.get("fault_cups", 0)), 2)


# ------------------------------------------------------------------ overview

@router.get("/overview")
async def overview(db: AsyncSession = Depends(get_db_session)):
    eligible = (await db.execute(text("""
        SELECT b.code, b.kg, b.roast_level, b.grade, b.rest_until, b.created_at, r.code AS roast, r.profile, p.code AS position,
               (SELECT string_agg(DISTINCT sp.district, ', ') FROM stock_batch_sources s JOIN intake_lots il ON il.id = s.intake_lot_id
                  JOIN suppliers sp ON sp.id = il.supplier_id WHERE s.batch_id = b.id) AS districts
        FROM stock_batches b JOIN roasts r ON r.id = b.roast_id LEFT JOIN store_positions p ON p.id = b.position_id
        WHERE b.product = 'ROASTED_BEANS' AND b.status = 'IN_STOCK' AND b.kg >= 0.05
          AND NOT EXISTS (SELECT 1 FROM cupping_samples cs WHERE cs.batch_id = b.id)
        ORDER BY b.created_at
    """))).mappings().all()
    samples = (await db.execute(text("""
        SELECT cs.code, cs.grams, cs.sent_to, cs.sent_at, cs.status, b.code AS batch, b.roast_level, r.profile, r.code AS roast,
               cr.final_score, cr.grade, cr.notes, cr.recommended_use, cr.approved,
               (SELECT s.code FROM cupping_session_samples ss JOIN cupping_sessions s ON s.id = ss.session_id
                 WHERE ss.sample_id = cs.id ORDER BY s.created_at DESC LIMIT 1) AS session
        FROM cupping_samples cs JOIN stock_batches b ON b.id = cs.batch_id LEFT JOIN roasts r ON r.id = b.roast_id
        LEFT JOIN cupping_results cr ON cr.sample_id = cs.id
        ORDER BY cs.sent_at DESC LIMIT 300
    """))).mappings().all()
    sessions = (await db.execute(text("""
        SELECT s.code, s.title, s.grader_name, s.held_on, s.status, s.share_token,
               (SELECT COUNT(*) FROM cupping_session_samples ss WHERE ss.session_id = s.id) AS samples,
               (SELECT COUNT(DISTINCT cupper_name) FROM cupping_scores c WHERE c.session_id = s.id) AS cuppers
        FROM cupping_sessions s ORDER BY s.created_at DESC LIMIT 100
    """))).mappings().all()
    return {
        "eligible": [{"code": e["code"], "kg": float(e["kg"]), "level": e["roast_level"], "grade": e["grade"], "roast": e["roast"],
                      "profile": e["profile"], "position": e["position"], "districts": e["districts"],
                      "roasted_at": e["created_at"].isoformat(),
                      "rested": bool(e["rest_until"] and e["rest_until"] <= datetime.now(timezone.utc))} for e in eligible],
        "samples": [{"code": s["code"], "grams": s["grams"], "sent_to": s["sent_to"], "sent_at": s["sent_at"].isoformat(),
                     "status": s["status"], "batch": s["batch"], "level": s["roast_level"], "profile": s["profile"], "roast": s["roast"],
                     "session": s["session"], "final_score": float(s["final_score"]) if s["final_score"] is not None else None,
                     "grade": s["grade"], "notes": s["notes"] or [], "use": s["recommended_use"], "approved": s["approved"]} for s in samples],
        "sessions": [{"code": s["code"], "title": s["title"], "grader": s["grader_name"], "held_on": s["held_on"].isoformat(),
                      "status": s["status"], "samples": s["samples"], "cuppers": s["cuppers"]} for s in sessions],
        "uses": USES,
    }


# ------------------------------------------------------------------ samples

class SampleIn(BaseModel):
    client_ref: str = Field(..., min_length=8, max_length=80)
    batch_code: str
    grams: int = Field(250, ge=50, le=2000)
    sent_to: Optional[str] = Field(default=None, max_length=80)
    note: Optional[str] = Field(default=None, max_length=200)


@router.post("/samples")
async def send_sample(body: SampleIn, db: AsyncSession = Depends(get_db_session)):
    seen = (await db.execute(text("SELECT code FROM cupping_samples WHERE client_ref = :r"), {"r": body.client_ref})).scalar()
    if seen:
        return {"code": seen, "duplicate": True}
    b = (await db.execute(text("SELECT id, code, product, kg, status, position_id, location_id FROM stock_batches WHERE code = :c FOR UPDATE"),
                          {"c": body.batch_code})).mappings().first()
    if not b or b["status"] != "IN_STOCK" or b["product"] != "ROASTED_BEANS":
        raise HTTPException(status_code=422, detail=f"{body.batch_code} is not roasted coffee in the store.")
    from apps.api.src.modules.procurement.governance import require_placed
    await require_placed(db, [dict(b)])
    kg = (Decimal(body.grams) / 1000).quantize(Decimal("0.001"))
    if kg > b["kg"]:
        raise HTTPException(status_code=422, detail=f"{b['code']} has only {float(b['kg']) * 1000:g} g left.")
    code = await next_code(db, "cupping_samples", "SMP")
    await db.execute(text("""
        INSERT INTO cupping_samples (code, batch_id, grams, sent_to, note, client_ref) VALUES (:c, :b, :g, :t, :n, :r)
    """), {"c": code, "b": b["id"], "g": body.grams, "t": body.sent_to, "n": body.note, "r": body.client_ref})
    left = b["kg"] - kg
    await db.execute(text("""
        UPDATE stock_batches SET kg = :left, status = CASE WHEN CAST(:left AS numeric) <= 0 THEN 'USED' ELSE status END WHERE id = :id
    """), {"left": left, "id": b["id"]})
    await db.execute(text("""
        INSERT INTO stock_movements (batch_id, kind, kg_change, kg_after, from_position_id, note, recorded_by, client_ref)
        VALUES (:b, 'ISSUE', :chg, :after, :pos, :note, :by, :ref)
    """), {"b": b["id"], "chg": -kg, "after": left, "pos": b["position_id"],
           "note": f"{body.grams} g QC sample {code}" + (f" to {body.sent_to}" if body.sent_to else ""),
           "by": body.sent_to, "ref": f"sample-{body.client_ref}"})
    await db.commit()
    return {"code": code, "batch": b["code"], "grams": body.grams}


# ------------------------------------------------------------------ sessions

class SessionIn(BaseModel):
    title: str = Field(..., min_length=2, max_length=100)
    grader_name: str = Field(..., min_length=2, max_length=80)
    held_on: Optional[date] = None
    samples: List[str] = Field(..., min_length=1, max_length=26)


@router.post("/sessions")
async def new_session(body: SessionIn, db: AsyncSession = Depends(get_db_session)):
    rows = (await db.execute(text("SELECT id, code, status FROM cupping_samples WHERE code = ANY(:c)"), {"c": body.samples})).mappings().all()
    if len(rows) != len(set(body.samples)):
        raise HTTPException(status_code=422, detail="A sample is missing or listed twice.")
    if any(r["status"] == "FINAL" for r in rows):
        raise HTTPException(status_code=422, detail="A sample already has a final result.")
    code = await next_code(db, "cupping_sessions", "CUP")
    token = secrets.token_urlsafe(18)
    sid = (await db.execute(text("""
        INSERT INTO cupping_sessions (code, title, grader_name, held_on, share_token) VALUES (:c, :t, :g, :d, :tok) RETURNING id
    """), {"c": code, "t": body.title.strip(), "g": body.grader_name.strip(), "d": body.held_on or date.today(), "tok": token})).scalar()
    order = list(rows)
    random.SystemRandom().shuffle(order)  # blind: the letters do not follow the batch order
    for i, r in enumerate(order):
        await db.execute(text("INSERT INTO cupping_session_samples (session_id, sample_id, blind_code) VALUES (:s, :x, :b)"),
                         {"s": sid, "x": r["id"], "b": chr(65 + i)})
        await db.execute(text("UPDATE cupping_samples SET status = 'CUPPING' WHERE id = :x"), {"x": r["id"]})
    await db.commit()
    return {"code": code, "token": token}


async def _session(db, code: str = None, token: str = None):
    s = (await db.execute(text(f"SELECT * FROM cupping_sessions WHERE {'code' if code else 'share_token'} = :v"),
                          {"v": code or token})).mappings().first()
    if not s:
        raise HTTPException(status_code=404, detail="Cupping session not found.")
    return s


@router.get("/sessions/{code}")
async def session_detail(code: str, db: AsyncSession = Depends(get_db_session)):
    """The grader's view: real identities, every score, class vs grader."""
    s = await _session(db, code=code)
    smp = (await db.execute(text("""
        SELECT ss.blind_code, cs.id, cs.code, cs.grams, cs.status, b.code AS batch, b.roast_level, b.grade, r.code AS roast, r.profile,
               r.loss_pct, r.dtr_pct,
               (SELECT gb.process_method FROM roast_inputs ri JOIN stock_batches gb ON gb.id = ri.batch_id
                 WHERE ri.roast_id = r.id LIMIT 1) AS process_method,
               (SELECT string_agg(DISTINCT sp.district, ', ') FROM stock_batch_sources x JOIN intake_lots il ON il.id = x.intake_lot_id
                  JOIN suppliers sp ON sp.id = il.supplier_id WHERE x.batch_id = b.id) AS districts,
               cr.final_score, cr.grade AS final_grade, cr.notes AS final_notes, cr.recommended_use, cr.approved, cr.comment
        FROM cupping_session_samples ss JOIN cupping_samples cs ON cs.id = ss.sample_id JOIN stock_batches b ON b.id = cs.batch_id
        LEFT JOIN roasts r ON r.id = b.roast_id
        LEFT JOIN cupping_results cr ON cr.sample_id = cs.id
        WHERE ss.session_id = :s ORDER BY ss.blind_code
    """), {"s": s["id"]})).mappings().all()
    scores = (await db.execute(text("""
        SELECT sample_id, cupper_name, role, attrs, total, notes, comment, submitted_at FROM cupping_scores WHERE session_id = :s
        ORDER BY role, cupper_name
    """), {"s": s["id"]})).mappings().all()
    cuppers = sorted({x["cupper_name"] for x in scores})
    out = []
    for m in smp:
        sc = [x for x in scores if x["sample_id"] == m["id"]]
        grader = next((x for x in sc if x["role"] == "GRADER"), None)
        cls = [x for x in sc if x["role"] == "CUPPER"]
        totals = [float(x["total"]) for x in cls]
        attr = {}
        for k in (*SCALE, *CUPS):
            vals = [points(x["attrs"])[k] for x in cls]
            attr[k] = {"label": ATTR_LABEL[k], "max": 10,
                       "grader": points(grader["attrs"])[k] if grader else None,
                       "mean": round(statistics.mean(vals), 2) if vals else None,
                       "min": min(vals) if vals else None, "max_v": max(vals) if vals else None}
        notes = {}
        for x in sc:
            for n in x["notes"] or []:
                notes[n] = notes.get(n, 0) + 1
        out.append({
            "blind": m["blind_code"], "code": m["code"], "status": m["status"], "batch": m["batch"], "level": m["roast_level"],
            "grade": m["grade"], "process": m["process_method"], "roast": m["roast"], "profile": m["profile"], "districts": m["districts"],
            "loss_pct": float(m["loss_pct"]) if m["loss_pct"] is not None else None,
            "dtr_pct": float(m["dtr_pct"]) if m["dtr_pct"] is not None else None,
            "grader_total": float(grader["total"]) if grader else None,
            "class": {"n": len(totals), "mean": round(statistics.mean(totals), 2) if totals else None,
                      "sd": round(statistics.stdev(totals), 2) if len(totals) > 1 else None,
                      "min": min(totals) if totals else None, "max": max(totals) if totals else None},
            "attrs": attr,
            "notes": sorted(notes.items(), key=lambda kv: -kv[1]),
            "scores": [{"cupper": x["cupper_name"], "role": x["role"], "total": float(x["total"]), "attrs": x["attrs"],
                        "notes": x["notes"] or [], "comment": x["comment"], "at": x["submitted_at"].isoformat()} for x in sc],
            "result": {"final_score": float(m["final_score"]), "grade": m["final_grade"], "notes": m["final_notes"] or [],
                       "use": m["recommended_use"], "approved": m["approved"], "comment": m["comment"]} if m["final_score"] is not None else None,
        })
    # calibration: how far each cupper sits from the grader, on average over the samples both scored
    calib = []
    for c in cuppers:
        diffs = []
        for m in out:
            mine = next((x for x in m["scores"] if x["cupper"] == c), None)
            g = m["grader_total"]
            if mine and g is not None and mine["role"] == "CUPPER":
                diffs.append(mine["total"] - g)
        if diffs:
            calib.append({"cupper": c, "samples": len(diffs), "mean_diff": round(statistics.mean(diffs), 2),
                          "mean_abs": round(statistics.mean(abs(d) for d in diffs), 2)})
    return {"code": s["code"], "title": s["title"], "grader": s["grader_name"], "held_on": s["held_on"].isoformat(),
            "status": s["status"], "token": s["share_token"], "cuppers": cuppers, "samples": out,
            "calibration": sorted(calib, key=lambda c: c["mean_abs"]), "uses": USES}


# ------------------------------------------------------------------ the cupper's form (share link)

@router.get("/form/{token}")
async def form(token: str, db: AsyncSession = Depends(get_db_session)):
    """What a cupper sees: blind letters only, never the batch, roast or farmers."""
    s = await _session(db, token=token)
    letters = (await db.execute(text("SELECT blind_code FROM cupping_session_samples WHERE session_id = :s ORDER BY blind_code"),
                                {"s": s["id"]})).scalars().all()
    return {"title": s["title"], "grader": s["grader_name"], "held_on": s["held_on"].isoformat(), "open": s["status"] == "OPEN",
            "samples": letters, "labels": ATTR_LABEL}


class ScoreIn(BaseModel):
    blind: str = Field(..., min_length=1, max_length=4)
    attrs: Attrs
    notes: List[str] = Field(default_factory=list, max_length=20)
    comment: Optional[str] = Field(default=None, max_length=300)


class SheetIn(BaseModel):
    cupper_name: str = Field(..., min_length=2, max_length=60)
    scores: List[ScoreIn] = Field(..., min_length=1, max_length=26)


async def _save(db, s, body: SheetIn, role: str):
    if s["status"] != "OPEN":
        raise HTTPException(status_code=409, detail="This cupping session is closed.")
    name = " ".join(body.cupper_name.split())
    if role == "CUPPER" and name.lower() == s["grader_name"].strip().lower():
        raise HTTPException(status_code=422, detail="That is the grader's name. Use your own name.")
    letters = {r["blind_code"]: r["sample_id"] for r in (await db.execute(text(
        "SELECT blind_code, sample_id FROM cupping_session_samples WHERE session_id = :s"), {"s": s["id"]})).mappings().all()}
    saved = []
    for x in body.scores:
        sid = letters.get(x.blind.upper())
        if not sid:
            raise HTTPException(status_code=422, detail=f"There is no sample {x.blind} in this session.")
        a = x.attrs.model_dump()
        t = total(a)
        notes = sorted({n.strip()[:30] for n in x.notes if n.strip()})
        await db.execute(text("""
            INSERT INTO cupping_scores (session_id, sample_id, cupper_name, role, attrs, total, notes, comment)
            VALUES (:s, :x, :n, :r, CAST(:a AS jsonb), :t, :notes, :c)
            ON CONFLICT (session_id, sample_id, cupper_name) DO UPDATE SET attrs = EXCLUDED.attrs, total = EXCLUDED.total,
                notes = EXCLUDED.notes, comment = EXCLUDED.comment, role = EXCLUDED.role, submitted_at = CURRENT_TIMESTAMP
        """), {"s": s["id"], "x": sid, "n": name, "r": role, "a": json.dumps(a), "t": t, "notes": notes, "c": x.comment})
        saved.append({"blind": x.blind.upper(), "total": t})
    await db.commit()
    return {"saved": saved}


@router.post("/form/{token}")
async def submit_form(token: str, body: SheetIn, db: AsyncSession = Depends(get_db_session)):
    return await _save(db, await _session(db, token=token), body, "CUPPER")


@router.post("/sessions/{code}/scores")
async def grader_scores(code: str, body: SheetIn, role: Literal["GRADER", "CUPPER"] = "GRADER", db: AsyncSession = Depends(get_db_session)):
    """The grader's own scores, or a paper sheet from the class typed in by the grader."""
    s = await _session(db, code=code)
    if role == "GRADER":
        body.cupper_name = s["grader_name"]
    return await _save(db, s, body, role)


@router.post("/sessions/{code}/close")
async def close(code: str, db: AsyncSession = Depends(get_db_session)):
    s = await _session(db, code=code)
    await db.execute(text("UPDATE cupping_sessions SET status = 'CLOSED' WHERE id = :s"), {"s": s["id"]})
    await db.commit()
    return {"code": code, "status": "CLOSED"}


# ------------------------------------------------------------------ final result

class FinalIn(BaseModel):
    session_code: Optional[str] = None
    final_score: float = Field(..., ge=0, le=100)
    notes: List[str] = Field(default_factory=list, max_length=12)
    recommended_use: Optional[Literal["FILTER", "ESPRESSO", "OMNI", "DRIP_BAG", "BLEND"]] = None
    approved: bool = True
    comment: Optional[str] = Field(default=None, max_length=400)
    decided_by: Optional[str] = Field(default=None, max_length=80)


@router.post("/samples/{code}/final")
async def finalize(code: str, body: FinalIn, db: AsyncSession = Depends(get_db_session)):
    smp = (await db.execute(text("SELECT id, batch_id FROM cupping_samples WHERE code = :c"), {"c": code})).mappings().first()
    if not smp:
        raise HTTPException(status_code=404, detail="Sample not found.")
    sess = None
    if body.session_code:
        sess = (await db.execute(text("SELECT id FROM cupping_sessions WHERE code = :c"), {"c": body.session_code})).scalar()
    notes = sorted({n.strip()[:30] for n in body.notes if n.strip()})
    g = grade_of(body.final_score)
    await db.execute(text("""
        INSERT INTO cupping_results (sample_id, session_id, final_score, grade, notes, recommended_use, approved, comment, decided_by)
        VALUES (:s, :sess, :f, :g, :n, :u, :a, :c, :by)
        ON CONFLICT (sample_id) DO UPDATE SET session_id = EXCLUDED.session_id, final_score = EXCLUDED.final_score, grade = EXCLUDED.grade,
            notes = EXCLUDED.notes, recommended_use = EXCLUDED.recommended_use, approved = EXCLUDED.approved,
            comment = EXCLUDED.comment, decided_by = EXCLUDED.decided_by, decided_at = CURRENT_TIMESTAMP
    """), {"s": smp["id"], "sess": sess, "f": round(body.final_score, 2), "g": g, "n": notes, "u": body.recommended_use,
           "a": body.approved, "c": body.comment, "by": body.decided_by})
    await db.execute(text("UPDATE cupping_samples SET status = 'FINAL' WHERE id = :s"), {"s": smp["id"]})
    from apps.api.src.modules.procurement.governance import setting, request_approval
    if (await setting(db, "approvals"))["cupping_needs_admin"]:
        # the batch is released for packing only when an admin approves the result
        bcode = (await db.execute(text("SELECT code FROM stock_batches WHERE id = :b"), {"b": smp["batch_id"]})).scalar()
        await db.execute(text("UPDATE approvals SET status = 'REJECTED', decision_note = 'Replaced by a newer result', decided_at = now() "
                              "WHERE kind = 'CUPPING' AND status = 'PENDING' AND payload->>'sample' = :c"), {"c": code})
        apr = await request_approval(
            db, kind="CUPPING", mode="HOLD", ref_code=bcode, amount=None, requested_by=body.decided_by,
            title=f"Cupping {round(body.final_score, 2):g} ({g.replace('_', ' ').lower()}) on {bcode}: grader says "
                  f"{'approve for packing' if body.approved else 'do not pack'}",
            detail=(", ".join(notes) + ". " if notes else "") + (f"Best for {body.recommended_use.lower()}. " if body.recommended_use else "")
                   + (body.comment or ""),
            payload={"sample": code, "batch_id": str(smp["batch_id"]), "score": round(body.final_score, 2), "notes": notes,
                     "approved": body.approved})
        await db.commit()
        return {"code": code, "final_score": round(body.final_score, 2), "grade": g, "approved": body.approved,
                "pending_approval": apr}
    # the result travels with the roasted batch, for packing and labels
    await db.execute(text("UPDATE stock_batches SET cup_score = :f, cup_notes = :n, cup_approved = :a WHERE id = :b"),
                     {"f": round(body.final_score, 2), "n": notes, "a": body.approved, "b": smp["batch_id"]})
    await db.commit()
    return {"code": code, "final_score": round(body.final_score, 2), "grade": g, "approved": body.approved}
