-- Where a stored batch is going next (planned), for the store flow map.
ALTER TABLE stock_batches ADD COLUMN IF NOT EXISTS next_destination VARCHAR(16)
    CHECK (next_destination IN ('WET_MILL', 'DRY_MILL', 'ROASTERY', 'EXPORT', 'SALE', 'REDRY', 'HOLD'));
ALTER TABLE stock_batches ADD COLUMN IF NOT EXISTS next_location_id UUID REFERENCES stock_locations(id);
ALTER TABLE stock_batches ADD COLUMN IF NOT EXISTS planned_for DATE;
ALTER TABLE stock_movements DROP CONSTRAINT IF EXISTS stock_movements_kind_check;
ALTER TABLE stock_movements ADD CONSTRAINT stock_movements_kind_check
    CHECK (kind IN ('RECEIPT', 'PUT_AWAY', 'MOISTURE_CHECK', 'ADJUSTMENT', 'STOCK_COUNT', 'ISSUE', 'PLAN'));
