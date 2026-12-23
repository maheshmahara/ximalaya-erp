"""Settings the admin can change (prices, limits, formulas, process rules) and approvals.

Every module reads its numbers through `setting(db, key)`: the stored value merged over the defaults
below, so a missing or partly filled setting never breaks anything.

Approvals:
  HOLD    the action is saved as a request and only happens when an admin approves it
  REVIEW  the action has happened; it is flagged for an admin to check (and blocks payment, for rates)
"""
import json
from copy import deepcopy
from decimal import Decimal
from typing import Any, Optional

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

DEFAULTS: dict = {
    "limits": {
        "mill_max_moisture": 11.0,      # % at or below which coffee may be hulled / goes to the store
        "min_readings": 3,              # moisture readings needed per check
        "roaster_capacity_kg": 2.0,
        "roaster_max_charge_kg": 2.2,
        "rest_days": 5,                 # roasted coffee rests before packing
        "shelf_days_whole": 180,        # best before, from the roast date
        "shelf_days_ground": 90,
    },
    "grade_rules": {                    # field intake when no rate is agreed: from the base rate
        "a_premium_npr": 8.0,           # grade A (good brix, few floaters): base + this
        "b_factor": 0.90,               # grade B: base x this
        "c_factor": 0.75,               # grade C: base x this
    },
    "tax": {"vat_pct": 13.0},
    "yields": {                         # share of the input that comes out as each grade (until history exists)
        "DRY:PARCHMENT": {"SCREEN_17": 0.30, "SCREEN_16": 0.24, "SCREEN_15": 0.18, "REJECT": 0.08, "HUSK": 0.20},
        "DRY:DRY_CHERRY": {"SCREEN_17": 0.16, "SCREEN_16": 0.13, "SCREEN_15": 0.12, "REJECT": 0.09, "HUSK": 0.50},
        "WET:WASHED": {"PARCHMENT": 0.20, "PULP": 0.42},
        "WET:HONEY": {"PARCHMENT": 0.22, "PULP": 0.40},
        "WET:ANAEROBIC": {"PARCHMENT": 0.20, "PULP": 0.42},
        "WET:NATURAL": {"DRY_CHERRY": 0.42},
    },
    "roast_loss": {"LIGHT": 13.0, "MEDIUM_LIGHT": 14.5, "MEDIUM": 15.5, "MEDIUM_DARK": 16.5, "DARK": 18.0},
    "approvals": {
        "rate_outside_board": True,     # a rate outside the price board waits for approval before it is paid
        "payment_limit_npr": 50000,     # a payment above this waits for approval
        "advance_limit_npr": 20000,     # an advance above this waits for approval
        "stock_adjust_kg": 5.0,         # a stock correction or count difference above this waits
        "transfer_loss_pct": 2.0,       # weight lost on the road above this is flagged
        "yield_tolerance_pts": 8.0,     # mill yield this many points away from the usual is flagged
        "roast_loss_tolerance_pts": 2.5,
        "cupping_needs_admin": True,    # a cupping result releases coffee for packing only after approval
    },
    "process": {
        "routing": {"RED_CHERRY": "WET", "DRY_CHERRY": "DRY", "PARCHMENT": "DRY"},
        "wet_methods": ["WASHED", "NATURAL", "HONEY", "ANAEROBIC"],
    },
}


def _merge(base, over):
    if isinstance(base, dict) and isinstance(over, dict):
        out = dict(base)
        for k, v in over.items():
            out[k] = _merge(base.get(k), v) if k in base else v
        return out
    return over if over is not None else base


async def setting(db: AsyncSession, key: str) -> Any:
    v = (await db.execute(text("SELECT value FROM app_settings WHERE key = :k"), {"k": key})).scalar()
    base = deepcopy(DEFAULTS.get(key))
    if v is None:
        return base
    if isinstance(v, str):
        v = json.loads(v)
    out = _merge(base, v) if base is not None else v
    if key == "yields" and isinstance(out, dict):
        # screens 18 / 14 / below 14 are no longer graded (only 17, 16, 15): drop them from older saved shares
        for split in out.values():
            if isinstance(split, dict):
                for old in ("SCREEN_18", "SCREEN_14", "SCREEN_LOW"):
                    split.pop(old, None)
    return out


async def save_setting(db: AsyncSession, key: str, value: Any, by: Optional[str]):
    await db.execute(text("""
        INSERT INTO app_settings (key, value, updated_by, updated_at) VALUES (:k, CAST(:v AS jsonb), :by, now())
        ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()
    """), {"k": key, "v": json.dumps(value), "by": by})


def _num(x):
    return float(x) if isinstance(x, Decimal) else x


