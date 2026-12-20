"""Farm map: every farmer's plot on the map, what they delivered, and where their coffee is now.

Plots live in farm_plots (PostGIS point + optional boundary polygon), recorded at registration in
Field intake. Here they can also be added or corrected later, and marked EUDR-verified.
"""
import json
from datetime import datetime, timezone
from typing import List, Literal, Optional
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.src.core.database import get_db_session

router = APIRouter(prefix="/farm-map", tags=["Farm map"])

PRODUCTS = ("RED_CHERRY", "DRY_CHERRY", "PARCHMENT", "GREEN_BEANS")
EUDR_POLYGON_HA = 4.0  # EUDR: plots over 4 ha need a boundary polygon, a point is enough below that


def since(period: str):
    now = datetime.now(timezone.utc)
    if period == "all":
        return None
    if period == "12m":
        return now.replace(year=now.year - 1)
    # coffee season in Nepal: harvest from about November; count the season from 1 September
    start = now.replace(month=9, day=1, hour=0, minute=0, second=0, microsecond=0)
    return start if now >= start else start.replace(year=now.year - 1)


def plot_json(p) -> dict:
    boundary = None
    if p["boundary"]:
        ring = json.loads(p["boundary"])["coordinates"][0]
        boundary = [[round(c[1], 6), round(c[0], 6)] for c in ring[:-1]]  # [lat, lng], open ring
    area = float(p["area_hectares"] or 0)
    has_point = p["lat"] is not None
    return {
        "id": str(p["id"]), "label": p["plot_label"], "area_ha": area, "altitude": p["altitude_masl"],
        "point": [round(p["lat"], 6), round(p["lng"], 6)] if has_point else None, "boundary": boundary,
        "eudr_verified": bool(p["is_eudr_verified"]),
        # what EUDR needs for this plot: a polygon above 4 ha, at least a point below
        "eudr_geo_ok": bool(boundary) or (has_point and area <= EUDR_POLYGON_HA),
    }


PLOTS_SQL = """
    SELECT p.id, p.supplier_id, p.plot_label, p.area_hectares, p.altitude_masl, p.is_eudr_verified,
           ST_Y(p.location_point) AS lat, ST_X(p.location_point) AS lng,
           ST_AsGeoJSON(p.boundary_polygon) AS boundary
    FROM farm_plots p
"""


@router.get("")
async def farm_map(period: Literal["season", "12m", "all"] = "season", db: AsyncSession = Depends(get_db_session)):
    t0 = since(period)
    sups = (await db.execute(text("""
        WITH l AS (
            SELECT * FROM intake_lots
            WHERE CAST(:t0 AS timestamptz) IS NULL OR intake_timestamp >= CAST(:t0 AS timestamptz)
        ), bp AS (
            SELECT supplier_id, json_object_agg(raw_variety, kg) AS by_product
            FROM (SELECT supplier_id, raw_variety, SUM(net_weight_kg) AS kg FROM l GROUP BY 1, 2) x GROUP BY 1
        )
        SELECT s.id, s.supplier_code, s.full_name, s.supplier_type, s.district, s.altitude_masl,
               COUNT(l.id) AS deliveries, COALESCE(SUM(l.net_weight_kg), 0) AS kg,
               COALESCE(SUM(l.total_payout_npr), 0) AS npr, MAX(l.intake_timestamp) AS last_at,
               AVG(l.moisture_pct) AS moisture, COALESCE(MAX(bp.by_product::text), '{}') AS by_product
        FROM suppliers s
        LEFT JOIN l ON l.supplier_id = s.id
        LEFT JOIN bp ON bp.supplier_id = s.id
        GROUP BY s.id
        ORDER BY s.full_name
    """), {"t0": t0})).mappings().all()
    plots = (await db.execute(text(PLOTS_SQL + " ORDER BY p.created_at"))).mappings().all()
    by_sup = {}
    for p in plots:
        by_sup.setdefault(p["supplier_id"], []).append(plot_json(p))
    farmers = []
    for s in sups:
        bp = s["by_product"] if isinstance(s["by_product"], dict) else json.loads(s["by_product"] or "{}")
        ps = by_sup.get(s["id"], [])
        farmers.append({
            "id": str(s["id"]), "code": s["supplier_code"], "name": s["full_name"], "type": s["supplier_type"],
            "district": s["district"], "altitude": s["altitude_masl"],
            "deliveries": s["deliveries"], "kg": float(s["kg"]), "npr": float(s["npr"]),
            "last_at": s["last_at"].isoformat() if s["last_at"] else None,
            "moisture": round(float(s["moisture"]), 1) if s["moisture"] is not None else None,
            "by_product": {k: float(v) for k, v in bp.items()},
            "plots": ps,
            "area_ha": round(sum(p["area_ha"] for p in ps), 4),
            "mapped": any(p["point"] or p["boundary"] for p in ps),
            "eudr": "VERIFIED" if ps and all(p["eudr_verified"] for p in ps) else
                    "READY" if ps and all(p["eudr_geo_ok"] for p in ps) else "MISSING",
        })
    mapped = [f for f in farmers if f["mapped"]]
    alts = [f["altitude"] for f in mapped if f["altitude"]]
    districts = sorted({f["district"] for f in farmers if f["district"]})
    return {
        "period": period, "since": t0.isoformat() if t0 else None,
        "farmers": farmers,
        "districts": districts,
        "totals": {
            "farmers": len(farmers), "mapped": len(mapped),
            "plots": sum(len(f["plots"]) for f in farmers),
            "area_ha": round(sum(f["area_ha"] for f in farmers), 2),
            "kg": round(sum(f["kg"] for f in farmers), 1),
            "kg_mapped": round(sum(f["kg"] for f in mapped), 1),
            "altitude_min": min(alts) if alts else None, "altitude_max": max(alts) if alts else None,
            "eudr_verified": sum(1 for f in farmers if f["eudr"] == "VERIFIED"),
            "eudr_ready": sum(1 for f in farmers if f["eudr"] == "READY"),
        },
    }


