import json
from datetime import datetime, timezone
from decimal import Decimal
from typing import Dict, Any
from uuid import UUID
from fastapi import HTTPException
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import text
from apps.api.src.modules.procurement.schemas import IntakeCreateRequest, QCInspectionSubmission
from apps.workers.tasks import send_intake_receipt_sms
from apps.api.src.modules.procurement.payments import settle_at_intake, LOT_PAID_SQL
from apps.api.src.modules.procurement.governance import setting, check_rate

# Moisture (M1 meter) and defect limits for the dry products.
# Mirror of DRY_RULES in apps/web/src/lib/grading.ts: change both together.
DRY_RULES = {
    "DRY_CHERRY":  {"moist_a": (Decimal("9.0"), Decimal("12.5")), "moist_b": (Decimal("8.0"), Decimal("14.0")), "defect_a": Decimal("5"), "defect_b": Decimal("10")},
    "PARCHMENT":   {"moist_a": (Decimal("9.5"), Decimal("12.5")), "moist_b": (Decimal("9.0"), Decimal("13.5")), "defect_a": Decimal("3"), "defect_b": Decimal("6")},
    "GREEN_BEANS": {"moist_a": (Decimal("9.5"), Decimal("12.5")), "moist_b": (Decimal("9.0"), Decimal("13.0")), "defect_a": Decimal("3"), "defect_b": Decimal("8")},
}
MIN_MOISTURE_READINGS = 3


