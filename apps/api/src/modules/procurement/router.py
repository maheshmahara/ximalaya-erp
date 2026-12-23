import json
from uuid import UUID
from typing import List
from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from apps.api.src.core.database import get_db_session
from apps.api.src.modules.procurement.schemas import (
    IntakeCreateRequest, IntakeRecordResponse, SupplierResponse, PlotResponse, SupplierCreateRequest,
)
from apps.api.src.modules.procurement.service import ProcurementEngine
from apps.api.src.modules.procurement.payments import router as payments_router, LOT_PAID_SQL, ADVANCE_SQL
from apps.api.src.modules.procurement.transfers import router as transfers_router
from apps.api.src.modules.procurement.store import router as store_router
from apps.api.src.modules.procurement.milling import router as milling_router
from apps.api.src.modules.procurement.farmmap import router as farmmap_router
from apps.api.src.modules.procurement.roasting import router as roasting_router
from apps.api.src.modules.procurement.roaster_live import router as roaster_live_router
from apps.api.src.modules.procurement.cupping import router as cupping_router
from apps.api.src.modules.procurement.packing import router as packing_router
from apps.api.src.modules.procurement.hub import router as hub_router
from apps.api.src.modules.procurement.flow import router as flow_router
from apps.api.src.modules.procurement.insights import router as insights_router

router = APIRouter(prefix="/procurement", tags=["Procurement & Inbound QC"])
router.include_router(payments_router)
router.include_router(transfers_router)
router.include_router(store_router)
router.include_router(milling_router)
router.include_router(farmmap_router)
router.include_router(roasting_router)
router.include_router(roaster_live_router)
router.include_router(cupping_router)
router.include_router(packing_router)
router.include_router(hub_router)
router.include_router(flow_router)
router.include_router(insights_router)


@router.post("/intakes", response_model=IntakeRecordResponse, status_code=status.HTTP_201_CREATED)
async def create_gate_intake(payload: IntakeCreateRequest, db: AsyncSession = Depends(get_db_session)):
    engine = ProcurementEngine(db)
    return await engine.register_cherry_intake(payload, operator_username="gate_operator_1")


@router.get("/suppliers", response_model=List[SupplierResponse])
async def list_registered_suppliers(district: str = Query(None), db: AsyncSession = Depends(get_db_session)):
    sql = (
        "SELECT s.id, s.supplier_code, s.full_name, s.phone_number, s.supplier_type, s.district, s.altitude_masl, "
        "s.payment_method_pref, s.name_on_bag_consent, "
        "COALESCE(a.outstanding, 0)::float AS advance_outstanding, "
        "COALESCE((SELECT SUM(l.total_payout_npr - COALESCE(p.paid, 0)) FROM intake_lots l "
        f"LEFT JOIN ({LOT_PAID_SQL}) p ON p.intake_lot_id = l.id WHERE l.supplier_id = s.id), 0)::float AS balance_due "
        f"FROM suppliers s LEFT JOIN ({ADVANCE_SQL}) a ON a.supplier_id = s.id"
    )
    params = {}
    if district:
        sql += " WHERE s.district = :district"
        params["district"] = district
    sql += " ORDER BY s.full_name"
    result = await db.execute(text(sql), params)
    return result.mappings().all()


@router.get("/suppliers/{supplier_id}/plots", response_model=List[PlotResponse])
async def list_supplier_plots(supplier_id: UUID, db: AsyncSession = Depends(get_db_session)):
    result = await db.execute(
        text(
            "SELECT id, plot_label, area_hectares, altitude_masl, is_eudr_verified, "
            "ST_Y(location_point) AS latitude, ST_X(location_point) AS longitude "
            "FROM farm_plots WHERE supplier_id = :sid ORDER BY plot_label"
        ),
        {"sid": supplier_id},
    )
    return result.mappings().all()


