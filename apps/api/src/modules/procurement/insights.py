"""Master dashboard and forecasts.

GET /insights/board      every topic of the business with its branches: a live number, a short trend, what sits there
GET /insights/forecast   daily history of each topic's main measure and a forecast of the next days

Read only. Days are Nepal days (Asia/Kathmandu).

Forecast method: Holt's double exponential smoothing (level + trend) on the daily series, with a weekday pattern
when there are at least four weeks of history; daily totals are blended half and half with the 4-week daily average. The band is an 80 % range from how far the method's own one-day-ahead
guesses missed in the past, widening with the horizon. Simple on purpose: it is explainable to the team and it
learns from this company's own numbers as they come in.
"""
from datetime import date, datetime, timedelta, timezone
from math import sqrt
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, Query
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.src.core.database import get_db_session
from apps.api.src.modules.procurement.flow import overview as flow_overview

router = APIRouter(prefix="/insights", tags=["Master dashboard"])

TZ = "Asia/Kathmandu"
NPT = timezone(timedelta(hours=5, minutes=45))


def f(x) -> Optional[float]:
    return float(x) if x is not None else None


def today_npt() -> date:
    return datetime.now(NPT).date()


# ------------------------------------------------------------------ daily series

# key -> (topic, title, unit, how it adds up, SQL giving (day, value) per Nepal day)
SERIES: Dict[str, tuple] = {
    "intake_kg": ("sourcing", "Coffee bought from farmers", "kg", "sum", """
        SELECT (intake_timestamp AT TIME ZONE 'Asia/Kathmandu')::date AS d, SUM(net_weight_kg) AS v
        FROM intake_lots WHERE intake_timestamp >= :a GROUP BY 1"""),
    "payments_npr": ("sourcing", "Paid to farmers", "रु", "sum", """
        SELECT (paid_at AT TIME ZONE 'Asia/Kathmandu')::date AS d, SUM(amount_npr) AS v
        FROM farmer_payments WHERE voided_at IS NULL AND paid_at >= :a GROUP BY 1"""),
    "received_kg": ("logistics", "Received at the store", "kg", "sum", """
        SELECT (m.at AT TIME ZONE 'Asia/Kathmandu')::date AS d, SUM(m.kg_change) AS v
        FROM stock_movements m WHERE m.kind = 'RECEIPT' AND m.at >= :a GROUP BY 1"""),
    "store_kg": ("store", "Coffee in the store", "kg", "level", None),
    "green_kg": ("processing", "Green coffee out of milling", "kg", "sum", """
        SELECT (r.finished_at AT TIME ZONE 'Asia/Kathmandu')::date AS d, SUM(o.kg) AS v
        FROM mill_outputs o JOIN mill_runs r ON r.id = o.run_id
        WHERE r.status = 'DONE' AND r.finished_at >= :a AND o.grade LIKE 'SCREEN%' GROUP BY 1"""),
    "roasted_kg": ("roastery", "Roasted coffee", "kg", "sum", """
        SELECT (roasted_at AT TIME ZONE 'Asia/Kathmandu')::date AS d, SUM(roasted_kg) AS v
        FROM roasts WHERE roasted_at >= :a GROUP BY 1"""),
    "packed_units": ("packing", "Packs made", "packs", "sum", """
        SELECT (r.packed_at AT TIME ZONE 'Asia/Kathmandu')::date AS d, SUM(k.units) AS v
        FROM packs k JOIN pack_runs r ON r.id = k.run_id WHERE r.packed_at >= :a GROUP BY 1"""),
}


async def daily(db: AsyncSession, key: str, days: int) -> List[dict]:
    """One value per day for the last `days` days (today included), zeros where nothing happened."""
    end = today_npt()
    start = end - timedelta(days=days - 1)
    a = datetime.combine(start, datetime.min.time(), NPT)
    topic, title, unit, how, sql = SERIES[key]
    if key == "store_kg":
        # stock at the end of each day: today's stock minus everything that changed after that day
        now_kg = f((await db.execute(text("SELECT COALESCE(SUM(kg), 0) FROM stock_batches WHERE status = 'IN_STOCK'"))).scalar()) or 0.0
        rows = (await db.execute(text("""
            SELECT (at AT TIME ZONE 'Asia/Kathmandu')::date AS d, SUM(kg_change) AS v FROM stock_movements WHERE at >= :a GROUP BY 1
        """), {"a": a})).all()
        ch = {r[0]: f(r[1]) or 0.0 for r in rows}
        out, level = [], now_kg
        for i in range(days):
            d = end - timedelta(days=i)
            out.append({"d": d.isoformat(), "v": round(max(level, 0.0), 1)})
            level -= ch.get(d, 0.0)
        return list(reversed(out))
    rows = (await db.execute(text(sql), {"a": a})).all()
    got = {r[0]: f(r[1]) or 0.0 for r in rows}
    return [{"d": (start + timedelta(days=i)).isoformat(), "v": round(got.get(start + timedelta(days=i), 0.0), 1)} for i in range(days)]


