"""One-off import: 31 parchment lots bought at Gulmi PLOT-01 on 2026-06-11 (Nepal time),
rate रु 800/kg, paid in cash, sent to the Central store and put in store places (one batch per farmer).

Runs inside the API container (it uses the app's own intake, transfer and store rules):
    docker compose exec -T api python - < import_gulmi_20260611.py
Safe to run again: farmers, lots, the delivery and the receipt are each recorded only once.
Set DRY_RUN=1 to only check (nothing is written).
"""
import asyncio
import json
import os
import sys
from datetime import datetime, timedelta, timezone
from decimal import Decimal

from fastapi import HTTPException
from sqlalchemy import text

from apps.api.src.core.database import AsyncSessionLocal
from apps.api.src.modules.procurement.schemas import IntakeCreateRequest, IntakePayment
from apps.api.src.modules.procurement.service import ProcurementEngine
from apps.api.src.modules.procurement import transfers as tr

NPT = timezone(timedelta(hours=5, minutes=45))
DAY = datetime(2026, 6, 11, tzinfo=NPT)
PLACE = "Gulmi PLOT-01"
RATE = Decimal("800")
TAG = "gulmi-20260611"
DRY_RUN = os.getenv("DRY_RUN") == "1"

# Farmer_ID, Farmer_Name, net kg (purchase), received kg, moisture readings, density readings (g/L)
ROWS = [
    ("F001", "F1", "31.80", "31.80", [10.3, 10.2, 10.3, 10.4, 10.2], [242, 491, 513, 522, 476]),
    ("F002", "F2", "31.40", "31.40", [10.4, 10.4, 10.3, 10.4, 10.2], [475, 466, 470, 475, 470]),
    ("F003", "F3", "24.80", "24.80", [10.5, 10.7, 10.8, 10.4, 10.7], [483, 483, 482, 483, 479]),
    ("F004", "F4", "24.00", "24.00", [10.5, 10.1, 10.0, 10.6, 10.4], [481, 485, 479, 481, 483]),
    ("F005", "F5", "31.36", "31.36", [10.2, 10.4, 10.4, 10.7, 10.7], [216, 468, 473, 447, 473]),
    ("F006", "F6", "29.45", "29.45", [10.3, 10.5, 10.3, 10.4, 10.4], [462, 472, 482, 487, 475]),
    ("F007", "F7", "31.84", "31.84", [10.1, 10.4, 9.9, 10.3, 10.6], [489, 493, 451, 468, 496]),
    ("F008", "F8", "22.43", "22.43", [11.2, 11.1, 11.1, 13.2], [488, 483, 496, 487, 469]),
    ("F009", "F9", "25.65", "25.65", [10.9, 13.3, 11.2, 13.7, 13.0], [472, 475, 477, 487, 479]),
    ("F010", "F10", "21.63", "21.63", [10.3, 10.5, 10.3, 10.3, 10.5], [218, 213, 216, 217, 217]),
    ("F011", "F11", "28.20", "28.20", [10.8, 10.9, 11.0, 10.5, 10.6], [214, 219, 217, 217, 219]),
    ("F012", "F12", "22.33", "22.33", [10.3, 10.2, 10.3, 10.3, 10.1], [479, 473, 478, 468, 472]),
    ("F013", "F13", "24.90", "24.90", [10.5, 10.5, 10.4, 10.5, 10.1], [228, 236, 244, 249, 238]),
    ("F014", "F14", "23.33", "23.33", [10.9, 13.8, 15.4, 16.9, 16.3], [240, 240, 504, 539, 527]),
    ("F015", "F15", "24.57", "24.57", [10.4, 10.3, 10.4, 10.4, 10.4], [489, 486, 473, 477, 484]),
    ("F016", "F16", "20.95", "20.95", [10.6, 10.2, 10.3, 10.5, 10.5], [489, 478, 483, 479, 483]),
    ("F017", "F17", "13.08", "13.08", [10.9, 11.2, 10.9, 11.2, 10.9], [484, 487, 483, 484, 282]),
    ("F018", "F18", "16.54", "16.54", [13.8, 13.2, 13.6, 11.1, 11.0], [486, 483, 476, 481, 481]),
    ("F019", "F19", "10.38", "10.38", [10.6, 10.7, 10.7, 10.6, 10.8], [481, 481, 485, 503]),
    ("F020", "F20", "12.96", "12.96", [10.2, 10.2, 10.2, 10.4, 10.4], [486, 481, 475, 485, 479]),
    ("F021", "F21", "12.59", "12.59", [10.5, 10.4, 10.5, 10.9, 10.5], [481, 481, 486, 482, 483]),
    ("F022", "F22", "11.97", "11.97", [10.4, 10.5, 10.4, 10.4, 10.4], [479, 480, 487, 480, 483]),
    ("F023", "F23", "14.04", "14.04", [13.2, 13.2, 13.2, 13.2, 13.1], [485, 482, 482, 482, 484]),
    ("F024", "F24", "12.64", "12.64", [13.2, 13.0, 13.4, 13.5, 11.3], [484, 482, 485, 479, 481]),
    ("F025", "F25", "16.06", "16.06", [10.5, 10.4, 10.4, 10.5, 10.6], [477, 482, 481, 481, 482]),
    ("F026", "F26", "16.62", "16.62", [11.1, 11.4, 10.9, 11.0, 10.8], [229, 478, 488, 478, 483]),
    ("F027", "F27", "11.70", "11.70", [10.4, 10.3, 10.4, 10.6, 10.4], [488, 483, 482, 482, 481]),
    ("F028", "F28", "18.10", "18.10", [10.6, 10.7, 10.5, 10.6, 10.6], [476, 480, 480, 471, 467]),
    ("F029", "F29", "18.11", "18.11", [10.5, 10.5, 10.3, 10.2, 10.3], [482, 480, 480, 481, 478]),
    ("F030", "F30", "16.42", "16.42", [10.4, 10.5, 10.4, 10.3, 10.4], [484, 476, 482, 483, 483]),
    ("F031", "F31", "12.52", "12.52", [10.5, 10.4, 10.6, 10.5, 10.7], [479, 479, 480, 483, 483]),
]


