-- Farmer / collector payments ledger.
--   DELIVERY          money paid for a delivery (cash, eSewa, Khalti, bank)
--   ADVANCE           money given to a farmer before harvest (no delivery yet)
--   ADVANCE_RECOVERY  part of a delivery settled by deducting an earlier advance
-- A delivery's paid amount = DELIVERY + ADVANCE_RECOVERY rows for it (not voided).
-- A farmer's outstanding advance = ADVANCE - ADVANCE_RECOVERY (not voided).
CREATE TABLE IF NOT EXISTS farmer_payments (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    supplier_id UUID NOT NULL REFERENCES suppliers(id),
    intake_lot_id UUID REFERENCES intake_lots(id),
    kind VARCHAR(20) NOT NULL CHECK (kind IN ('DELIVERY', 'ADVANCE', 'ADVANCE_RECOVERY')),
    method VARCHAR(12) NOT NULL CHECK (method IN ('CASH', 'ESEWA', 'KHALTI', 'BANK', 'ADVANCE')),
    amount_npr NUMERIC(14, 2) NOT NULL CHECK (amount_npr > 0),
    reference VARCHAR(64),
    note VARCHAR(200),
    paid_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    recorded_by VARCHAR(64),
    client_ref VARCHAR(96) UNIQUE,
    voided_at TIMESTAMPTZ,
    voided_reason VARCHAR(200),
    CHECK ((kind = 'ADVANCE') = (intake_lot_id IS NULL)),
    CHECK ((kind = 'ADVANCE_RECOVERY') = (method = 'ADVANCE'))
);
CREATE INDEX IF NOT EXISTS farmer_payments_supplier_idx ON farmer_payments (supplier_id);
CREATE INDEX IF NOT EXISTS farmer_payments_lot_idx ON farmer_payments (intake_lot_id);
CREATE INDEX IF NOT EXISTS farmer_payments_paid_at_idx ON farmer_payments (paid_at);