async def request_approval(db: AsyncSession, *, kind: str, mode: str, title: str, detail: str = None, ref_code: str = None,
                           amount=None, payload: dict = None, requested_by: str = None) -> str:
    """Adds an approval row (no commit: it goes with the caller's transaction)."""
    n = (await db.execute(text("SELECT COUNT(*) FROM approvals"))).scalar() or 0
    code = f"APR-{n + 1:06d}"
    while (await db.execute(text("SELECT 1 FROM approvals WHERE code = :c"), {"c": code})).scalar():
        n += 1
        code = f"APR-{n + 1:06d}"
    await db.execute(text("""
        INSERT INTO approvals (code, kind, mode, ref_code, title, detail, amount, payload, requested_by)
        VALUES (:c, :k, :m, :r, :t, :d, :a, CAST(:p AS jsonb), :by)
    """), {"c": code, "k": kind, "m": mode, "r": ref_code, "t": title[:200], "d": (detail or "")[:600] or None,
           "a": _num(amount), "p": json.dumps(payload or {}, default=str), "by": requested_by})
    return code


async def pending_for(db: AsyncSession, kind: str, ref_codes) -> dict:
    """ref_code -> approval code, for pending approvals of this kind."""
    rows = (await db.execute(text("""
        SELECT ref_code, code FROM approvals WHERE kind = :k AND status = 'PENDING' AND ref_code = ANY(:r)
    """), {"k": kind, "r": list(ref_codes)})).all()
    return {r[0]: r[1] for r in rows}


async def board_range(db: AsyncSession, product: str):
    r = (await db.execute(text("""
        SELECT min_rate, max_rate FROM price_board WHERE product = :p AND effective_from <= now()
        ORDER BY effective_from DESC LIMIT 1
    """), {"p": product})).first()
    return (float(r[0]), float(r[1])) if r else None


async def check_rate(db: AsyncSession, *, lot_code: str, product: str, rate: float, kg: float, farmer: str, by: str = None):
    """Rate outside the price board -> REVIEW approval; the lot cannot be paid until it is approved."""
    rules = await setting(db, "approvals")
    if not rules.get("rate_outside_board"):
        return None
    rng = await board_range(db, product)
    if not rng or rng[0] <= rate <= rng[1]:
        return None
    side = "above" if rate > rng[1] else "below"
    return await request_approval(
        db, kind="RATE", mode="REVIEW", ref_code=lot_code, amount=round(rate * kg, 2), requested_by=by,
        title=f"Rate रु {rate:g}/kg {side} the board for {product.replace('_', ' ').lower()} ({farmer})",
        detail=f"Board रु {rng[0]:g}–{rng[1]:g}/kg · {kg:g} kg · lot {lot_code}. Payment waits for this approval.",
        payload={"product": product, "rate": rate, "kg": kg, "board": list(rng)},
    )


# ------------------------------------------------------------------ store rule: placed first, then out

async def places_needed(db: AsyncSession, location_id) -> bool:
    """A place with store positions (the Central store) keeps every batch in a position."""
    if location_id is None:
        return False
    return bool((await db.execute(text("SELECT 1 FROM store_positions WHERE location_id = :l AND active LIMIT 1"),
                                  {"l": location_id})).scalar())


async def suggest_places(db: AsyncSession, location_id, kg: float, n: int = 12) -> list:
    """Store places for `kg`, best first: room for all of it, then empty ones, in code order (RAC-01, RAC-02…)."""
    rows = (await db.execute(text("""
        SELECT p.id, p.code, p.label, p.pos_type, p.capacity_kg, COALESCE(SUM(b.kg), 0) AS used, COUNT(b.id) AS batches
        FROM store_positions p
        LEFT JOIN stock_batches b ON b.position_id = p.id AND b.status = 'IN_STOCK' AND b.kg > 0
        WHERE p.location_id = :l AND p.active
        GROUP BY p.id
    """), {"l": location_id})).mappings().all()
    out = []
    for r in rows:
        cap = float(r["capacity_kg"]) if r["capacity_kg"] is not None else None
        used = float(r["used"])
        free = None if cap is None else round(cap - used, 1)
        out.append({"id": str(r["id"]), "code": r["code"], "label": r["label"] or r["code"], "type": r["pos_type"],
                    "capacity_kg": cap, "used_kg": round(used, 1), "free_kg": free, "batches": r["batches"],
                    "fits": free is None or free >= kg - 0.05})
    out.sort(key=lambda x: (not x["fits"], x["used_kg"] > 0, x["free_kg"] is None, x["code"]))
    return out[:n]


async def require_placed(db: AsyncSession, rows) -> None:
    """Refuses to move coffee out of the store before it has been put in a store place."""
    from fastapi import HTTPException
    loose = [r for r in rows if r.get("position_id") is None]
    if not loose:
        return
    locs = list({r["location_id"] for r in loose if r.get("location_id") is not None})
    if not locs:
        return
    with_places = {x for x in (await db.execute(text(
        "SELECT DISTINCT location_id FROM store_positions WHERE active AND location_id = ANY(:l)"), {"l": locs})).scalars()}
    bad = [r["code"] for r in loose if r.get("location_id") in with_places]
    if bad:
        raise HTTPException(status_code=409, detail=(
            f"{', '.join(bad[:3])} {'is' if len(bad) == 1 else 'are'} not in a store place yet. "
            "Put it away first (Central store or Workspace → Put away); coffee only goes out from a store place."))
