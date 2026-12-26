"""Process roadmap: where all coffee is right now, from field intake to the packed bag.

GET /flow/overview      every stage of the chain with what is sitting in it, how long, and what needs attention
GET /flow/journey/{code} the whole path of one thing (lot, transfer, batch, mill run, roast, sample, pack), back to
                         the farmers and forward to the bags

Nothing here writes; it reads the tables the other modules keep.
"""
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.src.core.database import get_db_session

router = APIRouter(prefix="/flow", tags=["Process roadmap"])

RAW = ("RED_CHERRY", "DRY_CHERRY", "PARCHMENT")
ITEM_LIMIT = 300

# The chain in order. `link` is the page where the work for that stage is done.
STAGES = [
    ("intake", "Field intake", "Bought from farmers, still at the collection point", "/procurement/transfers"),
    ("transit", "Delivery & schedule", "On a delivery from a collection point to the store", "/procurement/transfers"),
    ("store", "Store receive", "Received: moisture, sacks and a store place (nothing moves on before that)", "/store"),
    ("raw", "Milling plan", "In a store place, waiting to be sent to the mill", "/milling"),
    ("wet", "Wet processing & drying", "Pulping, fermenting and drying cherry", "/milling"),
    ("dry", "Dry milling", "Moisture check, hulling, screen grading", "/milling"),
    ("green", "Green coffee", "Graded green beans in the Central store", "/roasting"),
    ("rest", "Roasted, resting", "Roasted coffee degassing before cupping", "/store"),
    ("cupping", "Cupping", "With the QC grader and the class", "/roasting/cupping"),
    ("ready", "Ready to pack", "Approved by cupping and rested", "/packaging"),
    ("packed", "Packed", "Bags and drip boxes ready to sell", "/packaging"),
]


def f(x):
    return float(x) if x is not None else None


def now_utc():
    return datetime.now(timezone.utc)


def age_days(t: Optional[datetime]) -> Optional[float]:
    if t is None:
        return None
    if t.tzinfo is None:
        t = t.replace(tzinfo=timezone.utc)
    return round((now_utc() - t).total_seconds() / 86400, 1)


def iso(t):
    return t.isoformat() if t is not None else None


def item(code, title, sub, kg, since, product=None, attention=None, extra=None):
    return {
        "code": code, "title": title, "sub": sub, "kg": f(kg), "since": iso(since), "age_days": age_days(since),
        "product": product, "attention": attention, **(extra or {}),
    }


# ------------------------------------------------------------------ overview

