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

router = APIRouter(prefix="/procurement", tags=["Procurement & Inbound QC"])


@router.post("/intakes", response_model=IntakeRecordResponse, status_code=status.HTTP_201_CREATED)
async def create_gate_intake(payload: IntakeCreateRequest, db: AsyncSession = Depends(get_db_session)):
    engine = ProcurementEngine(db)
    return await engine.register_cherry_intake(payload, operator_username="gate_operator_1")


@router.get("/suppliers", response_model=List[SupplierResponse])
async def list_registered_suppliers(district: str = Query(None), db: AsyncSession = Depends(get_db_session)):
    sql = (
        "SELECT id, supplier_code, full_name, phone_number, supplier_type, district, altitude_masl, "
        "payment_method_pref, name_on_bag_consent FROM suppliers"
    )
    params = {}
    if district:
        sql += " WHERE district = :district"
        params["district"] = district
    sql += " ORDER BY full_name"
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
