-- Racks: a store position can be a RACK (shelves x bays, drawn in 3D), a BAY or a FLOOR area.
-- A batch can sit on a given shelf (1 = bottom) and bay (1 = left) of its rack.
CREATE TABLE IF NOT EXISTS app_migrations (name VARCHAR(40) PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP);

ALTER TABLE store_positions ADD COLUMN IF NOT EXISTS pos_type VARCHAR(8) NOT NULL DEFAULT 'BAY'
    CHECK (pos_type IN ('RACK', 'BAY', 'FLOOR'));
ALTER TABLE store_positions ADD COLUMN IF NOT EXISTS levels INT NOT NULL DEFAULT 3 CHECK (levels BETWEEN 1 AND 8);
ALTER TABLE store_positions ADD COLUMN IF NOT EXISTS bays INT NOT NULL DEFAULT 2 CHECK (bays BETWEEN 1 AND 6);
ALTER TABLE stock_batches ADD COLUMN IF NOT EXISTS shelf_level INT CHECK (shelf_level BETWEEN 1 AND 8);
ALTER TABLE stock_batches ADD COLUMN IF NOT EXISTS shelf_bay INT CHECK (shelf_bay BETWEEN 1 AND 6);

-- One time only (this file runs on every deploy): existing RAC-/RACK- positions become
-- 3-shelf x 2-bay racks holding 240 kg, as Ximalaya's racks do.
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM app_migrations WHERE name = '012_store_racks') THEN
        UPDATE store_positions SET pos_type = 'RACK', levels = 3, bays = 2, capacity_kg = 240
        WHERE code ILIKE 'RAC%';
        INSERT INTO app_migrations (name) VALUES ('012_store_racks');
    END IF;
END $$;