@router.get("/overview")
async def overview(db: AsyncSession = Depends(get_db_session)):
    q = lambda sql, p=None: db.execute(text(sql), p or {})
    out: Dict[str, List[dict]] = {k: [] for k, *_ in STAGES}

    # 1. Field intake: lots still at the collection point
    for r in (await q("""
        SELECT l.master_lot_code AS code, l.raw_variety AS product, l.net_weight_kg AS kg, l.intake_timestamp AS t,
               s.full_name, loc.name AS loc
        FROM intake_lots l JOIN suppliers s ON s.id = l.supplier_id
        LEFT JOIN stock_locations loc ON loc.id = l.current_location_id
        WHERE l.lot_state = 'AT_COLLECTION'
        ORDER BY l.intake_timestamp
    """)).mappings():
        a = age_days(r["t"]) or 0
        limit = 1 if r["product"] == "RED_CHERRY" else 3
        att = f"Waiting {a:.0f} days at the collection point" if a > limit else None
        if r["product"] == "RED_CHERRY" and a > 1:
            att = "Red cherry over a day old: send it to the wet mill today"
        out["intake"].append(item(r["code"], r["full_name"], r["loc"] or "Collection point", r["kg"], r["t"], r["product"], att))

    # 2. On the road
    for r in (await q("""
        SELECT c.code, c.dispatched_at AS t, c.vehicle_no, COALESCE(a.name, 'Farmer, direct') AS frm, b.name AS dest,
               SUM(i.sent_kg) AS kg, COUNT(i.*) AS lots,
               (SELECT l.raw_variety FROM consignment_items ci JOIN intake_lots l ON l.id = ci.intake_lot_id
                 WHERE ci.consignment_id = c.id GROUP BY l.raw_variety ORDER BY SUM(ci.sent_kg) DESC LIMIT 1) AS product
        FROM consignments c JOIN consignment_items i ON i.consignment_id = c.id
        LEFT JOIN stock_locations a ON a.id = c.from_location_id LEFT JOIN stock_locations b ON b.id = c.to_location_id
        WHERE c.status = 'DISPATCHED'
        GROUP BY c.id, a.name, b.name ORDER BY c.dispatched_at
    """)).mappings():
        a = age_days(r["t"]) or 0
        out["transit"].append(item(
            r["code"], f"{r['frm'] or '?'} → {r['dest'] or '?'}",
            f"{r['lots']} lots" + (f" · {r['vehicle_no']}" if r["vehicle_no"] else ""), r["kg"], r["t"], r["product"],
            f"On the road {a:.0f} days: check it arrived" if a > 2 else None,
        ))

    # Store batches, used by several stages
    batches = (await q("""
        SELECT b.code, b.product, b.kg, b.kind, b.created_at AS t, b.grade, b.process_method, b.rest_until,
               b.cup_approved, b.cup_score, b.last_moisture_pct, b.moisture_pct, b.roast_level,
               loc.name AS loc, p.label AS pos, r.roasted_at, r.code AS roast,
               (b.position_id IS NULL AND EXISTS (SELECT 1 FROM store_positions sp WHERE sp.location_id = b.location_id AND sp.active)) AS loose,
               (SELECT cs.status FROM cupping_samples cs WHERE cs.batch_id = b.id ORDER BY cs.sent_at DESC LIMIT 1) AS sample_status,
               (SELECT cs.sent_at FROM cupping_samples cs WHERE cs.batch_id = b.id ORDER BY cs.sent_at DESC LIMIT 1) AS sample_at
        FROM stock_batches b
        LEFT JOIN stock_locations loc ON loc.id = b.location_id
        LEFT JOIN store_positions p ON p.id = b.position_id
        LEFT JOIN roasts r ON r.id = b.roast_id
        WHERE b.status <> 'USED' AND b.kg > 0.0005
        ORDER BY b.created_at
    """)).mappings().all()
    now = now_utc()
    for b in batches:
        where = " · ".join(x for x in (b["loc"], b["pos"]) if x)
        moist = f(b["last_moisture_pct"] if b["last_moisture_pct"] is not None else b["moisture_pct"])
        if b["product"] in RAW:
            a = age_days(b["t"]) or 0
            att = None
            if b["product"] == "RED_CHERRY" and a > 1:
                att = "Red cherry waiting over a day: pulp or dry it now"
            elif b["product"] == "PARCHMENT" and moist is not None and moist > 12.5:
                att = f"Moisture {moist} %: dry before storing long"
            label = {"RED_CHERRY": "Red cherry", "DRY_CHERRY": "Dry cherry", "PARCHMENT": "Parchment"}[b["product"]]
            if b["loose"]:
                out["store"].append(item(b["code"], f"{label}{' · micro-lot' if b['kind'] == 'MICRO' else ''}", f"{b['loc']} · not in a store place yet",
                                         b["kg"], b["t"], b["product"], att or "Put it in a store place before it can be processed",
                                         {"moisture": moist}))
                continue
            out["raw"].append(item(b["code"], f"{label}{' · micro-lot' if b['kind'] == 'MICRO' else ''}", where, b["kg"], b["t"],
                                   b["product"], att, {"moisture": moist}))
        elif b["product"] == "GREEN_BEANS":
            a = age_days(b["t"]) or 0
            sub = " · ".join(x for x in (b["grade"] and nice(b["grade"]), b["process_method"] and b["process_method"].title(), where) if x)
            out["green"].append(item(b["code"], "Green beans", sub, b["kg"], b["t"], b["product"],
                                     f"In store {a:.0f} days: roast or sell older green first" if a > 180 else None,
                                     {"moisture": moist}))
        elif b["product"] == "ROASTED_BEANS":
            since = b["roasted_at"] or b["t"]
            rest_until = b["rest_until"]
            resting = rest_until is not None and rest_until > now
            roast_age = age_days(since) or 0
            sub = " · ".join(x for x in (b["roast_level"] and f"{nice(b['roast_level'])} roast", b["roast"], where) if x)
            extra = {"rest_until": iso(rest_until), "cup_score": f(b["cup_score"]), "sample": b["sample_status"]}
            if resting:
                days_left = (rest_until - now).total_seconds() / 86400
                out["rest"].append(item(b["code"], "Roasted coffee", f"{sub} · ready in {days_left:.1f} days", b["kg"], since,
                                        b["product"], None, extra))
            elif b["cup_approved"] is True:
                att = f"Roasted {roast_age:.0f} days ago: pack it while fresh" if roast_age > 21 else None
                out["ready"].append(item(b["code"], f"Cup score {f(b['cup_score'])}" if b["cup_score"] is not None else "Approved",
                                         sub, b["kg"], since, b["product"], att, extra))
            else:
                if b["cup_approved"] is False:
                    att = "Not approved at cupping: decide what to do with it"
                    title = "Not approved"
                elif b["sample_status"] is None:
                    att = "Rested: send a 250 g sample to the QC grader" if roast_age > 7 else None
                    title = "Waiting for a sample"
                else:
                    sa = age_days(b["sample_at"]) or 0
                    att = f"Sample out {sa:.0f} days without a final score" if sa > 7 else None
                    title = ("Result waits for admin approval" if b["sample_status"] == "FINAL"
                             else "Sample with the grader" if b["sample_status"] == "SENT" else "Being cupped")
                out["cupping"].append(item(b["code"], title, sub, b["kg"], since, b["product"], att, extra))

    # coffee not in a store place cannot move on: that comes first
    loose = {b["code"] for b in batches if b["loose"]}
    for key in ("raw", "green", "rest", "cupping", "ready"):
        for it in out[key]:
            if it["code"] in loose:
                it["attention"] = "Not in a store place yet: put it away first"

    # 4/5. Mill runs in progress
    for r in (await q("""
        SELECT code, kind, method, product_in, status, input_kg, moisture_pct, target_moisture_pct, ready_at, started_at AS t
        FROM mill_runs WHERE status NOT IN ('DONE', 'CANCELLED') ORDER BY started_at
    """)).mappings():
        st = {"ISSUED": "Sent by the store, mill to receive", "CHECK": "Moisture check", "PROCESSING": "Processing", "DRYING": "Drying",
              "READY": "Ready to finish"}.get(r["status"], r["status"])
        att = None
        if r["status"] == "ISSUED":
            att = "Mill: receive it before milling"
        elif r["status"] == "READY":
            att = "Ready: weigh the output and finish the run"
        elif r["status"] == "DRYING" and r["ready_at"] is not None and r["ready_at"] < now:
            att = "Drying time is up: take moisture again"
        elif r["status"] == "CHECK" and (age_days(r["t"]) or 0) > 1:
            att = "Moisture not checked for over a day"
        sub = st + (f" · {f(r['moisture_pct'])} % moisture" if r["moisture_pct"] is not None else "")
        if r["kind"] == "WET":
            title = (r["method"] or "Wet").title() + " process"
            out["wet"].append(item(r["code"], title, sub, r["input_kg"], r["t"], r["product_in"], att, {"status": r["status"]}))
        else:
            title = "Hulling " + {"PARCHMENT": "parchment", "DRY_CHERRY": "dry cherry"}.get(r["product_in"], "")
            out["dry"].append(item(r["code"], title, sub, r["input_kg"], r["t"], r["product_in"], att, {"status": r["status"]}))

    # 10. Packed and not sold
    for r in (await q("""
        SELECT k.code, k.sku, k.grind, k.units, k.units_left, k.best_before, k.created_at AS t,
               s.name AS sku_name, s.grams, b.code AS batch, b.cup_score
        FROM packs k LEFT JOIN pack_skus s ON s.code = k.sku LEFT JOIN stock_batches b ON b.id = k.batch_id
        WHERE k.units_left > 0 ORDER BY k.created_at
    """)).mappings():
        att = None
        if r["best_before"] is not None:
            left = (r["best_before"] - now.date()).days
            if left < 0:
                att = "Past its best-before date"
            elif left <= 30:
                att = f"Best before in {left} days: sell first"
        grams = f(r["grams"]) or 0
        out["packed"].append(item(
            r["code"], f"{r['units_left']} × {r['sku_name'] or r['sku']}",
            " · ".join(x for x in ((r["grind"] or "").replace("_", " ").title() or None, r["batch"],
                                   r["best_before"] and f"best before {r['best_before']:%d %b %Y}") if x),
            r["units_left"] * grams / 1000 if grams else None, r["t"], "ROASTED_BEANS", att,
            {"units": r["units_left"], "sku": r["sku"]},
        ))

    stages = []
    for key, title, desc, link in STAGES:
        items = out[key]
        stages.append({
            "key": key, "title": title, "description": desc, "link": link,
            "count": len(items),
            "kg": round(sum(i["kg"] or 0 for i in items), 3),
            "units": sum(i.get("units") or 0 for i in items) if key == "packed" else None,
            "attention": sum(1 for i in items if i["attention"]),
            "oldest_days": max((i["age_days"] or 0 for i in items), default=None),
            "items": sorted(items, key=lambda i: (i["attention"] is None, -(i["age_days"] or 0)))[:ITEM_LIMIT],
        })

    # This season, what moved through each step
    season_from = datetime(now.year if now.month >= 9 else now.year - 1, 9, 1, tzinfo=timezone.utc)
    s = {"a": season_from}
    bought = (await q("SELECT raw_variety AS product, SUM(net_weight_kg) AS kg FROM intake_lots WHERE intake_timestamp >= :a GROUP BY 1", s)).mappings().all()
    green = (await q("""
        SELECT COALESCE(SUM(o.kg), 0) FROM mill_outputs o JOIN mill_runs r ON r.id = o.run_id
        JOIN stock_batches b ON b.id = o.batch_id
        WHERE r.status = 'DONE' AND r.finished_at >= :a AND b.product = 'GREEN_BEANS'
    """, s)).scalar()
    roasted = (await q("SELECT COALESCE(SUM(green_kg), 0), COALESCE(SUM(roasted_kg), 0), COUNT(*) FROM roasts WHERE roasted_at >= :a", s)).one()
    cupped = (await q("SELECT COUNT(*), AVG(final_score) FROM cupping_results WHERE decided_at >= :a", s)).one()
    packed = (await q("SELECT COALESCE(SUM(kg_packed), 0), COUNT(*) FROM pack_runs WHERE packed_at >= :a", s)).one()
    units = (await q("SELECT COALESCE(SUM(k.units), 0) FROM packs k JOIN pack_runs r ON r.id = k.run_id WHERE r.packed_at >= :a", s)).scalar()

    return {
        "as_of": iso(now),
        "stages": stages,
        "attention": sum(st["attention"] for st in stages),
        "season": {
            "from": season_from.date().isoformat(),
            "bought": [{"product": r["product"], "kg": f(r["kg"])} for r in bought],
            "green_kg": f(green), "roasted_green_kg": f(roasted[0]), "roasted_kg": f(roasted[1]), "roasts": roasted[2],
            "cupped": cupped[0], "avg_cup": round(f(cupped[1]), 2) if cupped[1] is not None else None,
            "packed_kg": f(packed[0]), "pack_runs": packed[1], "units": int(units or 0),
        },
    }


# ------------------------------------------------------------------ journey

STAGE_OF_PRODUCT = {"RED_CHERRY": "raw", "DRY_CHERRY": "raw", "PARCHMENT": "raw", "GREEN_BEANS": "green", "ROASTED_BEANS": "roast"}


def nice(v):
    """SCREEN_17 -> Screen 17, MEDIUM_LIGHT -> Medium light"""
    return str(v).replace("_", " ").capitalize() if v else v

PNAME = {"RED_CHERRY": "red cherry", "DRY_CHERRY": "dry cherry", "PARCHMENT": "parchment", "GREEN_BEANS": "green beans",
         "ROASTED_BEANS": "roasted coffee"}