@router.post("/suppliers", response_model=SupplierResponse, status_code=status.HTTP_201_CREATED)
async def register_supplier(req: SupplierCreateRequest, db: AsyncSession = Depends(get_db_session)):
    """Register a new farmer (and optionally their first plot) from the field."""
    dup = (await db.execute(
        text("SELECT full_name, supplier_code FROM suppliers WHERE phone_number = :p"), {"p": req.phone_number}
    )).mappings().first()
    if dup:
        raise HTTPException(
            status_code=409,
            detail=f"{dup['full_name']} ({dup['supplier_code']}) is already registered with this phone number.",
        )

    entity_id = (await db.execute(
        text("SELECT id FROM operating_entities WHERE code = 'XCC_PROCUREMENT'")
    )).scalar()
    if not entity_id:
        raise HTTPException(status_code=500, detail="Procurement company (XCC_PROCUREMENT) is not set up in the database.")

    prefix = "F-" + "".join(ch for ch in req.district.upper() if ch.isalpha())[:3] + "-"
    last = (await db.execute(
        text("SELECT supplier_code FROM suppliers WHERE supplier_code LIKE :pat ORDER BY supplier_code DESC LIMIT 1"),
        {"pat": prefix + "%"},
    )).scalar()
    try:
        seq = int(last.rsplit("-", 1)[1]) + 1 if last else 1
    except ValueError:
        seq = 1
    code = f"{prefix}{seq:04d}"

    row = (await db.execute(text("""
        INSERT INTO suppliers (entity_id, supplier_code, supplier_type, full_name, phone_number, district,
                               altitude_masl, payment_method_pref, name_on_bag_consent)
        VALUES (:entity, :code, :type, :name, :phone, :district, :alt, :pay, :consent)
        RETURNING id, supplier_code, full_name, phone_number, supplier_type, district, altitude_masl,
                  payment_method_pref, name_on_bag_consent
    """), {
        "entity": entity_id, "code": code, "type": req.supplier_type, "name": req.full_name.strip(),
        "phone": req.phone_number, "district": req.district.strip().title(), "alt": req.altitude_masl,
        "pay": req.payment_method_pref, "consent": req.name_on_bag_consent,
    })).mappings().first()

    has_point = req.plot_lat is not None and req.plot_lng is not None
    boundary_gj = None
    if req.plot_boundary:
        ring = []
        for pair in req.plot_boundary:
            if len(pair) != 2 or not (26.0 <= pair[0] <= 31.0 and 80.0 <= pair[1] <= 88.5):
                raise HTTPException(status_code=422, detail="Boundary corners must be [lat, lng] points inside Nepal.")
            ring.append([pair[1], pair[0]])  # GeoJSON order is [lng, lat]
        ring.append(ring[0])  # close the ring
        boundary_gj = json.dumps({"type": "Polygon", "coordinates": [ring]})
        ok = (await db.execute(
            text("SELECT ST_IsValid(ST_SetSRID(ST_GeomFromGeoJSON(:gj), 4326))"), {"gj": boundary_gj}
        )).scalar()
        if not ok:
            raise HTTPException(
                status_code=422,
                detail="The plot boundary crosses over itself. Clear it and tap the corners in order around the edge.",
            )

    if req.plot_label or has_point or boundary_gj:
        await db.execute(text("""
            WITH g AS (
                SELECT CASE WHEN CAST(:gj AS text) IS NULL THEN NULL
                            ELSE ST_SetSRID(ST_GeomFromGeoJSON(CAST(:gj AS text)), 4326) END AS poly
            )
            INSERT INTO farm_plots (supplier_id, plot_label, area_hectares, altitude_masl, location_point, boundary_polygon)
            SELECT :sid, :label,
                   COALESCE(CAST(:area AS numeric), ROUND((ST_Area(CAST(poly AS geography)) / 10000)::numeric, 4), 0),
                   :alt,
                   CASE WHEN CAST(:lat AS double precision) IS NOT NULL
                        THEN ST_SetSRID(ST_MakePoint(CAST(:lng AS double precision), CAST(:lat AS double precision)), 4326)
                        ELSE ST_PointOnSurface(poly) END,
                   poly
            FROM g
        """), {
            "sid": row["id"], "label": (req.plot_label or "Main plot").strip(),
            "area": req.plot_area_hectares, "alt": req.altitude_masl, "gj": boundary_gj,
            "lat": req.plot_lat if has_point else None, "lng": req.plot_lng if has_point else None,
        })

    await db.commit()
    return dict(row)


# ---------------------------------------------------------------------------
# Intake dashboard: everything recorded through Field intake, summarised.
# Days are counted in Nepal time so "today" matches the collection point.
# ---------------------------------------------------------------------------
INTAKE_PRODUCTS = ("RED_CHERRY", "DRY_CHERRY", "PARCHMENT", "GREEN_BEANS")
_RANGE_SQL = """
    intake_timestamp >= ((date_trunc('day', now() AT TIME ZONE 'Asia/Kathmandu')
                          - make_interval(days => CAST(:days AS int) - 1 + CAST(:offset AS int)))
                         AT TIME ZONE 'Asia/Kathmandu')
    AND intake_timestamp < ((date_trunc('day', now() AT TIME ZONE 'Asia/Kathmandu')
                          + make_interval(days => 1 - CAST(:offset AS int)))
                         AT TIME ZONE 'Asia/Kathmandu')
    AND (CAST(:product AS text) IS NULL OR raw_variety = CAST(:product AS text))
"""


def _f(v):
    return float(v) if v is not None else 0.0