class ProcurementEngine:
    def __init__(self, db: AsyncSession):
        self.db = db

    async def _existing_intake(self, client_ref: str):
        """Return the stored intake for this device record, if it was already synced."""
        row = (await self.db.execute(text(f"""
            SELECT l.id, l.master_lot_code, s.supplier_code, s.full_name AS farmer_name,
                   l.net_weight_kg, l.assigned_grade, l.rate_per_kg_npr, l.total_payout_npr, l.status,
                   COALESCE(p.paid, 0) AS paid_total,
                   l.total_payout_npr - COALESCE(p.paid, 0) AS balance_due_npr
            FROM intake_lots l JOIN suppliers s ON s.id = l.supplier_id
            LEFT JOIN ({LOT_PAID_SQL}) p ON p.intake_lot_id = l.id
            WHERE l.client_ref = :ref
        """), {"ref": client_ref})).mappings().first()
        if not row:
            return None
        out = dict(row)
        out["qr_tag_content"] = f"https://ximalayacoffee.com/lot/{row['master_lot_code']}"
        return out

    async def register_cherry_intake(self, req: IntakeCreateRequest, operator_username: str) -> Dict[str, Any]:
        # A tablet may retry the same record after a network drop: never book it twice.
        existing = await self._existing_intake(req.idempotency_key)
        if existing:
            return existing

        supp_query = text("SELECT id, entity_id, supplier_code, full_name, phone_number FROM suppliers WHERE id = :supp_id")
        supp_row = (await self.db.execute(supp_query, {"supp_id": req.supplier_id})).mappings().first()
        if not supp_row:
            raise HTTPException(status_code=404, detail="Registered Supplier ID not found.")

        g = await setting(self.db, "grade_rules")
        a_plus, b_x, c_x = Decimal(str(g["a_premium_npr"])), Decimal(str(g["b_factor"])), Decimal(str(g["c_factor"]))
        now_utc = datetime.now(timezone.utc)
        elapsed_hours = (now_utc - req.harvest_timestamp).total_seconds() / 3600.0
        is_transit_overdue = elapsed_hours > 8.0

        moisture_pct = None
        readings = [Decimal(str(m)) for m in (req.moisture_readings or [])]
        if req.raw_variety != "RED_CHERRY":
            # Dry cherry, parchment, green bean: graded on moisture (M1 meter average) and defects.
            is_transit_overdue = False
            rule = DRY_RULES.get(req.raw_variety)
            if rule is None:
                assigned_grade = "UNGRADED"
                final_rate = req.base_rate_npr.quantize(Decimal("0.01"))
                status_tag = "AWAITING_STORE_QC"
            else:
                if len(readings) < MIN_MOISTURE_READINGS:
                    raise HTTPException(
                        status_code=422,
                        detail=f"{req.raw_variety} needs at least {MIN_MOISTURE_READINGS} moisture readings.",
                    )
                if any(m < 5 or m > 75 for m in readings):
                    raise HTTPException(status_code=422, detail="Moisture readings must be between 5% and 75%.")
                moisture_pct = (sum(readings) / len(readings)).quantize(Decimal("0.1"))
                in_a = rule["moist_a"][0] <= moisture_pct <= rule["moist_a"][1]
                in_b = rule["moist_b"][0] <= moisture_pct <= rule["moist_b"][1]
                if in_a and req.defect_pct <= rule["defect_a"]:
                    assigned_grade = "GRADE_A"
                    final_rate = req.base_rate_npr.quantize(Decimal("0.01"))
                    status_tag = "DRY_SPECIALTY_ELIGIBLE"
                elif in_b and req.defect_pct <= rule["defect_b"]:
                    assigned_grade = "GRADE_B"
                    final_rate = (req.base_rate_npr * b_x).quantize(Decimal("0.01"))
                    status_tag = "STANDARD_COMMERCIAL"
                else:
                    assigned_grade = "GRADE_C"
                    final_rate = (req.base_rate_npr * c_x).quantize(Decimal("0.01"))
                    status_tag = "NEEDS_REDRYING" if moisture_pct > rule["moist_b"][1] else "REJECT_BULK_ONLY"
        elif not is_transit_overdue and req.brix_reading >= Decimal("18.0") and req.floaters_pct <= Decimal("5.0") and req.defect_pct <= Decimal("3.0"):
            assigned_grade = "GRADE_A"
            final_rate = req.base_rate_npr + a_plus
            status_tag = "WET_MILL_SPECIALTY_ELIGIBLE"
        elif req.brix_reading >= Decimal("15.0") and req.floaters_pct <= Decimal("12.0"):
            assigned_grade = "GRADE_B"
            final_rate = (req.base_rate_npr * b_x).quantize(Decimal("0.01"))
            status_tag = "STANDARD_COMMERCIAL"
        else:
            assigned_grade = "GRADE_C"
            final_rate = (req.base_rate_npr * c_x).quantize(Decimal("0.01"))
            status_tag = "REJECT_BULK_ONLY"

        if is_transit_overdue:
            status_tag = "DELAYED_TRANSIT_COMMERCIAL"

        net_kg = (req.gross_weight_kg - req.tare_weight_kg).quantize(Decimal("0.001"))
        grade_rate = final_rate  # what the grade rules alone would pay (kept for comparison)
        rate_basis = "GRADE"
        if req.agreed_rate_npr is not None:
            final_rate = req.agreed_rate_npr.quantize(Decimal("0.01"))
            rate_basis = "NEGOTIATED"
        total_payout_npr = (net_kg * final_rate).quantize(Decimal("0.01"))

        count_query = text("SELECT COUNT(*) FROM intake_lots WHERE master_lot_code LIKE :pattern")
        seq_num = (await self.db.execute(count_query, {"pattern": f"LOT-{req.fiscal_year}-NPL-%"})).scalar() or 0
        master_lot_code = f"LOT-{req.fiscal_year}-NPL-{(seq_num + 1):06d}"

        insert_query = text("""
            INSERT INTO intake_lots (
                master_lot_code, entity_id, supplier_id, plot_id, raw_variety,
                harvest_timestamp, intake_timestamp, gross_weight_kg, tare_weight_kg,
                brix_reading, floaters_pct, defect_pct, assigned_grade, rate_per_kg_npr, status, client_ref,
                moisture_pct, moisture_readings, rate_basis, grade_rate_npr
            ) VALUES (
                :lot_code, :entity_id, :supp_id, :plot_id, :raw_variety,
                :harvest_ts, :intake_ts, :gross_kg, :tare_kg,
                :brix, :floaters, :defects, :grade, :rate, :status, :client_ref,
                :moisture_pct, CAST(:moisture_readings AS jsonb), :rate_basis, :grade_rate
            ) RETURNING id;
        """)

        result = await self.db.execute(insert_query, {
            "lot_code": master_lot_code, "entity_id": supp_row["entity_id"], "supp_id": supp_row["id"],
            "plot_id": req.plot_id, "raw_variety": req.raw_variety, "harvest_ts": req.harvest_timestamp,
            "intake_ts": now_utc, "gross_kg": req.gross_weight_kg, "tare_kg": req.tare_weight_kg,
            "brix": req.brix_reading, "floaters": req.floaters_pct, "defects": req.defect_pct,
            "grade": assigned_grade, "rate": final_rate, "status": status_tag,
            "client_ref": req.idempotency_key,
            "moisture_pct": moisture_pct,
            "rate_basis": rate_basis,
            "grade_rate": grade_rate,
            "moisture_readings": json.dumps([float(m) for m in readings]) if readings else None,
        })
        lot_id = result.scalar()
        dens = [float(d) for d in (req.density_readings or []) if d and d > 0]
        if dens:
            await self.db.execute(text("""
                UPDATE intake_lots SET density_readings = CAST(:r AS jsonb), density_g_per_l = :avg WHERE id = :id
            """), {"r": json.dumps(dens), "avg": round(sum(dens) / len(dens), 1), "id": lot_id})
        delivery = await self._delivery(req, lot_id, master_lot_code, net_kg, supp_row, now_utc)
        # a rate outside the price board is flagged for the admin; paying it later waits for approval
        await check_rate(self.db, lot_code=master_lot_code, product=req.raw_variety, rate=float(final_rate),
                         kg=float(net_kg), farmer=supp_row["full_name"], by=operator_username)
        settlement = {}
        if req.payment is not None:
            settlement = await settle_at_intake(
                self.db, supplier_id=supp_row["id"], lot_id=lot_id, payout=total_payout_npr,
                method=req.payment.method, reference=req.payment.reference,
                advance_deduction=req.payment.advance_deduction_npr, client_ref=req.idempotency_key,
                paid_at=now_utc,
            )
        await self.db.commit()

        try:
            send_intake_receipt_sms.delay(
                farmer_phone=supp_row["phone_number"],
                message=(
                    f"Namaste {supp_row['full_name']}, lot {master_lot_code}: "
                    f"{net_kg} kg {assigned_grade}, Rs {total_payout_npr}. Ximalaya Coffee"
                ),
            )
        except Exception:
            pass

        return {
            "id": lot_id,
            "master_lot_code": master_lot_code,
            "supplier_code": supp_row["supplier_code"],
            "farmer_name": supp_row["full_name"],
            "net_weight_kg": net_kg,
            "assigned_grade": assigned_grade,
            "rate_per_kg_npr": final_rate,
            "total_payout_npr": total_payout_npr,
            "status": status_tag,
            "qr_tag_content": f"https://ximalayacoffee.com/lot/{master_lot_code}",
            **settlement,
            **delivery,
        }

    async def _delivery(self, req, lot_id, lot_code, net_kg, supp_row, now_utc):
        """Who brings the sacks: to the collection point (operator or farmer), or the farmer sends them straight
        to the Central store by public vehicle; that becomes a delivery on its way, received like any truck."""
        d = req.delivery
        if d is None:
            return {}
        await self.db.execute(text("UPDATE intake_lots SET delivery_mode = :m, sacks = :s WHERE id = :id"),
                              {"m": d.mode, "s": d.sacks, "id": lot_id})
        if d.mode != "FARMER_TO_STORE":
            return {"delivery_mode": d.mode}
        from apps.api.src.modules.procurement.transfers import next_code
        store = (await self.db.execute(text(
            "SELECT id FROM stock_locations WHERE kind = 'STORE' AND active ORDER BY (name ILIKE 'Central store') DESC LIMIT 1"))).scalar()
        if not store:
            return {"delivery_mode": d.mode}
        code = await next_code(self.db, "consignments", "CON")
        cid = (await self.db.execute(text("""
            INSERT INTO consignments (code, kind, from_location_id, to_location_id, vehicle_no, carrier, driver_phone,
                                      driver_name, expected_at, sacks, notes, client_ref, dispatched_at)
            VALUES (:code, 'DIRECT', NULL, :to, :v, :car, :ph, :farmer, :exp, :sacks, :note, :cref, :at) RETURNING id
        """), {"code": code, "to": store, "v": d.vehicle_no, "car": d.carrier, "ph": d.driver_phone,
               "farmer": supp_row["full_name"], "exp": d.expected_at, "sacks": d.sacks,
               "note": (f"Brought to the store desk by the farmer ({lot_code})" if (d.carrier or "").lower().startswith("store desk") else f"Sent by the farmer from the field ({lot_code})"), "cref": f"direct-{req.idempotency_key}", "at": now_utc})).scalar()
        await self.db.execute(text("""
            INSERT INTO consignment_items (consignment_id, intake_lot_id, sent_kg, keep_separate) VALUES (:c, :l, :kg, false)
        """), {"c": cid, "l": lot_id, "kg": net_kg})
        await self.db.execute(text("UPDATE intake_lots SET lot_state = 'IN_TRANSIT', current_location_id = NULL WHERE id = :id"),
                              {"id": lot_id})
        return {"delivery_mode": d.mode, "consignment_code": code}
