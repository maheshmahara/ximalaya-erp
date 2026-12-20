-- Milling: store batches go into a milling run and come back to the store as new batches.
--   DRY run (hulling): parchment / dry cherry -> weigh + moisture check -> <= 11% hull, else dry
--                      until <= 11% -> hull and grade by screen -> green beans back to the store.
--   WET run: red cherry -> washed / natural / honey / anaerobic -> drying -> parchment (or dry
--            cherry for natural) back to the store.
CREATE TABLE IF NOT EXISTS mill_runs (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    code VARCHAR(32) NOT NULL UNIQUE,
    kind VARCHAR(4) NOT NULL CHECK (kind IN ('DRY', 'WET')),
    method VARCHAR(12) CHECK (method IN ('WASHED', 'NATURAL', 'HONEY', 'ANAEROBIC')),
    product_in VARCHAR(20) NOT NULL,
    status VARCHAR(12) NOT NULL CHECK (status IN ('CHECK', 'PROCESSING', 'DRYING', 'READY', 'DONE', 'CANCELLED')),
    store_id UUID NOT NULL REFERENCES stock_locations(id),
    input_kg NUMERIC(12, 3) NOT NULL CHECK (input_kg > 0),
    checked_kg NUMERIC(12, 3),            -- weighed before milling
    start_moisture_pct NUMERIC(4, 1),
    moisture_pct NUMERIC(4, 1),           -- latest reading
    target_moisture_pct NUMERIC(4, 1) NOT NULL DEFAULT 11.0,
    process_note VARCHAR(300),
    fermentation_hours NUMERIC(5, 1),
    ready_at TIMESTAMPTZ,
    output_kg NUMERIC(12, 3),             -- saleable output (green beans / parchment / dry cherry)
    byproduct_kg NUMERIC(12, 3),          -- husk / pulp
    reject_kg NUMERIC(12, 3),
    yield_pct NUMERIC(5, 1),
    out_moisture_pct NUMERIC(4, 1),
    note VARCHAR(300),
    started_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    finished_at TIMESTAMPTZ,
    cancelled_reason VARCHAR(200),
    client_ref VARCHAR(96) UNIQUE
);
CREATE INDEX IF NOT EXISTS mill_runs_status_idx ON mill_runs (status, started_at);

CREATE TABLE IF NOT EXISTS mill_run_inputs (
    run_id UUID NOT NULL REFERENCES mill_runs(id) ON DELETE CASCADE,
    batch_id UUID NOT NULL REFERENCES stock_batches(id),
    kg NUMERIC(12, 3) NOT NULL CHECK (kg > 0),
    PRIMARY KEY (run_id, batch_id)
);

CREATE TABLE IF NOT EXISTS mill_checks (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    run_id UUID NOT NULL REFERENCES mill_runs(id) ON DELETE CASCADE,
    kind VARCHAR(8) NOT NULL CHECK (kind IN ('PRE', 'DRYING', 'OUTPUT')),
    kg NUMERIC(12, 3),
    moisture_pct NUMERIC(4, 1) NOT NULL,
    readings JSONB,
    result VARCHAR(8) CHECK (result IN ('MILL', 'DRY')),
    note VARCHAR(200),
    recorded_by VARCHAR(80),
    client_ref VARCHAR(96) UNIQUE,
    at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS mill_checks_run_idx ON mill_checks (run_id, at);

CREATE TABLE IF NOT EXISTS mill_outputs (
    run_id UUID NOT NULL REFERENCES mill_runs(id) ON DELETE CASCADE,
    grade VARCHAR(16) NOT NULL CHECK (grade IN ('SCREEN_18', 'SCREEN_16', 'SCREEN_14', 'SCREEN_LOW', 'REJECT', 'HUSK',
                                                'PARCHMENT', 'DRY_CHERRY', 'PULP')),
    kg NUMERIC(12, 3) NOT NULL CHECK (kg >= 0),
    batch_id UUID REFERENCES stock_batches(id),
    PRIMARY KEY (run_id, grade)
);

-- what came out of milling: grade, and the run it came from
ALTER TABLE stock_batches ADD COLUMN IF NOT EXISTS grade VARCHAR(16);
ALTER TABLE stock_batches ADD COLUMN IF NOT EXISTS mill_run_id UUID REFERENCES mill_runs(id);
ALTER TABLE stock_batches ADD COLUMN IF NOT EXISTS process_method VARCHAR(12);

-- ledger: ISSUE (to a milling run) already exists; RETURN puts coffee back when a run is cancelled
ALTER TABLE stock_movements DROP CONSTRAINT IF EXISTS stock_movements_kind_check;
ALTER TABLE stock_movements ADD CONSTRAINT stock_movements_kind_check
    CHECK (kind IN ('RECEIPT', 'PUT_AWAY', 'MOISTURE_CHECK', 'ADJUSTMENT', 'STOCK_COUNT', 'ISSUE', 'PLAN', 'RETURN'));