@router.get("/intakes/dashboard")
async def intake_dashboard(
    days: int = Query(7, ge=1, le=366),
    product: str | None = Query(None),
    db: AsyncSession = Depends(get_db_session),
):
    if product and product not in INTAKE_PRODUCTS:
        raise HTTPException(status_code=422, detail=f"product must be one of {', '.join(INTAKE_PRODUCTS)}")
    p = {"days": days, "product": product, "offset": 0}
    prev = {**p, "offset": days}  # the same number of days just before

    totals_sql = f"""
        SELECT COUNT(*) AS deliveries,
               COALESCE(SUM(net_weight_kg), 0) AS net_kg,
               COALESCE(SUM(total_payout_npr), 0) AS payout,
               COUNT(DISTINCT supplier_id) AS farmers
        FROM intake_lots WHERE {_RANGE_SQL}
    """
    cur = (await db.execute(text(totals_sql), p)).mappings().one()
    old = (await db.execute(text(totals_sql), prev)).mappings().one()

    by_product = (await db.execute(text(f"""
        SELECT raw_variety AS product,
               COUNT(*) AS deliveries,
               SUM(net_weight_kg) AS net_kg,
               SUM(total_payout_npr) AS payout,
               SUM(net_weight_kg) FILTER (WHERE assigned_grade = 'GRADE_A') AS kg_a,
               SUM(net_weight_kg) FILTER (WHERE assigned_grade = 'GRADE_B') AS kg_b,
               SUM(net_weight_kg) FILTER (WHERE assigned_grade = 'GRADE_C') AS kg_c,
               SUM(net_weight_kg) FILTER (WHERE assigned_grade NOT IN ('GRADE_A','GRADE_B','GRADE_C')) AS kg_ungraded,
               ROUND(AVG(moisture_pct), 1) AS avg_moisture,
               ROUND(AVG(NULLIF(brix_reading, 0)), 1) AS avg_brix
        FROM intake_lots WHERE {_RANGE_SQL}
        GROUP BY raw_variety
    """), p)).mappings().all()

    daily = (await db.execute(text(f"""
        SELECT to_char(intake_timestamp AT TIME ZONE 'Asia/Kathmandu', 'YYYY-MM-DD') AS day,
               raw_variety AS product, SUM(net_weight_kg) AS net_kg, COUNT(*) AS deliveries
        FROM intake_lots WHERE {_RANGE_SQL}
        GROUP BY 1, 2 ORDER BY 1
    """), p)).mappings().all()

    alerts = (await db.execute(text(f"""
        SELECT COUNT(*) FILTER (WHERE status = 'DELAYED_TRANSIT_COMMERCIAL') AS late_cherry,
               COUNT(*) FILTER (WHERE status = 'NEEDS_REDRYING') AS needs_redrying,
               COUNT(*) FILTER (WHERE assigned_grade = 'GRADE_C') AS grade_c
        FROM intake_lots WHERE {_RANGE_SQL}
    """), p)).mappings().one()

    farmers = (await db.execute(text(f"""
        SELECT s.full_name, s.supplier_code, COUNT(*) AS deliveries,
               SUM(i.net_weight_kg) AS net_kg, SUM(i.total_payout_npr) AS payout
        FROM intake_lots i JOIN suppliers s ON s.id = i.supplier_id
        WHERE {_RANGE_SQL.replace('intake_timestamp', 'i.intake_timestamp').replace('raw_variety', 'i.raw_variety')}
        GROUP BY s.id, s.full_name, s.supplier_code
        ORDER BY net_kg DESC LIMIT 8
    """), p)).mappings().all()

    recent = (await db.execute(text(f"""
        SELECT i.master_lot_code AS lot_code, i.intake_timestamp, s.full_name, s.supplier_code,
               i.raw_variety AS product, i.net_weight_kg AS net_kg, i.assigned_grade AS grade,
               i.rate_per_kg_npr AS rate, i.total_payout_npr AS payout, i.moisture_pct, i.brix_reading,
               i.status
        FROM intake_lots i JOIN suppliers s ON s.id = i.supplier_id
        WHERE {_RANGE_SQL.replace('intake_timestamp', 'i.intake_timestamp').replace('raw_variety', 'i.raw_variety')}
        ORDER BY i.intake_timestamp DESC LIMIT 50
    """), p)).mappings().all()

    return {
        "days": days,
        "product": product,
        "totals": {
            "deliveries": cur["deliveries"], "net_kg": _f(cur["net_kg"]), "payout": _f(cur["payout"]),
            "farmers": cur["farmers"],
            "avg_rate": round(_f(cur["payout"]) / _f(cur["net_kg"]), 2) if cur["net_kg"] else 0.0,
        },
        "previous": {
            "deliveries": old["deliveries"], "net_kg": _f(old["net_kg"]), "payout": _f(old["payout"]),
            "farmers": old["farmers"],
        },
        "by_product": [
            {k: (_f(v) if k not in ("product", "deliveries") else v) for k, v in r.items()}
            | {"avg_moisture": _f(r["avg_moisture"]) if r["avg_moisture"] is not None else None,
               "avg_brix": _f(r["avg_brix"]) if r["avg_brix"] is not None else None}
            for r in by_product
        ],
        "daily": [{"day": r["day"], "product": r["product"], "net_kg": _f(r["net_kg"]),
                   "deliveries": r["deliveries"]} for r in daily],
        "alerts": dict(alerts),
        "top_farmers": [{**dict(r), "net_kg": _f(r["net_kg"]), "payout": _f(r["payout"])} for r in farmers],
        "recent": [
            {**dict(r), "intake_timestamp": r["intake_timestamp"].isoformat(), "net_kg": _f(r["net_kg"]),
             "rate": _f(r["rate"]), "payout": _f(r["payout"]),
             "moisture_pct": _f(r["moisture_pct"]) if r["moisture_pct"] is not None else None,
             "brix_reading": _f(r["brix_reading"])}
            for r in recent
        ],
    }
