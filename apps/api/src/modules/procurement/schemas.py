from datetime import datetime
from decimal import Decimal
from typing import Optional, Dict, List
from uuid import UUID
from pydantic import BaseModel, Field

class SupplierResponse(BaseModel):
    id: UUID
    supplier_code: str
    full_name: str
    phone_number: str
    supplier_type: str
    district: str
    altitude_masl: int
    payment_method_pref: Optional[str] = None
    name_on_bag_consent: Optional[bool] = None
    advance_outstanding: Optional[float] = None  # for the tablet: offer to deduct at intake
    balance_due: Optional[float] = None

class SupplierCreateRequest(BaseModel):
    full_name: str = Field(..., min_length=2, max_length=128)
    phone_number: str = Field(..., pattern=r"^9[678]\d{8}$")
    district: str = Field(..., min_length=2, max_length=64)
    altitude_masl: int = Field(default=0, ge=0, le=4000)
    supplier_type: str = Field(default="FARMER", pattern="^(FARMER|SAHAKARI|COLLECTOR)$")
    payment_method_pref: str = Field(default="CASH", pattern="^(BANK|ESEWA|KHALTI|CASH)$")
    name_on_bag_consent: bool = False
    plot_label: Optional[str] = Field(default=None, max_length=64)
    plot_area_hectares: Optional[Decimal] = Field(default=None, ge=0, max_digits=8, decimal_places=4)
    plot_lat: Optional[float] = Field(default=None, ge=26.0, le=31.0)   # Nepal bounding box
    plot_lng: Optional[float] = Field(default=None, ge=80.0, le=88.5)
    plot_gps_accuracy_m: Optional[int] = Field(default=None, ge=0)
    # Boundary corners as [lat, lng] pairs, not closed (server closes the ring)
    plot_boundary: Optional[List[List[float]]] = Field(default=None, min_length=3, max_length=500)

class PlotResponse(BaseModel):
    id: UUID
    plot_label: str
    area_hectares: Decimal
    altitude_masl: int
    is_eudr_verified: bool
    latitude: Optional[float] = None
    longitude: Optional[float] = None

class IntakePayment(BaseModel):
    # How this delivery is settled at the field. LATER = owed, paid from the Farmer payments page.
    method: str = Field(..., pattern="^(CASH|ESEWA|KHALTI|BANK|LATER)$")
    reference: Optional[str] = Field(default=None, max_length=64)  # eSewa / Khalti / bank transaction id
    advance_deduction_npr: Decimal = Field(default=Decimal("0"), ge=0, max_digits=14, decimal_places=2)


class IntakeDelivery(BaseModel):
    # Who gets the sacks to us after a field intake
    mode: str = Field(..., pattern="^(OPERATOR_PICKUP|FARMER_TO_POINT|FARMER_TO_STORE)$")
    sacks: Optional[int] = Field(default=None, ge=0, le=1000)
    # only for FARMER_TO_STORE (public vehicle to the Central store)
    vehicle_no: Optional[str] = Field(default=None, max_length=32)
    carrier: Optional[str] = Field(default=None, max_length=80)      # e.g. "Sajha bus", "Gulmi–Butwal jeep"
    driver_phone: Optional[str] = Field(default=None, max_length=16)
    expected_at: Optional[datetime] = None


class IntakeCreateRequest(BaseModel):
    idempotency_key: str = Field(..., min_length=8, max_length=64)
    supplier_id: UUID
    plot_id: Optional[UUID] = None
    fiscal_year: int = Field(default=2083)
    raw_variety: str = Field(..., pattern="^(RED_CHERRY|DRY_CHERRY|PARCHMENT|GREEN_BEANS|COMMERCIAL_BEANS)$")
    harvest_timestamp: datetime
    gross_weight_kg: Decimal = Field(..., max_digits=12, decimal_places=3, gt=0)
    tare_weight_kg: Decimal = Field(default=Decimal("0.000"), max_digits=12, decimal_places=3, ge=0)
    brix_reading: Decimal = Field(..., max_digits=4, decimal_places=1, ge=0)
    floaters_pct: Decimal = Field(..., max_digits=5, decimal_places=2, ge=0)
    defect_pct: Decimal = Field(..., max_digits=5, decimal_places=2, ge=0)
    base_rate_npr: Decimal = Field(..., max_digits=14, decimal_places=2, ge=0)
    # Rate bargained with the farmer / collector at the field. When given, this is what is paid;
    # the grade is still recorded as quality information.
    agreed_rate_npr: Optional[Decimal] = Field(default=None, max_digits=14, decimal_places=2, gt=0, le=100000)
    # M1 meter moisture readings (%), required for dry cherry, parchment and green bean
    moisture_readings: Optional[List[Decimal]] = Field(default=None, max_length=20)
    # bean density (g/L), several readings; the average is kept with them
    density_readings: Optional[List[Decimal]] = Field(default=None, max_length=20)
    payment: Optional[IntakePayment] = None
    delivery: Optional[IntakeDelivery] = None

class IntakeRecordResponse(BaseModel):
    id: UUID
    master_lot_code: str
    supplier_code: str
    farmer_name: str
    net_weight_kg: Decimal
    assigned_grade: str
    rate_per_kg_npr: Decimal
    total_payout_npr: Decimal
    status: str
    qr_tag_content: str
    advance_deducted_npr: Optional[Decimal] = None
    paid_npr: Optional[Decimal] = None
    balance_due_npr: Optional[Decimal] = None

class QCInspectionSubmission(BaseModel):
    moisture_pct: Decimal = Field(..., max_digits=4, decimal_places=2, ge=8.0, le=25.0)
    water_activity_aw: Decimal = Field(..., max_digits=4, decimal_places=3, ge=0.300, le=0.900)
    defect_count_per_350g: int = Field(..., ge=0)
    category_1_defects: int = Field(default=0, ge=0)
    category_2_defects: int = Field(default=0, ge=0)
    density_g_per_l: Decimal = Field(..., max_digits=6, decimal_places=2, gt=0)
