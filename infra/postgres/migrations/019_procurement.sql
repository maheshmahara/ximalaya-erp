-- Procurement hub: supplier register (farmers, cooperatives, collectors, traders), price board,
-- and bulk purchases (parchment / green / dry cherry from traders: order -> receive -> store).
ALTER TABLE suppliers ADD COLUMN IF NOT EXISTS address VARCHAR(160);
ALTER TABLE suppliers ADD COLUMN IF NOT EXISTS contact_person VARCHAR(80);
ALTER TABLE suppliers ADD COLUMN IF NOT EXISTS member_of UUID REFERENCES suppliers(id);   -- farmer of a sahakari / collector
ALTER TABLE suppliers ADD COLUMN IF NOT EXISTS vat_registered BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE suppliers ADD COLUMN IF NOT EXISTS bank_name VARCHAR(60);
ALTER TABLE suppliers ADD COLUMN IF NOT EXISTS bank_account_name VARCHAR(80);
ALTER TABLE suppliers ADD COLUMN IF NOT EXISTS wallet_id VARCHAR(40);                     -- eSewa / Khalti id
ALTER TABLE suppliers ADD COLUMN IF NOT EXISTS notes VARCHAR(400);
ALTER TABLE suppliers ADD COLUMN IF NOT EXISTS active BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE suppliers ALTER COLUMN phone_number DROP NOT NULL;                            -- traders may give a landline later

CREATE TABLE IF NOT EXISTS price_board (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    product VARCHAR(20) NOT NULL CHECK (product IN ('RED_CHERRY', 'DRY_CHERRY', 'PARCHMENT', 'GREEN_BEANS')),
    min_rate NUMERIC(10, 2) NOT NULL CHECK (min_rate > 0),
    max_rate NUMERIC(10, 2) NOT NULL,
    effective_from DATE NOT NULL DEFAULT CURRENT_DATE,
    note VARCHAR(200),
    set_by VARCHAR(80),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CHECK (max_rate >= min_rate)
);
CREATE INDEX IF NOT EXISTS price_board_idx ON price_board (product, effective_from DESC, created_at DESC);

CREATE TABLE IF NOT EXISTS purchase_orders (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    code VARCHAR(32) NOT NULL UNIQUE,
    supplier_id UUID NOT NULL REFERENCES suppliers(id),
    product VARCHAR(20) NOT NULL CHECK (product IN ('DRY_CHERRY', 'PARCHMENT', 'GREEN_BEANS')),
    kg_ordered NUMERIC(12, 3) NOT NULL CHECK (kg_ordered > 0),
    rate_npr NUMERIC(10, 2) NOT NULL CHECK (rate_npr > 0),
    max_moisture_pct NUMERIC(4, 1),
    expected_on DATE,
    status VARCHAR(10) NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'PARTIAL', 'RECEIVED', 'CLOSED', 'CANCELLED')),
    note VARCHAR(300),
    created_by VARCHAR(80),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    client_ref VARCHAR(96) UNIQUE
);

CREATE TABLE IF NOT EXISTS purchase_receipts (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    code VARCHAR(32) NOT NULL UNIQUE,
    po_id UUID NOT NULL REFERENCES purchase_orders(id),
    received_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    gross_kg NUMERIC(12, 3) NOT NULL,
    tare_kg NUMERIC(12, 3) NOT NULL DEFAULT 0,
    net_kg NUMERIC(12, 3) NOT NULL CHECK (net_kg > 0),
    bags INT,
    moisture_pct NUMERIC(4, 1),
    moisture_readings JSONB,
    defect_pct NUMERIC(5, 2),
    rate_npr NUMERIC(10, 2) NOT NULL,
    invoice_no VARCHAR(40),
    intake_lot_id UUID REFERENCES intake_lots(id),     -- what Farmer payments pays against
    batch_id UUID REFERENCES stock_batches(id),
    received_by VARCHAR(80),
    note VARCHAR(300),
    client_ref VARCHAR(96) UNIQUE
);