def holt(values: List[float], horizon: int, level_series: bool) -> Dict[str, Any]:
    """Holt's linear method with a weekday pattern when there is enough history. Returns forecast + 80 % band."""
    n = len(values)
    if n == 0:
        return {"forecast": [0.0] * horizon, "low": [0.0] * horizon, "high": [0.0] * horizon, "trend_per_day": 0.0, "method": "none"}
    seasonal = n >= 28 and not level_series and sum(1 for v in values if v > 0) >= 8
    season = [1.0] * 7
    if seasonal:
        mean = sum(values) / n or 1.0
        for k in range(7):
            pts = [values[i] for i in range(k, n, 7)]
            season[k] = (sum(pts) / len(pts)) / mean if pts and mean else 1.0
        season = [s if s > 0.05 else 0.05 for s in season]
    alpha, beta = (0.5, 0.15) if level_series else (0.35, 0.08)
    lvl = values[0] / season[0]
    trd = 0.0 if n < 2 else (values[min(n - 1, 6)] / season[min(n - 1, 6) % 7] - lvl) / max(min(n - 1, 6), 1)
    errs = []
    for i in range(1, n):
        guess = (lvl + trd) * season[i % 7]
        errs.append(values[i] - guess)
        x = values[i] / season[i % 7]
        new_lvl = alpha * x + (1 - alpha) * (lvl + trd)
        trd = beta * (new_lvl - lvl) + (1 - beta) * trd
        lvl = new_lvl
    recent = errs[-30:] or [0.0]
    sd = sqrt(sum(e * e for e in recent) / max(len(recent), 1))
    # daily totals come in bursts (a truck day, a roast day): blend Holt with the 4-week daily average,
    # so one busy or empty week does not swing the forecast to extremes
    avg28 = sum(values[-28:]) / min(28, n)
    fc, lo, hi = [], [], []
    for h in range(1, horizon + 1):
        v = (lvl + trd * h) * season[(n - 1 + h) % 7]
        if not level_series:
            v = 0.5 * v + 0.5 * avg28 * season[(n - 1 + h) % 7]
        v = max(v, 0.0)
        w = 1.28 * sd * sqrt(h)
        fc.append(round(v, 1))
        lo.append(round(max(v - w, 0.0), 1))
        hi.append(round(v + w, 1))
    return {"forecast": fc, "low": lo, "high": hi, "trend_per_day": round(trd, 2), "method": ("holt+weekday" if seasonal else "holt") + ("" if level_series else "+4wk-avg")}


async def series_with_forecast(db: AsyncSession, key: str, days: int, horizon: int) -> Dict[str, Any]:
    topic, title, unit, how, _ = SERIES[key]
    hist = await daily(db, key, days)
    vals = [p["v"] for p in hist]
    fc = holt(vals, horizon, how == "level")
    last = date.fromisoformat(hist[-1]["d"])
    future = [{"d": (last + timedelta(days=i + 1)).isoformat(), "v": fc["forecast"][i], "lo": fc["low"][i], "hi": fc["high"][i]}
              for i in range(horizon)]
    if how == "sum":
        last7, prev7 = sum(vals[-7:]), sum(vals[-14:-7])
        next7 = sum(fc["forecast"][:7])
        change = ((next7 - last7) / last7 * 100) if last7 else None
        summary = {"last_7": round(last7, 1), "prev_7": round(prev7, 1), "next_7": round(next7, 1),
                   "next_7_low": round(sum(fc["low"][:7]), 1), "next_7_high": round(sum(fc["high"][:7]), 1),
                   "change_pct": round(change, 1) if change is not None else None,
                   "period": round(sum(vals), 1), "per_day": round(sum(vals[-28:]) / min(28, len(vals)), 1)}
    else:
        now_v = vals[-1]
        in7 = fc["forecast"][6] if horizon >= 7 else fc["forecast"][-1]
        summary = {"now": now_v, "in_7": in7, "in_7_low": fc["low"][6] if horizon >= 7 else None, "in_7_high": fc["high"][6] if horizon >= 7 else None,
                   "change_pct": round((in7 - now_v) / now_v * 100, 1) if now_v else None, "week_ago": vals[-8] if len(vals) >= 8 else None}
    return {"key": key, "topic": topic, "title": title, "unit": unit, "kind": how, "history": hist, "forecast": future,
            "method": fc["method"], "trend_per_day": fc["trend_per_day"], "summary": summary}