async def _find(db, code: str):
    """What kind of thing a code is."""
    checks = [
        ("lot", "SELECT id FROM intake_lots WHERE master_lot_code = :c"),
        ("batch", "SELECT id FROM stock_batches WHERE code = :c"),
        ("transfer", "SELECT id FROM consignments WHERE code = :c"),
        ("run", "SELECT id FROM mill_runs WHERE code = :c"),
        ("roast", "SELECT id FROM roasts WHERE code = :c"),
        ("sample", "SELECT batch_id FROM cupping_samples WHERE code = :c"),
        ("pack", "SELECT batch_id FROM packs WHERE code = :c"),
        ("packrun", "SELECT batch_id FROM pack_runs WHERE code = :c"),
    ]
    for kind, sql in checks:
        v = (await db.execute(text(sql), {"c": code})).scalar()
        if v is not None:
            return kind, v
    return None, None


async def _ids(db, sql, p) -> set:
    return {r[0] for r in (await db.execute(text(sql), p)).all()}


async def _up(db, start: set) -> set:
    """All batches this coffee was made from."""
    seen, todo = set(start), list(start)
    while todo:
        b = todo.pop()
        parents = await _ids(db, """
            SELECT i.batch_id FROM stock_batches b JOIN mill_run_inputs i ON i.run_id = b.mill_run_id WHERE b.id = :b
            UNION SELECT i.batch_id FROM stock_batches b JOIN roast_inputs i ON i.roast_id = b.roast_id WHERE b.id = :b
        """, {"b": b})
        for p in parents - seen:
            seen.add(p)
            todo.append(p)
    return seen


async def _down(db, start: set) -> set:
    """All batches made from this coffee."""
    seen, todo = set(start), list(start)
    while todo:
        b = todo.pop()
        kids = await _ids(db, """
            SELECT o.id FROM mill_run_inputs i JOIN stock_batches o ON o.mill_run_id = i.run_id WHERE i.batch_id = :b
            UNION SELECT o.id FROM roast_inputs i JOIN stock_batches o ON o.roast_id = i.roast_id WHERE i.batch_id = :b
        """, {"b": b})
        for k in kids - seen:
            seen.add(k)
            todo.append(k)
    return seen


