-- Central store: where each batch sits, how many bags, its moisture over time, and a ledger of
-- every change to a batch (receipt, move, moisture check, adjustment, stock count, issue).
CREATE TABLE IF NOT EXISTS store_positions (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    location_id UUID NOT NULL REFERENCES stock_locations(id),
    code VARCHAR(24) NOT NULL,              -- e.g. A-1, Bay 3, Rack B2
    label VARCHAR(80),
    capacity_kg NUMERIC(12, 1),
    active BOOLEAN NOT NULL DEFAULT TRUE,
    UNIQUE (location_id, code)
);

ALTER TABLE stock_batches ADD COLUMN IF NOT EXISTS position_id UUID REFERENCES store_positions(id);
ALTER TABLE stock_batches ADD COLUMN IF NOT EXISTS bag_count INT CHECK (bag_count >= 0);
ALTER TABLE stock_batches ADD COLUMN IF NOT EXISTS bag_type VARCHAR(24);
ALTER TABLE stock_batches ADD COLUMN IF NOT EXISTS last_moisture_pct NUMERIC(4, 1);
ALTER TABLE stock_batches ADD COLUMN IF NOT EXISTS last_checked_at TIMESTAMPTZ;
UPDATE stock_batches SET last_moisture_pct = moisture_pct, last_checked_at = created_at
WHERE last_moisture_pct IS NULL AND moisture_pct IS NOT NULL;

CREATE TABLE IF NOT EXISTS stock_movements (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    batch_id UUID NOT NULL REFERENCES stock_batches(id),
    kind VARCHAR(16) NOT NULL CHECK (kind IN ('RECEIPT', 'PUT_AWAY', 'MOISTURE_CHECK', 'ADJUSTMENT', 'STOCK_COUNT', 'ISSUE')),
    kg_change NUMERIC(12, 3) NOT NULL DEFAULT 0,     -- + into stock, - out of stock
    kg_after NUMERIC(12, 3) NOT NULL,
    reason VARCHAR(24),                               -- ADJUSTMENT: DRYING_LOSS, SPILLAGE, DAMAGE, PEST, CORRECTION, OTHER
    from_position_id UUID REFERENCES store_positions(id),
    to_position_id UUID REFERENCES store_positions(id),
    bag_count INT,
    moisture_pct NUMERIC(4, 1),
    moisture_readings JSONB,
    note VARCHAR(300),
    recorded_by VARCHAR(80),
    client_ref VARCHAR(96) UNIQUE,
    at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS stock_movements_batch_idx ON stock_movements (batch_id, at);

-- Batches received before this migration get their receipt line, so every batch has a history
INSERT INTO stock_movements (batch_id, kind, kg_change, kg_after, moisture_pct, note, at, client_ref)
SELECT b.id, 'RECEIPT', b.kg, b.kg, b.moisture_pct, 'Received (before the store ledger existed)', b.created_at,
       'receipt-' || b.id::text
FROM stock_batches b
ON CONFLICT (client_ref) DO NOTHING;