@router.get("/forecast")
async def forecast(days: int = Query(90, ge=14, le=365), horizon: int = Query(14, ge=7, le=60), db: AsyncSession = Depends(get_db_session)):
    out = [await series_with_forecast(db, k, days, horizon) for k in SERIES]
    by = {s["key"]: s for s in out}
    # what the forecasts mean together
    green_stock = f((await db.execute(text("SELECT COALESCE(SUM(kg), 0) FROM stock_batches WHERE status = 'IN_STOCK' AND product = 'GREEN_BEANS'"))).scalar()) or 0.0
    roasted_green_per_day = (f((await db.execute(text("""
        SELECT COALESCE(SUM(green_kg), 0) FROM roasts WHERE roasted_at >= now() - interval '28 days'"""))).scalar()) or 0.0) / 28
    roast_fc = sum(by["roasted_kg"]["forecast"][i]["v"] for i in range(7)) / 7
    loss = f((await db.execute(text("SELECT AVG(loss_pct) FROM roasts WHERE roasted_at >= now() - interval '90 days'"))).scalar()) or 15.0
    green_need_per_day = max(roast_fc / (1 - loss / 100), roasted_green_per_day)
    packs_left = int((await db.execute(text("SELECT COALESCE(SUM(units_left), 0) FROM packs"))).scalar() or 0)
    season_from = date(today_npt().year if today_npt().month >= 9 else today_npt().year - 1, 9, 1)
    season_kg = f((await db.execute(text("SELECT COALESCE(SUM(net_weight_kg), 0) FROM intake_lots WHERE intake_timestamp >= :a"),
                                    {"a": datetime.combine(season_from, datetime.min.time(), NPT)})).scalar()) or 0.0
    unpaid = f((await db.execute(text("""
        SELECT COALESCE(SUM(l.total_payout_npr), 0) - COALESCE((SELECT SUM(amount_npr) FROM farmer_payments WHERE voided_at IS NULL AND intake_lot_id IS NOT NULL), 0)
        FROM intake_lots l"""))).scalar()) or 0.0
    return {
        "as_of": datetime.now(NPT).isoformat(),
        "days": days,
        "horizon": horizon,
        "series": out,
        "insights": {
            "green_stock_kg": round(green_stock, 1),
            "green_need_per_day_kg": round(green_need_per_day, 1),
            "green_days_cover": round(green_stock / green_need_per_day, 1) if green_need_per_day > 0 else None,
            "roast_loss_pct": round(loss, 1),
            "packs_in_stock": packs_left,
            "season_from": season_from.isoformat(),
            "season_bought_kg": round(season_kg, 1),
            "season_next_14_kg": round(sum(p["v"] for p in by["intake_kg"]["forecast"]), 1),
            "unpaid_npr": round(max(unpaid, 0.0), 0),
            "payments_next_7_npr": by["payments_npr"]["summary"]["next_7"],
        },
    }


# ------------------------------------------------------------------ the board

def br(key: str, title: str, value: Any, unit: str, sub: str, tone: str, items: List[dict], href: str,
       spark: Optional[str] = None, alert: int = 0) -> dict:
    return {"key": key, "title": title, "value": value, "unit": unit, "sub": sub, "tone": tone, "items": items[:5],
            "count": len(items), "href": href, "spark": spark, "alert": alert}


def it(code: str, title: str, sub: str, kg: Optional[float] = None, warn: Optional[str] = None) -> dict:
    return {"code": code, "title": title, "sub": sub, "kg": kg, "warn": warn}