@router.get("/farmers/{supplier_id}")
async def farmer_detail(supplier_id: UUID, db: AsyncSession = Depends(get_db_session)):
    s = (await db.execute(text("""
        SELECT id, supplier_code, full_name, supplier_type, district, altitude_masl, phone_number FROM suppliers WHERE id = :id
    """), {"id": supplier_id})).mappings().first()
    if not s:
        raise HTTPException(status_code=404, detail="Farmer not found.")
    plots = (await db.execute(text(PLOTS_SQL + " WHERE p.supplier_id = :id ORDER BY p.created_at"), {"id": supplier_id})).mappings().all()
    lots = (await db.execute(text("""
        SELECT master_lot_code, raw_variety, net_weight_kg, intake_timestamp, assigned_grade, moisture_pct, total_payout_npr, lot_state
        FROM intake_lots WHERE supplier_id = :id ORDER BY intake_timestamp DESC LIMIT 12
    """), {"id": supplier_id})).mappings().all()
    # where their coffee is now: every batch holding some of their lots, their share by weight
    now = (await db.execute(text("""
        SELECT b.code, b.product, b.grade, b.status, b.kind, l.name AS location, p.code AS position, mr.code AS mill_run,
               SUM(src.kg) * b.kg / NULLIF(t.total, 0) AS kg
        FROM stock_batch_sources src
        JOIN intake_lots il ON il.id = src.intake_lot_id
        JOIN stock_batches b ON b.id = src.batch_id
        JOIN (SELECT batch_id, SUM(kg) AS total FROM stock_batch_sources GROUP BY batch_id) t ON t.batch_id = b.id
        JOIN stock_locations l ON l.id = b.location_id
        LEFT JOIN store_positions p ON p.id = b.position_id
        LEFT JOIN mill_runs mr ON mr.id = b.mill_run_id
        WHERE il.supplier_id = :id AND b.status = 'IN_STOCK' AND b.kg > 0
        GROUP BY b.id, l.name, p.code, mr.code, t.total
        ORDER BY b.created_at DESC
    """), {"id": supplier_id})).mappings().all()
    at_collection = (await db.execute(text("""
        SELECT COALESCE(SUM(net_weight_kg), 0) FROM intake_lots WHERE supplier_id = :id AND lot_state = 'AT_COLLECTION'
    """), {"id": supplier_id})).scalar()
    in_transit = (await db.execute(text("""
        SELECT COALESCE(SUM(net_weight_kg), 0) FROM intake_lots WHERE supplier_id = :id AND lot_state = 'IN_TRANSIT'
    """), {"id": supplier_id})).scalar()
    return {
        "id": str(s["id"]), "code": s["supplier_code"], "name": s["full_name"], "type": s["supplier_type"],
        "district": s["district"], "altitude": s["altitude_masl"], "phone": s["phone_number"],
        "plots": [plot_json(p) for p in plots],
        "lots": [{"code": x["master_lot_code"], "product": x["raw_variety"], "kg": float(x["net_weight_kg"] or 0),
                  "at": x["intake_timestamp"].isoformat() if x["intake_timestamp"] else None, "grade": x["assigned_grade"],
                  "moisture": float(x["moisture_pct"]) if x["moisture_pct"] is not None else None,
                  "npr": float(x["total_payout_npr"] or 0), "state": x["lot_state"]} for x in lots],
        "where_now": {
            "at_collection_kg": float(at_collection), "in_transit_kg": float(in_transit),
            "batches": [{"code": b["code"], "product": b["product"], "grade": b["grade"], "kind": b["kind"],
                         "location": b["location"], "position": b["position"], "mill_run": b["mill_run"],
                         "kg": round(float(b["kg"] or 0), 1)} for b in now],
        },
    }