@router.get("/journey/{code}")
async def journey(code: str, db: AsyncSession = Depends(get_db_session)):
    code = code.strip().upper()
    kind, ref = await _find(db, code)
    if kind is None:
        raise HTTPException(404, f"Nothing found with the code {code}. Lot, transfer, batch, mill run, roast, sample and pack codes all work.")
    q = lambda sql, p=None: db.execute(text(sql), p or {})

    lot_ids: set = set()
    batch_ids: set = set()
    focus_batches: set = set()
    down: set = set()
    if kind == "lot":
        lot_ids = {ref}
        roots = await _ids(db, """
            SELECT b.id FROM stock_batch_sources s JOIN stock_batches b ON b.id = s.batch_id
            WHERE s.intake_lot_id = :l AND b.mill_run_id IS NULL AND b.roast_id IS NULL
        """, {"l": ref})
        batch_ids = down = await _down(db, roots)
    elif kind == "transfer":
        lot_ids = await _ids(db, "SELECT intake_lot_id FROM consignment_items WHERE consignment_id = :c", {"c": ref})
        roots = await _ids(db, "SELECT id FROM stock_batches WHERE consignment_id = :c", {"c": ref})
        batch_ids = down = await _down(db, roots)
    elif kind in ("run", "roast"):
        col, tbl = ("mill_run_id", "mill_run_inputs") if kind == "run" else ("roast_id", "roast_inputs")
        key = "run_id" if kind == "run" else "roast_id"
        ins = await _ids(db, f"SELECT batch_id FROM {tbl} WHERE {key} = :r", {"r": ref})
        outs = await _ids(db, f"SELECT id FROM stock_batches WHERE {col} = :r", {"r": ref})
        down = await _down(db, outs)
        batch_ids = (await _up(db, ins)) | down
        focus_batches = ins
    elif kind in ("pack", "packrun"):
        batch_ids = await _up(db, {ref})
        down = {ref}
        focus_batches = {ref}
    else:  # batch, sample
        down = await _down(db, {ref})
        batch_ids = (await _up(db, {ref})) | down
        focus_batches = {ref}

    # Farmers: whose coffee is in it (shares by kg) — for a lot it is just that lot
    if focus_batches:
        rows = (await q("""
            SELECT s.intake_lot_id, SUM(s.kg) AS kg FROM stock_batch_sources s WHERE s.batch_id = ANY(:b) GROUP BY 1
        """, {"b": list(focus_batches)})).all()
        share = {r[0]: f(r[1]) for r in rows}
        lot_ids |= set(share)
    else:
        share = {}
    farmers = []
    lots = []
    if lot_ids:
        lots = (await q("""
            SELECT l.id, l.master_lot_code AS code, l.raw_variety AS product, l.net_weight_kg AS kg, l.intake_timestamp AS t,
                   l.assigned_grade, l.moisture_pct, l.rate_per_kg_npr AS rate, s.full_name, s.supplier_code, s.district,
                   s.altitude_masl, s.supplier_type, loc.name AS loc
            FROM intake_lots l JOIN suppliers s ON s.id = l.supplier_id
            LEFT JOIN stock_locations loc ON loc.id = l.current_location_id
            WHERE l.id = ANY(:l) ORDER BY l.intake_timestamp
        """, {"l": list(lot_ids)})).mappings().all()
        by_f: Dict[str, dict] = {}
        for l in lots:
            x = by_f.setdefault(l["supplier_code"], {"name": l["full_name"], "code": l["supplier_code"], "district": l["district"],
                                                     "altitude": l["altitude_masl"], "type": l["supplier_type"], "lots": 0, "kg": 0.0, "in_this": 0.0})
            x["lots"] += 1
            x["kg"] += f(l["kg"]) or 0
            x["in_this"] += share.get(l["id"], 0) or 0
        farmers = sorted(by_f.values(), key=lambda x: -(x["in_this"] or x["kg"]))

    steps: List[dict] = []
    packs: List[Any] = []
    runs: List[Any] = []

    def step(stage, kind_, code_, title, at, kg=None, lines=None, link=None, product=None, here=False):
        steps.append({"stage": stage, "kind": kind_, "code": code_, "title": title, "at": iso(at), "kg": f(kg),
                      "lines": [x for x in (lines or []) if x], "link": link, "product": product, "here": here})

    # intake: list each lot when there are few, otherwise summarise
    if lots:
        if len(lots) <= 8:
            for l in lots:
                step("intake", "lot", l["code"], f"Bought from {l['full_name']}", l["t"], l["kg"], [
                    f"{PNAME.get(l['product'], l['product'])} · {l['district']}" + (f" · {l['altitude_masl']:,} m" if l["altitude_masl"] else ""),
                    l["assigned_grade"] and l["assigned_grade"] not in ("BULK",) and f"Grade {l['assigned_grade'].replace('GRADE_', '')}",
                    l["moisture_pct"] is not None and f"Moisture {f(l['moisture_pct'])} %",
                    l["rate"] is not None and f"रु {f(l['rate']):,.2f}/kg",
                ], "/intake", l["product"], here=(kind == "lot" and l["id"] == ref))
        else:
            first, last = lots[0]["t"], lots[-1]["t"]
            step("intake", "lots", None, f"Bought in {len(lots)} deliveries from {len(farmers)} suppliers", first,
                 sum(f(l["kg"]) or 0 for l in lots), [f"{first:%d %b} – {last:%d %b %Y}"], "/intake", lots[0]["product"])

    # transfers carrying these lots (or this transfer)
    cons = (await q("""
        SELECT DISTINCT c.id, c.code, c.status, c.dispatched_at, c.received_at, c.vehicle_no, c.driver_name,
               COALESCE(a.name, 'Farmer, direct') AS frm, b.name AS dest,
               (SELECT SUM(sent_kg) FROM consignment_items WHERE consignment_id = c.id) AS sent,
               (SELECT SUM(received_kg) FROM consignment_items WHERE consignment_id = c.id) AS recv
        FROM consignments c
        LEFT JOIN stock_locations a ON a.id = c.from_location_id LEFT JOIN stock_locations b ON b.id = c.to_location_id
        WHERE c.id IN (SELECT consignment_id FROM consignment_items WHERE intake_lot_id = ANY(:l))
           OR c.id IN (SELECT consignment_id FROM stock_batches WHERE id = ANY(:b))
    """, {"l": list(lot_ids), "b": list(batch_ids)})).mappings().all()
    for c in cons:
        loss = (f(c["sent"]) or 0) - (f(c["recv"]) or 0) if c["recv"] is not None else None
        step("transit", "transfer", c["code"], f"{c['frm']} → {c['dest']}", c["dispatched_at"], c["sent"], [
            c["vehicle_no"] and f"Vehicle {c['vehicle_no']}" + (f" · {c['driver_name']}" if c["driver_name"] else ""),
            f"Received {c['received_at']:%d %b %H:%M}" + (f" · {loss:.1f} kg lost on the way" if loss and loss > 0.05 else "")
            if c["received_at"] else ("Still on the road" if c["status"] == "DISPATCHED" else c["status"].title()),
        ], "/procurement/transfers", here=(kind == "transfer" and c["id"] == ref))

    if batch_ids:
        bs = (await q("""
            SELECT b.id, b.code, b.kind, b.product, b.kg, b.status, b.created_at, b.grade, b.process_method, b.mill_run_id,
                   b.roast_id, b.rest_until, b.cup_score, b.cup_approved, b.roast_level, loc.name AS loc, p.label AS pos,
                   (SELECT m.kg_change FROM stock_movements m WHERE m.batch_id = b.id AND m.kind = 'RECEIPT' ORDER BY m.at LIMIT 1) AS first_kg
            FROM stock_batches b LEFT JOIN stock_locations loc ON loc.id = b.location_id
            LEFT JOIN store_positions p ON p.id = b.position_id
            WHERE b.id = ANY(:b) ORDER BY b.created_at
        """, {"b": list(batch_ids)})).mappings().all()
        for b in bs:
            where = " · ".join(x for x in (b["loc"], b["pos"]) if x)
            now_txt = "All used" if b["status"] == "USED" or (f(b["kg"]) or 0) < 0.0005 else f"{f(b['kg']):,.2f} kg left · {where}"
            stage = STAGE_OF_PRODUCT.get(b["product"], "raw")
            how = "Made in a mill run" if b["mill_run_id"] else "From a roast" if b["roast_id"] else "Received into the store"
            step(stage, "batch", b["code"], f"{PNAME.get(b['product'], b['product']).capitalize()}{' (micro-lot)' if b['kind'] == 'MICRO' else ''}",
                 b["created_at"], b["first_kg"] if b["first_kg"] is not None else b["kg"], [
                     how,
                     b["grade"] and f"Grade: {nice(b['grade'])}", b["process_method"] and f"{b['process_method'].title()} process",
                     b["cup_score"] is not None and f"Cup score {f(b['cup_score'])}" + (" · approved" if b["cup_approved"] else " · not approved" if b["cup_approved"] is False else ""),
                     now_txt,
                 ], "/store", b["product"], here=(kind in ("batch", "sample") and b["id"] == ref))
            steps[-1]["downstream"] = b["id"] in down

        runs = (await q("""
            SELECT DISTINCT r.id, r.code, r.kind, r.method, r.product_in, r.status, r.input_kg, r.output_kg, r.yield_pct,
                   r.start_moisture_pct, r.out_moisture_pct, r.started_at, r.finished_at, r.fermentation_hours
            FROM mill_runs r WHERE r.status <> 'CANCELLED' AND (
                r.id IN (SELECT mill_run_id FROM stock_batches WHERE id = ANY(:b))
                OR (r.id IN (SELECT run_id FROM mill_run_inputs WHERE batch_id = ANY(:d))
                    AND NOT EXISTS (SELECT 1 FROM stock_batches o WHERE o.mill_run_id = r.id))
                OR r.id = CAST(:focus AS uuid))
        """, {"b": list(batch_ids), "d": list(down), "focus": ref if kind == "run" else None})).mappings().all()
        for r in runs:
            outs = (await q("SELECT o.grade, o.kg FROM mill_outputs o WHERE o.run_id = :r ORDER BY o.kg DESC", {"r": r["id"]})).all()
            stage = "wet" if r["kind"] == "WET" else "dry"
            title = f"{(r['method'] or '').title()} process" if r["kind"] == "WET" else "Dry milling: hulling and grading"
            step(stage, "run", r["code"], title, r["started_at"], r["input_kg"], [
                f"{f(r['input_kg']):,.1f} kg {PNAME.get(r['product_in'], '')} in",
                r["start_moisture_pct"] is not None and f"Moisture at start {f(r['start_moisture_pct'])} %",
                r["fermentation_hours"] and f"Fermented {f(r['fermentation_hours'])} h",
                outs and "Out: " + ", ".join(f"{nice(g) or 'mixed'} {f(k):,.1f} kg" for g, k in outs),
                r["yield_pct"] is not None and f"Yield {f(r['yield_pct'])} %",
                r["finished_at"] and f"Finished {r['finished_at']:%d %b %Y}" or f"In progress: {r['status'].lower()}",
            ], "/milling", r["product_in"], here=(kind == "run" and r["id"] == ref))

        roasts = (await q("""
            SELECT DISTINCT r.id, r.code, r.roasted_at, r.level, r.profile, r.green_kg, r.roasted_kg, r.loss_pct, r.dtr_pct,
                   r.fc_time, r.drop_time, r.operator
            FROM roasts r WHERE r.id IN (SELECT roast_id FROM stock_batches WHERE id = ANY(:b))
        """, {"b": list(batch_ids)})).mappings().all()
        mmss = lambda s: f"{int(s) // 60}:{int(s) % 60:02d}" if s is not None else None
        for r in roasts:
            step("roast", "roast", r["code"], (f"Roasted {nice(r['level']).lower()}" if r["level"] else "Roasted"), r["roasted_at"], r["green_kg"], [
                f"{f(r['green_kg']):,.2f} kg green → {f(r['roasted_kg']):,.2f} kg roasted" + (f" ({f(r['loss_pct'])} % loss)" if r["loss_pct"] is not None else ""),
                r["fc_time"] is not None and f"First crack {mmss(r['fc_time'])}" + (f" · drop {mmss(r['drop_time'])}" if r["drop_time"] is not None else ""),
                r["dtr_pct"] is not None and f"Development {f(r['dtr_pct'])} %",
                r["profile"] and f"Profile {r['profile']}", r["operator"] and f"By {r['operator']}",
            ], "/roasting", "ROASTED_BEANS", here=(kind == "roast" and r["id"] == ref))

        samples = (await q("""
            SELECT s.id, s.code, s.grams, s.sent_to, s.sent_at, s.status, c.final_score, c.grade, c.notes, c.approved, c.decided_at
            FROM cupping_samples s LEFT JOIN cupping_results c ON c.sample_id = s.id
            WHERE s.batch_id = ANY(:b) ORDER BY s.sent_at
        """, {"b": list(down | focus_batches)})).mappings().all()
        for s in samples:
            res = (f"Final score {f(s['final_score'])}" + (f" · {nice(s['grade']).lower()}" if s["grade"] else "") +
                   (" · approved for packing" if s["approved"] else " · not approved")) if s["final_score"] is not None else \
                ("With the grader" if s["status"] == "SENT" else "Being cupped")
            step("cupping", "sample", s["code"], f"{s['grams']} g sample to {s['sent_to'] or 'QC grader'}", s["sent_at"], None, [
                res, s["notes"] and "Tastes of " + (", ".join(s["notes"]) if isinstance(s["notes"], list) else str(s["notes"])).lower(),
            ], "/roasting/cupping", "ROASTED_BEANS", here=(kind == "sample" and code == s["code"]))

        packs = (await q("""
            SELECT r.id AS run_id, r.code AS run, r.packed_at, r.kg_packed, r.operator, k.code, k.sku, k.units, k.units_left,
                   k.grind, k.best_before, sk.name AS sku_name
            FROM pack_runs r JOIN packs k ON k.run_id = r.id LEFT JOIN pack_skus sk ON sk.code = k.sku
            WHERE r.batch_id = ANY(:b) ORDER BY r.packed_at, k.code
        """, {"b": list(down)})).mappings().all()
        by_run: Dict[str, List[Any]] = {}
        for p in packs:
            by_run.setdefault(p["run"], []).append(p)
        for run, ps in by_run.items():
            p0 = ps[0]
            step("packed", "packrun", run, "Packed", p0["packed_at"], p0["kg_packed"], [
                f"{p['units']} × {p['sku_name'] or p['sku']} ({(p['grind'] or '').replace('_', ' ').lower()}) · {p['code']}"
                f" · {p['units_left']} left · best before {p['best_before']:%d %b %Y}" for p in ps
            ] + [p0["operator"] and f"By {p0['operator']}"], "/packaging", "ROASTED_BEANS",
                 here=(kind == "packrun" and code == run) or (kind == "pack" and any(p["code"] == code for p in ps)))

    order = {k: i for i, (k, *_) in enumerate(STAGES)}
    order["roast"] = order["green"] + 0.5
    rank = {"roast": 0, "run": 0, "transfer": 0}  # within a stage, the event comes before what it made
    steps.sort(key=lambda s: (order.get(s["stage"], 99), rank.get(s["kind"], 1), s["at"] or ""))
    # where it is now: what was made from it and still exists (for a pack, the bags themselves)
    if kind in ("pack", "packrun"):
        now_list = [{"code": p["code"], "title": f"{p['units_left']} × {p['sku_name'] or p['sku']} left", "where": f"of {p['units']} packed"}
                    for p in packs if kind == "packrun" or p["code"] == code]
    else:
        now_list = [{"code": s["code"], "title": s["title"], "where": s["lines"][-1]} for s in steps
                    if s["kind"] == "batch" and s.get("downstream") and not s["lines"][-1].startswith("All used")]
        for r in runs:
            if r["status"] not in ("DONE", "CANCELLED"):
                now_list.append({"code": r["code"], "title": "In the mill", "where": {"CHECK": "waiting for a moisture check", "PROCESSING": "being processed",
                                 "DRYING": "drying", "READY": "ready to weigh out"}.get(r["status"], r["status"].lower())})
        if batch_ids:
            for p in packs:
                if p["units_left"]:
                    now_list.append({"code": p["code"], "title": f"{p['units_left']} × {p['sku_name'] or p['sku']}", "where": "packed, not sold"})
    return {
        "code": code, "kind": kind, "farmers": farmers, "steps": steps,
        "now": now_list,
        "stages": [{"key": k, "title": t} for k, t, *_ in STAGES] + [{"key": "roast", "title": "Roasting"}],
    }