# same columns the app fills when a farmer is registered (no phone or altitude in the sheet)
NEW_FARMER = """
    INSERT INTO suppliers (entity_id, supplier_code, supplier_type, full_name, phone_number, district, altitude_masl,
                           payment_method_pref, name_on_bag_consent, created_at)
    VALUES (:e, :c, 'FARMER', :n, '', 'Gulmi', 0, 'CASH', false, :t) RETURNING id
"""


def say(*a):
    print(*a, flush=True)


async def main():
    total = sum(Decimal(r[2]) for r in ROWS)
    say(f"== {len(ROWS)} parchment lots, {total} kg, रु {RATE}/kg = रु {total * RATE:,.2f}, bought {DAY:%Y-%m-%d} at {PLACE}")
    async with AsyncSessionLocal() as db:
        q = lambda sql, p=None: db.execute(text(sql), p or {})

        # -- the place and the store
        store = (await q("SELECT id, name FROM stock_locations WHERE kind = 'STORE' AND active ORDER BY (name ILIKE 'Central store') DESC LIMIT 1")).mappings().first()
        if not store:
            sys.exit("!! No active store location found.")
        point = (await q("SELECT id FROM stock_locations WHERE name = :n", {"n": PLACE})).scalar()

        # -- room in the store, before anything is written
        free = (await q("""
            SELECT p.id, p.code, p.capacity_kg - COALESCE((SELECT SUM(b.kg) FROM stock_batches b
                   WHERE b.position_id = p.id AND b.status = 'IN_STOCK'), 0) AS free,
                   EXISTS (SELECT 1 FROM stock_batches b WHERE b.position_id = p.id AND b.status = 'IN_STOCK' AND b.product = 'PARCHMENT') AS same
            FROM store_positions p WHERE p.location_id = :s AND p.active AND p.capacity_kg IS NOT NULL
            ORDER BY same DESC, p.code
        """, {"s": store["id"]})).mappings().all()
        room = {r["id"]: float(r["free"]) for r in free}
        codes = {r["id"]: r["code"] for r in free}
        order = [r["id"] for r in free]
        say(f"== {store['name']}: {len(order)} places, {sum(max(v, 0) for v in room.values()):.1f} kg free")

        already = (await q("SELECT status, code FROM consignments WHERE client_ref = :c", {"c": f"{TAG}-dispatch"})).mappings().first()
        if not already and sum(max(v, 0) for v in room.values()) < float(total):
            sys.exit(f"!! Not enough free store places for {total} kg. Add places in Central store → Edit layout first.")
        entity = (await q("SELECT id FROM operating_entities WHERE code = 'XCC_PROCUREMENT'")).scalar() \
            or (await q("SELECT entity_id FROM suppliers WHERE entity_id IS NOT NULL GROUP BY 1 ORDER BY COUNT(*) DESC LIMIT 1")).scalar()
        if not entity:
            sys.exit("!! The procurement company (XCC_PROCUREMENT) is not set up in the database.")
        if DRY_RUN:
            # try writing one farmer, then take it back, so a missing field shows up here and not half way
            await q(NEW_FARMER, {"n": "dry-run", "c": "DRYRUN-0001", "e": entity, "t": DAY})
            await db.rollback()
            say("== DRY_RUN=1: checks passed (a test farmer could be written), nothing kept.")
            return

        if not point:
            point = (await q("""
                INSERT INTO stock_locations (name, kind, district, active) VALUES (:n, 'COLLECTION_POINT', 'Gulmi', true) RETURNING id
            """, {"n": PLACE})).scalar()
            await db.commit()
            say(f"   + collection point {PLACE}")


        # -- farmers and their lots
        lots = []
        eng = ProcurementEngine(db)
        for code, name, net, rec, moist, dens in ROWS:
            sid = (await q("SELECT id FROM suppliers WHERE supplier_code = :c", {"c": code})).scalar()
            if not sid:
                sid = (await q(NEW_FARMER, {"n": name, "c": code, "e": entity, "t": DAY.replace(hour=9)})).scalar()
                await db.commit()
            r = await eng.register_cherry_intake(IntakeCreateRequest(
                idempotency_key=f"{TAG}-{code}",
                supplier_id=sid,
                raw_variety="PARCHMENT",
                harvest_timestamp=datetime.now(timezone.utc),
                gross_weight_kg=Decimal(net), tare_weight_kg=Decimal("0"),
                brix_reading=Decimal("0"), floaters_pct=Decimal("0"), defect_pct=Decimal("0"),
                base_rate_npr=RATE, agreed_rate_npr=RATE,
                moisture_readings=[Decimal(str(m)) for m in moist],
                density_readings=[Decimal(str(d)) for d in dens],
                payment=IntakePayment(method="CASH", reference=f"Cash at {PLACE} {DAY:%Y-%m-%d}"),
            ), operator_username="import")
            lots.append((code, r["id"], r["master_lot_code"], Decimal(rec), moist))
            say(f"   {code} {name}: {r['master_lot_code']} · {net} kg · {r.get('assigned_grade')} · रु {r.get('total_payout_npr')}")

        # -- at the collection point on that day, then the truck to the store
        ids = [str(l[1]) for l in lots]
        await q("UPDATE intake_lots SET current_location_id = :p WHERE id = ANY(CAST(:ids AS uuid[])) AND lot_state = 'AT_COLLECTION'",
                {"p": point, "ids": ids})
        await db.commit()
        if already:
            cid = (await q("SELECT id FROM consignments WHERE client_ref = :c", {"c": f"{TAG}-dispatch"})).scalar()
        else:
            d = await tr.dispatch(tr.DispatchIn(
                client_ref=f"{TAG}-dispatch", from_location_id=point, to_location_id=store["id"],
                notes=f"Gulmi purchase {DAY:%Y-%m-%d}, {len(lots)} farmers",
                items=[tr.DispatchItem(lot_id=l[1], keep_separate=True) for l in lots],
            ), db=db)
            cid = d["id"]
            say(f"== delivery {d['code']}: {d.get('sent_kg')} kg from {PLACE} to {store['name']}")

        status = (await q("SELECT status, code FROM consignments WHERE id = :id", {"id": cid})).mappings().first()
        if status["status"] == "DISPATCHED":
            # one batch per farmer, each in a store place with room (fill a place before starting the next)
            places = {}
            for code, lot_id, lot_code, rec, moist in lots:
                pid = next((p for p in order if room[p] >= float(rec)), None)
                if not pid:
                    sys.exit(f"!! No place with room for {lot_code} ({rec} kg). Nothing was received; add store places and run again.")
                room[pid] -= float(rec)
                places[str(lot_id)] = str(pid)
            rcv = await tr.receive(cid, tr.ReceiveIn(
                received_by="import",
                note=f"Gulmi purchase {DAY:%Y-%m-%d}",
                items=[tr.ReceiveItem(lot_id=l[1], received_kg=l[3], moisture_readings=[Decimal(str(m)) for m in l[4]]) for l in lots],
                places=places,
            ), db=db)
            say(f"== received {status['code']}: {json.dumps(rcv, default=str)[:300]}")
        else:
            say(f"== delivery {status['code']} is already {status['status'].lower()}")

        # -- put the dates back to the day it really happened (Nepal time)
        lot_ids = ids
        for n, (code, lot_id, *_ ) in enumerate(lots):
            t = DAY.replace(hour=10) + timedelta(minutes=4 * n)
            await q("UPDATE intake_lots SET intake_timestamp = :t, harvest_timestamp = :t, created_at = :t WHERE id = :id", {"t": t, "id": lot_id})
            await q("UPDATE farmer_payments SET paid_at = :t WHERE intake_lot_id = :id AND voided_at IS NULL", {"t": t, "id": lot_id})
        await q("UPDATE consignments SET dispatched_at = :a, received_at = :b WHERE id = :id",
                {"a": DAY.replace(hour=14), "b": DAY.replace(hour=17), "id": cid})
        await q("""
            UPDATE stock_movements m SET at = :b FROM stock_batches b
            WHERE m.batch_id = b.id AND b.consignment_id = :id AND m.kind IN ('RECEIPT', 'PUT_AWAY', 'MOISTURE_CHECK')
        """, {"b": DAY.replace(hour=17), "id": cid})
        await q("""
            UPDATE stock_batches SET created_at = :b, last_checked_at = COALESCE(LEAST(last_checked_at, :b), last_checked_at)
            WHERE consignment_id = :id
        """, {"b": DAY.replace(hour=17), "id": cid})
        await db.commit()

        # -- what is in the store now
        rows = (await q("""
            SELECT b.code, b.kg, b.last_moisture_pct, p.code AS pos, l.master_lot_code, s.supplier_code
            FROM stock_batches b LEFT JOIN store_positions p ON p.id = b.position_id
            JOIN stock_batch_sources x ON x.batch_id = b.id JOIN intake_lots l ON l.id = x.intake_lot_id
            JOIN suppliers s ON s.id = l.supplier_id
            WHERE b.consignment_id = :id ORDER BY s.supplier_code
        """, {"id": cid})).mappings().all()
        say("== in the store:")
        for r in rows:
            say(f"   {r['supplier_code']} {r['master_lot_code']} -> {r['code']} {float(r['kg']):.2f} kg in {r['pos']} · moisture {r['last_moisture_pct']}")
        held = (await q("""
            SELECT COUNT(*) FROM approvals WHERE status = 'PENDING' AND ref_code = ANY(CAST(:c AS text[]))
        """, {"c": [l[2] for l in lots]})).scalar()
        if held:
            say(f"== {held} rate review(s) wait for a manager (रु {RATE}/kg is outside today's price board): Workspace → Manager sign-off")
        say("== done")


asyncio.run(main())
