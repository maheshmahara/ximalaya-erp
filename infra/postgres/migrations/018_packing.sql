-- Packing: rested roasted coffee that the QC grader approved goes into retail packs.
-- Each line of a pack run is a finished lot (PKG code printed on the bag) with units in stock.
-- Packing materials (bags, drip filters, boxes, labels) are counted once they are first received.
CREATE TABLE IF NOT EXISTS pack_skus (
    code VARCHAR(16) PRIMARY KEY,
    name VARCHAR(60) NOT NULL,
    grams INT NOT NULL CHECK (grams > 0),          -- coffee in one unit
    kind VARCHAR(8) NOT NULL CHECK (kind IN ('BAG', 'DRIP')),
    sort INT NOT NULL DEFAULT 0,
    active BOOLEAN NOT NULL DEFAULT TRUE
);
INSERT INTO pack_skus (code, name, grams, kind, sort) VALUES
    ('BAG_1000', '1 kg bag', 1000, 'BAG', 1),
    ('BAG_500', '500 g bag', 500, 'BAG', 2),
    ('BAG_250', '250 g bag', 250, 'BAG', 3),
    ('DRIP_10', 'Drip bags, box of 10 × 12 g', 120, 'DRIP', 4)
ON CONFLICT (code) DO NOTHING;

CREATE TABLE IF NOT EXISTS packing_materials (
    code VARCHAR(20) PRIMARY KEY,
    name VARCHAR(60) NOT NULL,
    unit VARCHAR(12) NOT NULL DEFAULT 'pcs',
    on_hand INT,                                   -- NULL = not counted yet (no stock check)
    low_at INT NOT NULL DEFAULT 50,
    sort INT NOT NULL DEFAULT 0
);
INSERT INTO packing_materials (code, name, sort) VALUES
    ('VALVE_1000', 'Valve bag 1 kg', 1), ('VALVE_500', 'Valve bag 500 g', 2), ('VALVE_250', 'Valve bag 250 g', 3),
    ('DRIP_FILTER', 'Drip filter bag', 4), ('DRIP_BOX', 'Drip box (10)', 5), ('LABEL', 'Bag label', 6)
ON CONFLICT (code) DO NOTHING;

CREATE TABLE IF NOT EXISTS sku_materials (
    sku VARCHAR(16) NOT NULL REFERENCES pack_skus(code),
    material VARCHAR(20) NOT NULL REFERENCES packing_materials(code),
    qty INT NOT NULL CHECK (qty > 0),
    PRIMARY KEY (sku, material)
);
INSERT INTO sku_materials (sku, material, qty) VALUES
    ('BAG_1000', 'VALVE_1000', 1), ('BAG_1000', 'LABEL', 1),
    ('BAG_500', 'VALVE_500', 1), ('BAG_500', 'LABEL', 1),
    ('BAG_250', 'VALVE_250', 1), ('BAG_250', 'LABEL', 1),
    ('DRIP_10', 'DRIP_FILTER', 10), ('DRIP_10', 'DRIP_BOX', 1), ('DRIP_10', 'LABEL', 1)
ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS pack_runs (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    code VARCHAR(32) NOT NULL UNIQUE,
    batch_id UUID NOT NULL REFERENCES stock_batches(id),
    packed_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    kg_packed NUMERIC(10, 3) NOT NULL,
    loss_kg NUMERIC(10, 3) NOT NULL DEFAULT 0,
    early BOOLEAN NOT NULL DEFAULT FALSE,          -- packed before the rest was over
    operator VARCHAR(80),
    note VARCHAR(300),
    client_ref VARCHAR(96) UNIQUE
);

CREATE TABLE IF NOT EXISTS packs (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    code VARCHAR(32) NOT NULL UNIQUE,              -- lot code on the bag
    run_id UUID NOT NULL REFERENCES pack_runs(id),
    batch_id UUID NOT NULL REFERENCES stock_batches(id),
    sku VARCHAR(16) NOT NULL REFERENCES pack_skus(code),
    grind VARCHAR(12) NOT NULL DEFAULT 'WHOLE' CHECK (grind IN ('WHOLE', 'ESPRESSO', 'FILTER', 'FRENCH_PRESS')),
    units INT NOT NULL CHECK (units > 0),
    units_left INT NOT NULL CHECK (units_left >= 0),
    roasted_on DATE NOT NULL,
    best_before DATE NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS packs_sku_idx ON packs (sku, units_left);

CREATE TABLE IF NOT EXISTS material_moves (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    material VARCHAR(20) NOT NULL REFERENCES packing_materials(code),
    change INT NOT NULL,
    on_hand_after INT,
    reason VARCHAR(10) NOT NULL CHECK (reason IN ('RECEIVED', 'USED', 'COUNT')),
    run_id UUID REFERENCES pack_runs(id),
    note VARCHAR(200),
    at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