# ------------------------------------------------------------------ workspace: the next job for everything, ready filled

LEVEL_LOSS = {"LIGHT": 13.0, "MEDIUM_LIGHT": 14.5, "MEDIUM": 15.5, "MEDIUM_DARK": 16.5, "DARK": 18.0}
LEVEL_USE = {"LIGHT": "FILTER", "MEDIUM_LIGHT": "FILTER", "MEDIUM": "OMNI", "MEDIUM_DARK": "ESPRESSO", "DARK": "ESPRESSO"}
# typical share of the input that comes out as each grade, used until there is history to learn from
DEFAULT_SPLIT = {
    ("DRY", "PARCHMENT"): {"SCREEN_17": 0.30, "SCREEN_16": 0.24, "SCREEN_15": 0.18, "REJECT": 0.08, "HUSK": 0.20},
    ("DRY", "DRY_CHERRY"): {"SCREEN_17": 0.16, "SCREEN_16": 0.13, "SCREEN_15": 0.12, "REJECT": 0.09, "HUSK": 0.50},
    ("WET", "WASHED"): {"PARCHMENT": 0.20, "PULP": 0.42},
    ("WET", "HONEY"): {"PARCHMENT": 0.22, "PULP": 0.40},
    ("WET", "ANAEROBIC"): {"PARCHMENT": 0.20, "PULP": 0.42},
    ("WET", "NATURAL"): {"DRY_CHERRY": 0.42},
}


def _task(id_, type_, stage, codes, title, sub, kg=None, since=None, product=None, urgent=None, action=None, prefill=None, data=None):
    return {"id": id_, "type": type_, "stage": stage, "codes": [c for c in codes if c], "title": title, "sub": sub, "kg": f(kg),
            "since": iso(since), "age_days": age_days(since), "product": product, "urgent": urgent, "action": action,
            "prefill": prefill or {}, "data": data or {}}


@router.get("/approvals")
async def waiting_approvals(db: AsyncSession = Depends(get_db_session)):
    """What waits for a manager, for the operator's screen (a manager signs it off there with their own password)."""
    rows = (await db.execute(text("""
        SELECT code, kind, mode, ref_code, title, detail, amount, payload, requested_by, requested_at
        FROM approvals WHERE status = 'PENDING' ORDER BY requested_at
    """))).mappings().all()
    return [{**dict(r), "amount": f(r["amount"]), "requested_at": iso(r["requested_at"])} for r in rows]