@router.get("/board")
async def board(db: AsyncSession = Depends(get_db_session)):
    q = lambda sql, p=None: db.execute(text(sql), p or {})
    t0 = datetime.combine(today_npt(), datetime.min.time(), NPT)
    month0 = datetime.combine(today_npt().replace(day=1), datetime.min.time(), NPT)
    ov = await flow_overview(db=db)
    st = {s["key"]: s for s in ov["stages"]}

    def stage(key: str, bkey: str, title: str, tone: str, href: str, spark: Optional[str] = None, sub: Optional[str] = None) -> dict:
        s = st.get(key) or {"count": 0, "kg": 0, "items": [], "attention": 0}
        items = [it(i["code"], i["title"], i["sub"], i.get("kg"), i.get("attention")) for i in s["items"]]
        return br(bkey, title, round(s["kg"] or 0, 1), "kg", sub or f"{s['count']} {'item' if s['count'] == 1 else 'items'}" +
                  (f" · {s['attention']} need attention" if s.get("attention") else ""), tone, items, href, spark, s.get("attention") or 0)

    # sparks: last 14 days of each measure
    sparks = {k: [p["v"] for p in await daily(db, k, 14)] for k in SERIES}

    # --- sourcing
    lots = (await q("""
        SELECT l.master_lot_code, s.full_name, l.raw_variety, l.net_weight_kg, l.assigned_grade, l.total_payout_npr
        FROM intake_lots l LEFT JOIN suppliers s ON s.id = l.supplier_id WHERE l.intake_timestamp >= :t ORDER BY l.intake_timestamp DESC
    """, {"t": t0})).mappings().all()
    prod = {"RED_CHERRY": "Red cherry", "DRY_CHERRY": "Dry cherry", "PARCHMENT": "Parchment", "GREEN_BEANS": "Green beans", "ROASTED_BEANS": "Roasted"}
    farmers = (await q("SELECT COUNT(*) FILTER (WHERE active IS NOT FALSE), COUNT(*) FILTER (WHERE created_at >= :m) FROM suppliers", {"m": month0})).one()
    top = (await q("""
        SELECT s.supplier_code, s.full_name, SUM(l.net_weight_kg) AS kg, COUNT(*) AS n
        FROM intake_lots l JOIN suppliers s ON s.id = l.supplier_id WHERE l.intake_timestamp >= now() - interval '120 days'
        GROUP BY 1, 2 ORDER BY 3 DESC LIMIT 5
    """)).mappings().all()
    owed = (await q("""
        SELECT s.supplier_code, s.full_name, SUM(l.total_payout_npr) - COALESCE(SUM(p.paid), 0) AS due, COUNT(l.id) AS lots
        FROM intake_lots l JOIN suppliers s ON s.id = l.supplier_id
        LEFT JOIN (SELECT intake_lot_id, SUM(amount_npr) AS paid FROM farmer_payments WHERE voided_at IS NULL GROUP BY 1) p ON p.intake_lot_id = l.id
        GROUP BY 1, 2 HAVING SUM(l.total_payout_npr) - COALESCE(SUM(p.paid), 0) > 1 ORDER BY 3 DESC
    """)).mappings().all()
    prices = (await q("""
        SELECT DISTINCT ON (product) product, min_rate, max_rate, effective_from FROM price_board
        WHERE effective_from <= CURRENT_DATE ORDER BY product, effective_from DESC
    """)).mappings().all()
    sourcing = [
        br("intake_today", "Intake today", round(sum(f(l["net_weight_kg"]) or 0 for l in lots), 1), "kg",
           f"{len(lots)} lots · {len({l['full_name'] for l in lots})} farmers", "gold",
           [it(l["master_lot_code"], l["full_name"] or "Farmer", f"{prod.get(l['raw_variety'], l['raw_variety'])} · {(l['assigned_grade'] or '').replace('GRADE_', 'grade ')}", f(l["net_weight_kg"])) for l in lots],
           "/workspace", "intake_kg"),
        br("farmers", "Farmers", farmers[0], "farmers", f"{farmers[1]} new this month", "gold",
           [it(r["supplier_code"], r["full_name"], f"{r['n']} lots in the last 4 months", f(r["kg"])) for r in top], "/procurement"),
        br("to_pay", "To pay farmers", round(sum(f(r["due"]) or 0 for r in owed)), "रु", f"{len(owed)} farmers waiting", "honey",
           [it(r["supplier_code"], r["full_name"], f"{r['lots']} lots · रु {round(f(r['due']) or 0):,}") for r in owed], "/procurement/payments",
           "payments_npr", len(owed)),
        br("prices", "Price board", len(prices), "products", "today's buying range", "gold",
           [it(prod.get(p["product"], p["product"]), f"रु {f(p['min_rate']):,.0f} – {f(p['max_rate']):,.0f} /kg", f"since {p['effective_from']:%d %b}") for p in prices],
           "/procurement"),
    ]

    # --- logistics
    arrived = (await q("""
        SELECT c.code, COALESCE(a.name, 'Farmer, direct') AS frm, SUM(m.kg_change) AS kg
        FROM consignments c LEFT JOIN stock_locations a ON a.id = c.from_location_id
        JOIN stock_batches b ON b.consignment_id = c.id JOIN stock_movements m ON m.batch_id = b.id AND m.kind = 'RECEIPT'
        WHERE c.received_at >= :t GROUP BY c.code, a.name ORDER BY MAX(c.received_at) DESC
    """, {"t": t0})).mappings().all()
    logistics = [
        stage("intake", "at_points", "At collection points", "gold", "/procurement/transfers"),
        stage("transit", "on_road", "On the road", "gold", "/procurement/transfers"),
        br("arrived", "Arrived today", round(sum(f(r["kg"]) or 0 for r in arrived), 1), "kg", f"{len(arrived)} deliveries received", "green",
           [it(r["code"], r["frm"], "received", f(r["kg"])) for r in arrived], "/procurement/transfers", "received_kg"),
    ]

    # --- store
    by_prod = (await q("""
        SELECT product, SUM(kg) AS kg, COUNT(*) AS n FROM stock_batches WHERE status = 'IN_STOCK' AND kg > 0 GROUP BY 1 ORDER BY 2 DESC
    """)).mappings().all()
    cap = (await q("SELECT COALESCE(SUM(capacity_kg), 0) FROM store_positions WHERE active")).scalar()
    moist = (await q("""
        SELECT b.code, b.product, b.last_moisture_pct, p.code AS pos FROM stock_batches b LEFT JOIN store_positions p ON p.id = b.position_id
        WHERE b.status = 'IN_STOCK' AND b.kg > 0 AND b.product IN ('RED_CHERRY','DRY_CHERRY','PARCHMENT','GREEN_BEANS')
          AND (b.last_checked_at IS NULL OR b.last_checked_at < now() - interval '7 days')
        ORDER BY b.last_checked_at NULLS FIRST LIMIT 40
    """)).mappings().all()
    total = sum(f(r["kg"]) or 0 for r in by_prod)
    store = [
        stage("store", "not_placed", "Not placed yet", "honey", "/store/room"),
        br("in_store", "In the store", round(total, 1), "kg", f"{round(total / f(cap) * 100) if cap else 0} % of the places full", "teal",
           [it(prod.get(r["product"], r["product"]), f"{r['n']} batches", "", f(r["kg"])) for r in by_prod], "/store/room", "store_kg"),
        br("moisture", "Moisture checks due", len(moist), "batches", "not checked for a week", "teal",
           [it(r["code"], prod.get(r["product"], r["product"]), f"{r['pos'] or 'not placed'}" + (f" · last {f(r['last_moisture_pct'])} %" if r["last_moisture_pct"] is not None else ""), None) for r in moist],
           "/store/room", None, len(moist)),
    ]

    # --- processing
    screens = (await q("""
        SELECT COALESCE(grade, 'UNGRADED') AS g, SUM(kg) AS kg, COUNT(*) AS n FROM stock_batches
        WHERE status = 'IN_STOCK' AND kg > 0 AND product = 'GREEN_BEANS' GROUP BY 1
        ORDER BY array_position(ARRAY['SCREEN_17','SCREEN_18','SCREEN_16','SCREEN_15','SCREEN_14','SCREEN_LOW','REJECT'], COALESCE(grade, 'UNGRADED')) NULLS LAST
    """)).mappings().all()
    gl = {"SCREEN_17": "Screen 17", "SCREEN_16": "Screen 16", "SCREEN_15": "Screen 15", "REJECT": "Below 15 & rejects",
          "SCREEN_18": "Screen 18+ (old)", "SCREEN_14": "Screen 14–15 (old)", "SCREEN_LOW": "Below 14 (old)", "UNGRADED": "Not graded"}
    processing = [
        stage("raw", "waiting", "Waiting to process", "teal", "/workspace"),
        stage("wet", "wet", "Wet processing & drying", "teal", "/milling"),
        stage("dry", "milling", "Dry milling", "teal", "/milling", "green_kg"),
        br("green", "Green coffee by screen", round(sum(f(r["kg"]) or 0 for r in screens), 1), "kg", "screens 17 · 16 · 15", "green",
           [it(gl.get(r["g"], r["g"]), f"{r['n']} batches", "", f(r["kg"])) for r in screens], "/store/room"),
    ]

    # --- roastery
    roasts = (await q("SELECT code, level, green_kg, roasted_kg, loss_pct FROM roasts WHERE roasted_at >= :t ORDER BY roasted_at DESC", {"t": t0})).mappings().all()
    roastery = [
        br("roasted_today", "Roasted today", round(sum(f(r["roasted_kg"]) or 0 for r in roasts), 1), "kg",
           f"{len(roasts)} roasts" + (f" · avg loss {sum(f(r['loss_pct']) or 0 for r in roasts) / len(roasts):.1f} %" if roasts else ""), "roast",
           [it(r["code"], (r["level"] or "").replace("_", " ").lower(), f"{f(r['green_kg'])} kg green · {f(r['loss_pct'])} % loss", f(r["roasted_kg"])) for r in roasts],
           "/roasting", "roasted_kg"),
        stage("rest", "resting", "Resting", "roast", "/roasting"),
        stage("cupping", "cupping", "Cupping", "roast", "/roasting/cupping"),
    ]

    # --- packing & sales
    packs = (await q("""
        SELECT s.name, k.grind, SUM(k.units_left) AS u, MIN(k.best_before) AS bb FROM packs k JOIN pack_skus s ON s.code = k.sku
        WHERE k.units_left > 0 GROUP BY s.name, k.grind, s.sort ORDER BY s.sort
    """)).mappings().all()
    packed_today = (await q("""
        SELECT COALESCE(SUM(k.units), 0) FROM packs k JOIN pack_runs r ON r.id = k.run_id WHERE r.packed_at >= :t""", {"t": t0})).scalar()
    packing = [
        stage("ready", "ready", "Ready to pack", "green", "/workspace"),
        br("stock", "Packed, ready for sales", int(sum(int(r["u"]) for r in packs)), "packs", f"{int(packed_today or 0)} packed today", "green",
           [it(r["name"], (r["grind"] or "").replace("_", " ").lower(), f"best before {r['bb']:%d %b %Y}" if r["bb"] else "", None) | {"units": int(r["u"])} for r in packs],
           "/workspace", "packed_units"),
    ]

    # --- control
    waiting = (await q("SELECT code, kind, mode, title FROM approvals WHERE status = 'PENDING' ORDER BY requested_at")).mappings().all()
    moves = (await q("""
        SELECT m.kind, COUNT(*) AS n FROM stock_movements m WHERE m.at >= :t GROUP BY 1 ORDER BY 2 DESC""", {"t": t0})).mappings().all()
    kinds = {"RECEIPT": "Received", "PUT_AWAY": "Put in a box / moved", "MOISTURE_CHECK": "Moisture readings", "STOCK_COUNT": "Counts",
             "ADJUSTMENT": "Corrections", "ISSUE": "Sent to a process", "PLAN": "Planned", "RETURN": "Returned"}
    control = [
        br("approvals", "Waiting for a manager", len(waiting), "items", "sign off in the Workspace", "red",
           [it(a["code"], a["title"], ("held" if a["mode"] == "HOLD" else "to check") + f" · {a['kind'].replace('_', ' ').lower()}") for a in waiting],
           "/workspace", None, sum(1 for a in waiting if a["mode"] == "HOLD")),
        br("done_today", "Store records today", sum(int(m["n"]) for m in moves), "records", "every change is in the ledger", "grey",
           [it(kinds.get(m["kind"], m["kind"]), f"{m['n']} records", "") for m in moves], "/store/room"),
    ]

    topics = [
        {"key": "sourcing", "title": "Sourcing", "hint": "farmers, intake, payments, prices", "tone": "gold", "branches": sourcing},
        {"key": "logistics", "title": "Logistics", "hint": "collection points to the store", "tone": "gold", "branches": logistics},
        {"key": "store", "title": "Store", "hint": "places, stock, moisture", "tone": "teal", "branches": store},
        {"key": "processing", "title": "Processing", "hint": "wet process, drying, milling", "tone": "teal", "branches": processing},
        {"key": "roastery", "title": "Roastery", "hint": "roasting, resting, cupping", "tone": "roast", "branches": roastery},
        {"key": "packing", "title": "Packing & sales", "hint": "grind, pack, ready to sell", "tone": "green", "branches": packing},
        {"key": "control", "title": "Control", "hint": "approvals and the ledger", "tone": "red", "branches": control},
    ]
    return {"as_of": datetime.now(NPT).isoformat(), "topics": topics, "sparks": sparks,
            "attention": sum(b["alert"] for t in topics for b in t["branches"])}