class PlotIn(BaseModel):
    plot_id: Optional[UUID] = None
    label: str = Field(default="Main plot", min_length=1, max_length=64)
    lat: Optional[float] = Field(default=None, ge=26.0, le=31.0)
    lng: Optional[float] = Field(default=None, ge=80.0, le=88.5)
    boundary: Optional[List[List[float]]] = Field(default=None, min_length=3, max_length=500)
    area_ha: Optional[float] = Field(default=None, ge=0, le=500)
    altitude: Optional[int] = Field(default=None, ge=0, le=4000)


@router.put("/farmers/{supplier_id}/plot")
async def save_plot(supplier_id: UUID, body: PlotIn, db: AsyncSession = Depends(get_db_session)):
    """Add a plot, or move / redraw one, from the farm map."""
    s = (await db.execute(text("SELECT id, altitude_masl FROM suppliers WHERE id = :id"), {"id": supplier_id})).mappings().first()
    if not s:
        raise HTTPException(status_code=404, detail="Farmer not found.")
    if body.lat is None and not body.boundary:
        raise HTTPException(status_code=422, detail="Put a pin on the plot or draw its boundary.")
    gj = None
    if body.boundary:
        ring = []
        for pair in body.boundary:
            if len(pair) != 2 or not (26.0 <= pair[0] <= 31.0 and 80.0 <= pair[1] <= 88.5):
                raise HTTPException(status_code=422, detail="Boundary corners must be points inside Nepal.")
            ring.append([pair[1], pair[0]])
        ring.append(ring[0])
        gj = json.dumps({"type": "Polygon", "coordinates": [ring]})
        if not (await db.execute(text("SELECT ST_IsValid(ST_SetSRID(ST_GeomFromGeoJSON(:g), 4326))"), {"g": gj})).scalar():
            raise HTTPException(status_code=422, detail="The boundary crosses over itself. Clear it and tap the corners in order around the edge.")
    params = {"sid": supplier_id, "label": body.label.strip(), "gj": gj, "lat": body.lat, "lng": body.lng,
              "area": body.area_ha, "alt": body.altitude or s["altitude_masl"] or 0, "pid": body.plot_id}
    geo = """
        WITH g AS (SELECT CASE WHEN CAST(:gj AS text) IS NULL THEN NULL
                               ELSE ST_SetSRID(ST_GeomFromGeoJSON(CAST(:gj AS text)), 4326) END AS poly)
    """
    point = """CASE WHEN CAST(:lat AS double precision) IS NOT NULL
                    THEN ST_SetSRID(ST_MakePoint(CAST(:lng AS double precision), CAST(:lat AS double precision)), 4326)
                    ELSE ST_PointOnSurface(poly) END"""
    area = "COALESCE(CAST(:area AS numeric), CASE WHEN poly IS NULL THEN NULL ELSE ROUND((ST_Area(CAST(poly AS geography)) / 10000)::numeric, 4) END"
    if body.plot_id:
        res = await db.execute(text(geo + f"""
            UPDATE farm_plots SET plot_label = :label, location_point = {point}, boundary_polygon = poly,
                   area_hectares = {area}, area_hectares), altitude_masl = :alt,
                   is_eudr_verified = FALSE   -- the geometry changed: verify again
            FROM g WHERE farm_plots.id = :pid AND farm_plots.supplier_id = :sid
            RETURNING farm_plots.id
        """), params)
        pid = res.scalar()
        if not pid:
            raise HTTPException(status_code=404, detail="Plot not found for this farmer.")
    else:
        pid = (await db.execute(text(geo + f"""
            INSERT INTO farm_plots (supplier_id, plot_label, area_hectares, altitude_masl, location_point, boundary_polygon)
            SELECT :sid, :label, {area}, 0), :alt, {point}, poly FROM g RETURNING id
        """), params)).scalar()
    if body.altitude:
        await db.execute(text("UPDATE suppliers SET altitude_masl = :a WHERE id = :id"), {"a": body.altitude, "id": supplier_id})
    await db.commit()
    return {"plot_id": str(pid)}


class EudrIn(BaseModel):
    verified: bool


@router.post("/plots/{plot_id}/eudr")
async def set_eudr(plot_id: UUID, body: EudrIn, db: AsyncSession = Depends(get_db_session)):
    p = (await db.execute(text(PLOTS_SQL + " WHERE p.id = :id"), {"id": plot_id})).mappings().first()
    if not p:
        raise HTTPException(status_code=404, detail="Plot not found.")
    if body.verified and not plot_json(p)["eudr_geo_ok"]:
        raise HTTPException(status_code=422, detail=f"This plot is over {EUDR_POLYGON_HA:g} ha: draw its boundary before verifying it for EUDR.")
    await db.execute(text("UPDATE farm_plots SET is_eudr_verified = :v WHERE id = :id"), {"v": body.verified, "id": plot_id})
    await db.commit()
    return {"plot_id": str(plot_id), "eudr_verified": body.verified}
