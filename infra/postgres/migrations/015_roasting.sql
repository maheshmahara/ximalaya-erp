-- Roasting: green bean batches from the Central store go into a roast (one charge of the 2 kg
-- roaster); the roasted coffee comes back to the store as a ROASTED_BEANS batch that rests
-- (degasses) before packing.
CREATE TABLE IF NOT EXISTS roasts (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    code VARCHAR(32) NOT NULL UNIQUE,
    roasted_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    store_id UUID NOT NULL REFERENCES stock_locations(id),
    roaster VARCHAR(40) NOT NULL DEFAULT 'Ximalaya 2 kg',
    level VARCHAR(14) NOT NULL CHECK (level IN ('LIGHT', 'MEDIUM_LIGHT', 'MEDIUM', 'MEDIUM_DARK', 'DARK')),
    profile VARCHAR(60),
    green_kg NUMERIC(8, 3) NOT NULL CHECK (green_kg > 0),
    roasted_kg NUMERIC(8, 3) NOT NULL CHECK (roasted_kg > 0),
    loss_pct NUMERIC(5, 2) NOT NULL,
    charge_temp NUMERIC(5, 1),
    tp_time INT,                 -- seconds from charge
    tp_temp NUMERIC(5, 1),
    dry_time INT,                -- end of drying (yellowing)
    fc_time INT,                 -- first crack start
    fc_temp NUMERIC(5, 1),
    drop_time INT,               -- total roast time
    drop_temp NUMERIC(5, 1),
    dev_time INT,                -- drop - first crack
    dtr_pct NUMERIC(5, 2),       -- development time ratio
    agtron NUMERIC(5, 1),
    curve JSONB,                 -- {t:[s], bt:[°C], et:[°C]} from Artisan, thinned
    source VARCHAR(8) NOT NULL DEFAULT 'MANUAL' CHECK (source IN ('MANUAL', 'ARTISAN', 'XROS')),
    file_name VARCHAR(120),
    operator VARCHAR(80),
    note VARCHAR(300),
    rest_days INT NOT NULL DEFAULT 5,
    client_ref VARCHAR(96) UNIQUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS roasts_at_idx ON roasts (roasted_at DESC);

CREATE TABLE IF NOT EXISTS roast_inputs (
    roast_id UUID NOT NULL REFERENCES roasts(id) ON DELETE CASCADE,
    batch_id UUID NOT NULL REFERENCES stock_batches(id),
    kg NUMERIC(8, 3) NOT NULL CHECK (kg > 0),
    PRIMARY KEY (roast_id, batch_id)
);

ALTER TABLE stock_batches ADD COLUMN IF NOT EXISTS roast_id UUID REFERENCES roasts(id);
ALTER TABLE stock_batches ADD COLUMN IF NOT EXISTS rest_until TIMESTAMPTZ;
ALTER TABLE stock_batches ADD COLUMN IF NOT EXISTS roast_level VARCHAR(14);