@router.get("/work")
async def work(db: AsyncSession = Depends(get_db_session)):
    """Every open job along the chain, with the form already filled from the record and from what was done last time."""
    q = lambda sql, p=None: db.execute(text(sql), p or {})
    now = now_utc()
    tasks: List[dict] = []
    from apps.api.src.modules.procurement.governance import setting
    yields_f = await setting(db, "yields")
    loss_f = await setting(db, "roast_loss")
    proc = await setting(db, "process")
    lim = await setting(db, "limits")

    locations = [dict(r) | {"id": str(r["id"])} for r in (await q(
        "SELECT id, name, kind FROM stock_locations WHERE active ORDER BY array_position(ARRAY['COLLECTION_POINT','WET_MILL','STORE','DRY_MILL'], kind::text), name"
    )).mappings()]

    # --- 1. send deliveries from the collection point
    lots = (await q("""
        SELECT l.id, l.master_lot_code AS code, l.raw_variety AS product, l.net_weight_kg AS kg, l.intake_timestamp AS t,
               l.assigned_grade AS grade, l.sacks, l.delivery_mode, s.full_name, s.phone_number
        FROM intake_lots l JOIN suppliers s ON s.id = l.supplier_id
        WHERE l.lot_state = 'AT_COLLECTION' ORDER BY l.intake_timestamp DESC LIMIT 400
    """)).mappings().all()
    if lots:
        last = (await q("""
            SELECT from_location_id, to_location_id, vehicle_no, driver_name, driver_phone FROM consignments
            WHERE status <> 'CANCELLED' AND kind = 'TRUCK' ORDER BY dispatched_at DESC LIMIT 1
        """)).mappings().first()
        cps = [l for l in locations if l["kind"] == "COLLECTION_POINT"]
        dests = [l for l in locations if l["kind"] != "COLLECTION_POINT"]
        store = next((l for l in dests if l["kind"] == "STORE"), dests[0] if dests else None)
        oldest = min(l["t"] for l in lots)
        red_old = any(l["product"] == "RED_CHERRY" and (age_days(l["t"]) or 0) > 1 for l in lots)
        total = len((await q("SELECT 1 FROM intake_lots WHERE lot_state = 'AT_COLLECTION'")).all())
        tasks.append(_task(
            "dispatch", "dispatch", "intake", [l["code"] for l in lots[:50]], "Send deliveries to the store",
            f"{total} deliveries waiting at the collection point", sum(f(l["kg"]) or 0 for l in lots), oldest, "RED_CHERRY",
            "Red cherry is waiting over a day" if red_old else None, "Load the truck",
            {"from_location_id": str(last["from_location_id"]) if last else (cps[0]["id"] if cps else None),
             "to_location_id": str(last["to_location_id"]) if last else (store["id"] if store else None),
             "vehicle_no": last["vehicle_no"] if last else "", "driver_name": last["driver_name"] if last else "",
             "driver_phone": last["driver_phone"] if last else "",
             # pre-select what came in during the last 3 days
             "lot_ids": [str(l["id"]) for l in lots if (age_days(l["t"]) or 0) <= 3]},
            {"lots": [{"id": str(l["id"]), "code": l["code"], "farmer": l["full_name"], "product": l["product"], "kg": f(l["kg"]),
                       "grade": l["grade"], "age_days": age_days(l["t"]), "sacks": l["sacks"], "phone": l["phone_number"],
                       "by": "farmer" if l["delivery_mode"] == "FARMER_TO_POINT" else "point"} for l in lots],
             "total": total},
        ))

    # --- 2. receive what is on the road
    cons = (await q("""
        SELECT c.id, c.code, c.dispatched_at, c.vehicle_no, c.driver_name, c.driver_phone, c.carrier, c.kind, c.sacks, c.expected_at, c.to_location_id,
               COALESCE(a.name, 'Farmer, direct') AS frm, b.name AS dest
        FROM consignments c LEFT JOIN stock_locations a ON a.id = c.from_location_id JOIN stock_locations b ON b.id = c.to_location_id
        WHERE c.status = 'DISPATCHED' ORDER BY c.dispatched_at
    """)).mappings().all()
    for c in cons:
        items = (await q("""
            SELECT i.intake_lot_id, i.sent_kg, l.master_lot_code, l.raw_variety, s.full_name
            FROM consignment_items i JOIN intake_lots l ON l.id = i.intake_lot_id JOIN suppliers s ON s.id = l.supplier_id
            WHERE i.consignment_id = :c ORDER BY l.raw_variety, s.full_name
        """, {"c": c["id"]})).mappings().all()
        a = age_days(c["dispatched_at"]) or 0
        from apps.api.src.modules.procurement.transfers import place_groups
        pg = await place_groups(db, c["id"])
        tasks.append(_task(
            f"receive:{c['code']}", "receive", "transit", [c["code"]], f"Receive {c['code']}", f"{c['frm']} → {c['dest']}"
            + (f" · {c['carrier']}" if c["carrier"] else "") + (f" · {c['vehicle_no']}" if c["vehicle_no"] else "")
            + (f" · expected {c['expected_at']:%d %b}" if c["expected_at"] else ""), sum(f(i["sent_kg"]) for i in items), c["dispatched_at"],
            items[0]["raw_variety"] if items else None, f"On the road {a:.0f} days" if a > 2 else None, "Weigh in and place",
            {"weights": {str(i["intake_lot_id"]): f(i["sent_kg"]) for i in items},
             "places": {g["key"]: g["suggested"] for g in pg["groups"] if g["suggested"]}},
            {"id": str(c["id"]), "code": c["code"], "location_id": str(c["to_location_id"]), "needs_place": pg["needs_place"],
             "trip": {"kind": c["kind"], "vehicle_no": c["vehicle_no"], "driver_name": c["driver_name"], "driver_phone": c["driver_phone"],
                      "carrier": c["carrier"], "sacks": c["sacks"], "from": c["frm"], "to": c["dest"],
                      "left_at": iso(c["dispatched_at"]), "expected_at": iso(c["expected_at"])}, "groups": pg["groups"], "items": [{"lot_id": str(i["intake_lot_id"]), "code": i["master_lot_code"], "product": i["raw_variety"],
                                            "farmer": i["full_name"], "sent_kg": f(i["sent_kg"])} for i in items]},
        ))

    # --- 2b. put away: coffee in the store but not in a store place cannot move on until it is placed
    from apps.api.src.modules.procurement.governance import suggest_places
    loose = (await q("""
        SELECT b.code, b.product, b.kg, b.kind, b.grade, b.created_at AS t, b.location_id, loc.name AS loc
        FROM stock_batches b JOIN stock_locations loc ON loc.id = b.location_id
        WHERE b.status = 'IN_STOCK' AND b.kg > 0.0005 AND b.position_id IS NULL
          AND EXISTS (SELECT 1 FROM store_positions p WHERE p.location_id = b.location_id AND p.active)
        ORDER BY b.created_at
    """)).mappings().all()
    unplaced = {b["code"] for b in loose}
    stage_of = {"RED_CHERRY": "store", "DRY_CHERRY": "store", "PARCHMENT": "store", "GREEN_BEANS": "green", "ROASTED_BEANS": "rest"}
    for b in loose:
        opts = await suggest_places(db, b["location_id"], f(b["kg"]) or 0)
        best = next((o for o in opts if o["fits"]), opts[0] if opts else None)
        tasks.append(_task(
            f"place:{b['code']}", "put_away", stage_of.get(b["product"], "raw"), [b["code"]], f"Put away {PNAME.get(b['product'], '')}",
            " · ".join(x for x in (b["code"], b["grade"] and nice(b["grade"]), b["loc"], "not in a store place yet") if x),
            b["kg"], b["t"], b["product"], "Not placed: it cannot move on until it is in a store place", "Place it",
            {"position_id": best["id"] if best else None}, {"options": opts, "location_id": str(b["location_id"])},
        ))

    # --- 3. start milling raw coffee in the store
    last_method = (await q("SELECT method FROM mill_runs WHERE kind = 'WET' AND method IS NOT NULL ORDER BY started_at DESC LIMIT 1")).scalar()
    raw = (await q("""
        SELECT b.code, b.product, b.kg, b.kind, b.created_at AS t, COALESCE(b.last_moisture_pct, b.moisture_pct) AS m,
               loc.name AS loc, p.label AS pos
        FROM stock_batches b LEFT JOIN stock_locations loc ON loc.id = b.location_id LEFT JOIN store_positions p ON p.id = b.position_id
        WHERE b.status = 'IN_STOCK' AND b.kg > 0.0005 AND b.product IN ('RED_CHERRY', 'DRY_CHERRY', 'PARCHMENT')
        ORDER BY (b.product = 'RED_CHERRY') DESC, b.created_at
    """)).mappings().all()
    for b in raw:
        if b["code"] in unplaced:
            continue
        red = proc["routing"].get(b["product"], "DRY") == "WET"
        a = age_days(b["t"]) or 0
        tasks.append(_task(
            f"mill:{b['code']}", "mill_start", "raw", [b["code"]],
            ("Process red cherry" if red else f"Mill {PNAME[b['product']]}") + (" (micro-lot)" if b["kind"] == "MICRO" else ""),
            " · ".join(x for x in (b["code"], b["loc"], b["pos"], b["m"] is not None and f"{f(b['m'])} % moisture") if x),
            b["kg"], b["t"], b["product"], "Red cherry over a day old" if red and a > 1 else None,
            "Start processing" if red else "Start milling",
            {"kind": "WET" if red else "DRY",
             "method": ((last_method if last_method in proc["wet_methods"] else None) or (proc["wet_methods"] or ["WASHED"])[0]) if red else None,
             "kg": f(b["kg"])},
            {"max_kg": f(b["kg"]), "methods": proc["wet_methods"]},
        ))

    # --- 4. sent from the store, waiting for the mill to receive it
    for r in (await q("""
        SELECT r.code, r.kind, r.method, r.product_in, r.input_kg, r.started_at FROM mill_runs r WHERE r.status = 'ISSUED' ORDER BY r.started_at
    """)).mappings():
        tasks.append(_task(
            f"recv:{r['code']}", "mill_receive", "wet" if r["kind"] == "WET" else "dry", [r["code"]],
            f"Receive at the mill: {PNAME.get(r['product_in'], '')}", f"{r['code']} · sent by the store, weigh it in",
            r["input_kg"], r["started_at"], r["product_in"], "Sent over a day ago" if (age_days(r["started_at"]) or 0) > 1 else None,
            "Receive", {"received_kg": f(r["input_kg"])}, {"run": r["code"], "kind": r["kind"], "sent_kg": f(r["input_kg"])},
        ))

    # --- store: moisture checks on the store's schedule, and anything too wet
    from apps.api.src.modules.procurement.store import MOISTURE_LIMITS, load_schedule
    every = await load_schedule(db)
    for b in (await q("""
        SELECT b.code, b.product, b.kg, b.last_moisture_pct AS m, b.last_checked_at AS t, b.created_at, p.code AS pos, l.name AS loc
        FROM stock_batches b JOIN stock_locations l ON l.id = b.location_id LEFT JOIN store_positions p ON p.id = b.position_id
        WHERE b.status = 'IN_STOCK' AND b.kg > 0 AND b.position_id IS NOT NULL AND b.product = ANY(CAST(:prods AS text[]))
          AND (b.last_checked_at IS NULL OR b.last_checked_at < now() - make_interval(days => :d)
               OR b.last_moisture_pct > (CASE b.product WHEN 'DRY_CHERRY' THEN 12.5 WHEN 'PARCHMENT' THEN 12.5 ELSE 12.5 END))
        ORDER BY b.last_checked_at NULLS FIRST LIMIT 60
    """, {"prods": list(MOISTURE_LIMITS), "d": every})).mappings():
        mlim = MOISTURE_LIMITS[b["product"]]
        wet = b["m"] is not None and float(b["m"]) > mlim[1]
        watch = b["m"] is not None and float(b["m"]) > mlim[0]
        tasks.append(_task(
            f"moist:{b['code']}", "moisture", "store", [b["code"]],
            f"Moisture check: {PNAME[b['product']]}",
            " · ".join(x for x in (b["code"], b["pos"], b["m"] is not None and f"last {f(b['m'])} %",
                                    f"checked {age_days(b['t'])} d ago" if b["t"] else "never checked") if x),
            b["kg"], b["t"] or b["created_at"], b["product"],
            "Too wet: re-dry and check again" if wet else "Getting damp: keep an eye on it" if watch else None,
            "Take readings", {"readings": []}, {"limits": list(mlim), "every_days": every},
        ))

    # --- 4/5. mill runs under way
    runs = (await q("""
        SELECT r.code, r.kind, r.method, r.product_in, r.status, r.input_kg, r.checked_kg, r.moisture_pct, r.start_moisture_pct,
               r.target_moisture_pct, r.fermentation_hours, r.started_at, r.ready_at,
               (SELECT AVG(COALESCE(b.last_moisture_pct, b.moisture_pct)) FROM mill_run_inputs i JOIN stock_batches b ON b.id = i.batch_id
                 WHERE i.run_id = r.id) AS in_m
        FROM mill_runs r WHERE r.status IN ('CHECK', 'PROCESSING', 'DRYING', 'READY') ORDER BY r.started_at
    """)).mappings().all()
    last_ferm = (await q("SELECT fermentation_hours FROM mill_runs WHERE fermentation_hours IS NOT NULL ORDER BY started_at DESC LIMIT 1")).scalar()
    for r in runs:
        stage = "wet" if r["kind"] == "WET" else "dry"
        name = f"{nice(r['method'])} process" if r["kind"] == "WET" else f"Hulling {PNAME.get(r['product_in'], '')}"
        base = {"run": r["code"], "kind": r["kind"], "method": r["method"], "product_in": r["product_in"],
                "input_kg": f(r["input_kg"]), "target": f(r["target_moisture_pct"])}
        if r["status"] == "PROCESSING":
            tasks.append(_task(f"run:{r['code']}", "process", stage, [r["code"]], name, f"{r['code']} · pulping and fermentation",
                               r["input_kg"], r["started_at"], r["product_in"], None, "Fermentation done, start drying",
                               {"fermentation_hours": f(last_ferm) or 36}, base))
        elif r["status"] in ("CHECK", "DRYING"):
            guess = f(r["moisture_pct"]) or f(r["in_m"]) or 12.0
            late = r["status"] == "CHECK" and (age_days(r["started_at"]) or 0) > 1
            tasks.append(_task(
                f"run:{r['code']}", "check", stage, [r["code"]], name,
                f"{r['code']} · " + ("weigh and take moisture before milling" if r["status"] == "CHECK" else f"drying, last {f(r['moisture_pct'])} %"),
                r["input_kg"], r["started_at"], r["product_in"], "Not checked for over a day" if late else None,
                "Record moisture", {"readings": [guess, guess, guess], "kg": f(r["checked_kg"]) or f(r["input_kg"]) if r["status"] == "CHECK" else None},
                base | {"first": r["status"] == "CHECK"},
            ))
        else:  # READY: weigh the outputs, split filled from this mill's own history
            key = (r["kind"], r["product_in"]) if r["kind"] == "DRY" else ("WET", r["method"] or "WASHED")
            hist = (await q("""
                SELECT o.grade, SUM(o.kg) / NULLIF(SUM(SUM(o.kg)) OVER (), 0) AS share_out, SUM(o.kg) AS kg
                FROM mill_outputs o JOIN mill_runs x ON x.id = o.run_id
                WHERE x.status = 'DONE' AND x.kind = :k AND x.product_in = :p AND COALESCE(x.method, '') = COALESCE(CAST(:m AS text), '')
                GROUP BY o.grade
            """, {"k": r["kind"], "p": r["product_in"], "m": r["method"]})).mappings().all()
            ins = (await q("""
                SELECT COALESCE(SUM(x.input_kg), 0) FROM mill_runs x
                WHERE x.status = 'DONE' AND x.kind = :k AND x.product_in = :p AND COALESCE(x.method, '') = COALESCE(CAST(:m AS text), '')
            """, {"k": r["kind"], "p": r["product_in"], "m": r["method"]})).scalar()
            if hist and ins:
                # older runs were graded 18+ / 16-17 / 14-15 / below 14: fold them into today's 17 / 16 / 15 / rejects
                old = {"SCREEN_18": "SCREEN_17", "SCREEN_14": "SCREEN_15", "SCREEN_LOW": "REJECT"}
                split = {}
                for h in hist:
                    g = old.get(h["grade"], h["grade"])
                    split[g] = split.get(g, 0.0) + float(h["kg"]) / float(ins)
                learned = True
            else:
                split = yields_f.get(f"{key[0]}:{key[1]}") or DEFAULT_SPLIT.get(key, {})
                learned = False
            base_kg = f(r["checked_kg"]) or f(r["input_kg"])
            tasks.append(_task(
                f"run:{r['code']}", "finish", stage, [r["code"]], name,
                f"{r['code']} · ready at {f(r['moisture_pct'])} % — weigh what came out", r["input_kg"], r["ready_at"] or r["started_at"],
                r["product_in"], "Ready: weigh the output and finish", "Weigh out",
                {"outputs": {g: round(base_kg * s, 1) for g, s in split.items()}},
                base | {"base_kg": base_kg, "learned": learned},
            ))

    # --- 6. roast green coffee
    lastr = (await q("SELECT level, operator FROM roasts ORDER BY roasted_at DESC LIMIT 1")).mappings().first()
    loss_by = {r[0]: f(r[1]) for r in (await q("SELECT level, AVG(loss_pct) FROM roasts GROUP BY level")).all()}
    green = (await q("""
        SELECT b.code, b.kg, b.grade, b.process_method, b.created_at AS t, loc.name AS loc, p.label AS pos
        FROM stock_batches b LEFT JOIN stock_locations loc ON loc.id = b.location_id LEFT JOIN store_positions p ON p.id = b.position_id
        WHERE b.status = 'IN_STOCK' AND b.product = 'GREEN_BEANS' AND b.kg >= 0.1 AND COALESCE(b.grade, '') <> 'REJECT'
        ORDER BY array_position(ARRAY['SCREEN_17','SCREEN_18','SCREEN_16','SCREEN_15','SCREEN_14','SCREEN_LOW','REJECT'], b.grade::text), b.created_at
    """)).mappings().all()
    level = (lastr or {}).get("level") or "MEDIUM"
    for b in green:
        if b["code"] in unplaced:
            continue
        charge = round(min(float(lim["roaster_capacity_kg"]), f(b["kg"])), 2)
        tasks.append(_task(
            f"roast:{b['code']}", "roast", "green", [b["code"]], f"Roast {nice(b['grade']) or 'green beans'}",
            " · ".join(x for x in (b["code"], b["process_method"] and nice(b["process_method"]), b["loc"], b["pos"]) if x),
            b["kg"], b["t"], "GREEN_BEANS", None, "Record a roast",
            {"kg": charge, "level": level, "loss_pct": loss_f.get(level) or LEVEL_LOSS[level], "operator": (lastr or {}).get("operator") or ""},
            {"max_kg": min(f(b["kg"]), float(lim["roaster_max_charge_kg"])), "loss_by_level": {k: loss_f.get(k) or v for k, v in LEVEL_LOSS.items()},
             "history_loss": loss_by},
        ))

    # --- 7/8. roasted coffee: resting, sample, cupping result
    last_to = (await q("SELECT sent_to FROM cupping_samples WHERE sent_to IS NOT NULL ORDER BY sent_at DESC LIMIT 1")).scalar()
    roasted = (await q("""
        SELECT b.code, b.kg, b.grade, b.roast_level, b.rest_until, b.cup_approved, b.cup_score, r.roasted_at, r.code AS roast,
               (SELECT cs.code FROM cupping_samples cs WHERE cs.batch_id = b.id ORDER BY cs.sent_at DESC LIMIT 1) AS sample
        FROM stock_batches b JOIN roasts r ON r.id = b.roast_id
        WHERE b.status = 'IN_STOCK' AND b.product = 'ROASTED_BEANS' AND b.kg > 0.0005 ORDER BY r.roasted_at
    """)).mappings().all()
    skus = [dict(s) | {"grams": f(s["grams"])} for s in (await q("SELECT code, name, grams, kind FROM pack_skus WHERE active ORDER BY sort")).mappings()]
    for b in roasted:
        if b["code"] in unplaced:
            continue
        resting = b["rest_until"] is not None and b["rest_until"] > now
        lvl = f"{nice(b['roast_level'])} roast" if b["roast_level"] else "Roasted"
        sub = " · ".join(x for x in (b["code"], lvl, b["grade"] and nice(b["grade"])) if x)
        if b["cup_approved"] is True:
            if resting:
                tasks.append(_task(f"wait:{b['code']}", "wait", "rest", [b["code"]], "Resting before packing",
                                   f"{sub} · cup {f(b['cup_score'])} · ready {iso(b['rest_until'])}", b["kg"], b["roasted_at"],
                                   "ROASTED_BEANS", None, None, {}, {"until": iso(b["rest_until"])}))
                continue
            kgv = f(b["kg"]) or 0
            use = (await q("""SELECT cr.recommended_use FROM cupping_samples cs JOIN cupping_results cr ON cr.sample_id = cs.id
                              JOIN stock_batches x ON x.id = cs.batch_id WHERE x.code = :c ORDER BY cr.decided_at DESC LIMIT 1""",
                           {"c": b["code"]})).scalar()
            g250 = next((s for s in skus if s["code"] == "BAG_250"), None)
            drip = next((s for s in skus if s["kind"] == "DRIP"), None)
            lines = {}
            if use == "DRIP_BAG" and drip:
                lines[drip["code"]] = max(1, int((kgv * 1000 - 20) // drip["grams"]))
            elif g250:
                lines["BAG_250"] = max(1, int((kgv * 1000 - 20) // 250))
            age = age_days(b["roasted_at"]) or 0
            tasks.append(_task(
                f"pack:{b['code']}", "pack", "ready", [b["code"]], f"Pack · cup score {f(b['cup_score'])}", sub, b["kg"], b["roasted_at"],
                "ROASTED_BEANS", f"Roasted {age:.0f} days ago" if age > 21 else None, "Pack it",
                {"lines": lines, "grind": "FILTER" if use in ("FILTER", "DRIP_BAG") else "WHOLE"},
                {"max_kg": kgv, "skus": skus, "use": use},
            ))
        elif b["cup_approved"] is False:
            tasks.append(_task(f"wait:{b['code']}", "rejected", "cupping", [b["code"]], "Not approved at cupping",
                               f"{sub} · score {f(b['cup_score'])}", b["kg"], b["roasted_at"], "ROASTED_BEANS",
                               "Decide: blend, sell as second grade or roast again", None, {}, {}))
        elif b["sample"] is not None and (await q("SELECT status FROM cupping_samples WHERE code = :c", {"c": b["sample"]})).scalar() == "FINAL":
            tasks.append(_task(f"wait:{b['code']}", "wait", "cupping", [b["code"]], "Cupping result waits for admin approval",
                               sub, b["kg"], b["roasted_at"], "ROASTED_BEANS", None, None, {}, {"admin": True}))
        elif b["sample"] is None:
            tasks.append(_task(
                f"sample:{b['code']}", "sample", "rest" if resting else "cupping", [b["code"]], "Send a sample to the QC grader", sub, b["kg"], b["roasted_at"],
                "ROASTED_BEANS", None if resting else ("Rested: send the sample" if (age_days(b["roasted_at"]) or 0) > 7 else None),
                "Send sample", {"grams": int(min(250, (f(b["kg"]) or 0) * 1000)), "sent_to": last_to or ""},
                {"resting": resting, "until": iso(b["rest_until"])},
            ))
    # samples waiting for a final result
    smp = (await q("""
        SELECT cs.code, cs.sent_at, cs.sent_to, cs.status, b.code AS batch, b.roast_level, b.kg,
               s.code AS session,
               (SELECT AVG(total) FROM cupping_scores x WHERE x.sample_id = cs.id AND x.role = 'GRADER') AS grader,
               (SELECT AVG(total) FROM cupping_scores x WHERE x.sample_id = cs.id AND x.role <> 'GRADER') AS class_avg,
               (SELECT COUNT(DISTINCT cupper_name) FROM cupping_scores x WHERE x.sample_id = cs.id AND x.role <> 'GRADER') AS cuppers,
               (SELECT array_agg(DISTINCT n) FROM cupping_scores x, unnest(x.notes) n WHERE x.sample_id = cs.id AND x.role = 'GRADER') AS notes
        FROM cupping_samples cs JOIN stock_batches b ON b.id = cs.batch_id
        LEFT JOIN LATERAL (SELECT s.code FROM cupping_session_samples ss JOIN cupping_sessions s ON s.id = ss.session_id
                           WHERE ss.sample_id = cs.id ORDER BY s.created_at DESC LIMIT 1) s ON true
        WHERE cs.status <> 'FINAL' ORDER BY cs.sent_at
    """)).mappings().all()
    for s in smp:
        score = f(s["grader"]) if s["grader"] is not None else f(s["class_avg"])
        a = age_days(s["sent_at"]) or 0
        tasks.append(_task(
            f"final:{s['code']}", "final", "cupping", [s["code"], s["batch"]], "Cupping result",
            " · ".join(x for x in (s["code"], s["batch"], s["sent_to"] and f"with {s['sent_to']}",
                                   s["session"] and f"session {s['session']}") if x),
            None, s["sent_at"], "ROASTED_BEANS", f"Out {a:.0f} days without a result" if a > 7 else None,
            "Approve result" if score is not None else None,
            {"final_score": round(score * 4) / 4 if score is not None else None, "approved": (score or 0) >= 80,
             "use": LEVEL_USE.get(s["roast_level"] or "", "OMNI"), "notes": list(s["notes"] or [])},
            {"session": s["session"], "grader": f(s["grader"]), "class_avg": f(s["class_avg"]), "cuppers": s["cuppers"]},
        ))

    # packed stock, ready for Sales (no job here: Sales takes it from these packs)
    for p in (await q("""
        SELECT k.sku, s.name, s.kind, k.grind, SUM(k.units_left) AS units, SUM(k.units_left * s.grams) / 1000.0 AS kg,
               MIN(k.best_before) AS bb, MIN(k.created_at) AS since, COUNT(*) AS packs
        FROM packs k JOIN pack_skus s ON s.code = k.sku
        WHERE k.units_left > 0 GROUP BY k.sku, s.name, s.kind, k.grind, s.sort ORDER BY s.sort, k.grind
    """)).mappings():
        grind = "filter grind" if p["kind"] == "DRIP" else {"WHOLE": "whole bean", "ESPRESSO": "espresso grind", "FILTER": "filter grind",
                                                            "FRENCH_PRESS": "french press grind"}.get(p["grind"], p["grind"])
        tasks.append(_task(f"sell:{p['sku']}:{p['grind']}", "sell", "packed", [p["sku"]], f"{int(p['units'])} × {p['name']}",
                           f"{grind} · best before {p['bb']:%d %b %Y}" if p["bb"] else grind, p["kg"], p["since"], "ROASTED_BEANS",
                           None, None, {}, {"units": int(p["units"]), "sku": p["sku"], "grind": p["grind"]}))

    # anything held for a manager: the job says so, and the manager can sign it off on the same screen
    held = (await q("SELECT code, kind, ref_code, title FROM approvals WHERE status = 'PENDING'")).mappings().all()
    for t in tasks:
        a = next((h for h in held if h["ref_code"] and h["ref_code"] in t["codes"]), None)
        if a:
            t["data"]["approval"] = {"code": a["code"], "kind": a["kind"], "title": a["title"]}

    order = {k: i for i, (k, *_) in enumerate(STAGES)}
    tasks.sort(key=lambda t: (t["action"] is None, t["urgent"] is None, order.get(t["stage"], 99), -(t["age_days"] or 0)))
    counts = {}
    for t in tasks:
        if t["action"]:
            counts[t["stage"]] = counts.get(t["stage"], 0) + 1
    return {"as_of": iso(now), "tasks": tasks, "counts": counts, "locations": locations, "skus": skus,
            "stages": [{"key": k, "title": t} for k, t, *_ in STAGES]}
