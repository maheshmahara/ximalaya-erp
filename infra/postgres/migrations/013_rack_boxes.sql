-- A rack structure ("Rack 1") is 12 boxes: 3 on the left side panel, 3 shelves x 2 at the front,
-- 3 on the right side panel. Each box is its own store position (RAC-01..RAC-12, 240 kg each),
-- numbered left to right, bottom up: left 01-03, front A 04-06, front B 07-09, right 10-12.
CREATE TABLE IF NOT EXISTS app_migrations (name VARCHAR(40) PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP);

ALTER TABLE store_positions DROP CONSTRAINT IF EXISTS store_positions_pos_type_check;
ALTER TABLE store_positions ADD CONSTRAINT store_positions_pos_type_check CHECK (pos_type IN ('RACK', 'BAY', 'FLOOR', 'BOX'));
ALTER TABLE store_positions ADD COLUMN IF NOT EXISTS rack_unit VARCHAR(20);
ALTER TABLE store_positions ADD COLUMN IF NOT EXISTS rack_face VARCHAR(8) CHECK (rack_face IN ('LEFT', 'FRONT_A', 'FRONT_B', 'RIGHT'));
ALTER TABLE store_positions ADD COLUMN IF NOT EXISTS rack_level INT CHECK (rack_level BETWEEN 1 AND 8);

DO $$
DECLARE loc UUID; n INT; c TEXT;
BEGIN
    IF EXISTS (SELECT 1 FROM app_migrations WHERE name = '013_rack_boxes') THEN RETURN; END IF;
    -- the store(s) that already have RAC positions, else the Central store
    FOR loc IN
        SELECT DISTINCT location_id FROM store_positions WHERE code ILIKE 'RAC-%'
        UNION SELECT id FROM stock_locations WHERE name ILIKE 'Central store'
    LOOP
        FOR n IN 1..12 LOOP
            c := 'RAC-' || lpad(n::text, 2, '0');
            INSERT INTO store_positions (location_id, code, label, capacity_kg, active)
            VALUES (loc, c, 'Rack 1 · box ' || lpad(n::text, 2, '0'), 240, TRUE)
            ON CONFLICT DO NOTHING;
            UPDATE store_positions
               SET pos_type = 'BOX', capacity_kg = 240, rack_unit = 'Rack 1',
                   rack_face = (ARRAY['LEFT', 'FRONT_A', 'FRONT_B', 'RIGHT'])[(n - 1) / 3 + 1],
                   rack_level = (n - 1) % 3 + 1, levels = 1, bays = 1,
                   grid_row = NULL, grid_col = NULL,
                   label = COALESCE(NULLIF(label, 'Rack ' || n), 'Rack 1 · box ' || lpad(n::text, 2, '0'))
             WHERE location_id = loc AND code = c;
        END LOOP;
    END LOOP;
    -- a box is one place: shelf/bay inside a position no longer applies
    UPDATE stock_batches b SET shelf_level = NULL, shelf_bay = NULL
      FROM store_positions p WHERE b.position_id = p.id AND p.pos_type = 'BOX';
    INSERT INTO app_migrations (name) VALUES ('013_rack_boxes');
END $$;
