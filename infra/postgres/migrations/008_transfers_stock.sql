-- Moving coffee from collection points to the wet mill / store / dry mill.
--   stock_locations      places coffee can be (editable in the app)
--   consignments         one trip (truck) from one location to another
--   consignment_items    the farmer deliveries (intake lots) on that trip, with arrival weight/moisture
--   stock_batches        what is in stock after arrival: MIXED (several deliveries) or MICRO (one kept separate)
--   stock_batch_sources  which deliveries (and how many kg) went into each batch: traceability
CREATE TABLE IF NOT EXISTS stock_locations (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    name VARCHAR(80) NOT NULL UNIQUE,
    kind VARCHAR(20) NOT NULL CHECK (kind IN ('COLLECTION_POINT', 'WET_MILL', 'STORE', 'DRY_MILL')),
    district VARCHAR(64),
    active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
INSERT INTO stock_locations (name, kind) VALUES
    ('Collection point', 'COLLECTION_POINT'),
    ('Wet mill', 'WET_MILL'),
    ('Central store', 'STORE'),
    ('Dry mill', 'DRY_MILL')
ON CONFLICT (name) DO NOTHING;

-- Where each delivery is now. NULL location = still at the collection point where it was weighed.
ALTER TABLE intake_lots ADD COLUMN IF NOT EXISTS lot_state VARCHAR(16) NOT NULL DEFAULT 'AT_COLLECTION'
    CHECK (lot_state IN ('AT_COLLECTION', 'IN_TRANSIT', 'RECEIVED'));
ALTER TABLE intake_lots ADD COLUMN IF NOT EXISTS current_location_id UUID REFERENCES stock_locations(id);

CREATE TABLE IF NOT EXISTS consignments (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    code VARCHAR(32) NOT NULL UNIQUE,
    from_location_id UUID NOT NULL REFERENCES stock_locations(id),
    to_location_id UUID NOT NULL REFERENCES stock_locations(id),
    status VARCHAR(12) NOT NULL DEFAULT 'DISPATCHED' CHECK (status IN ('DISPATCHED', 'RECEIVED', 'CANCELLED')),
    vehicle_no VARCHAR(32),
    driver_name VARCHAR(80),
    driver_phone VARCHAR(16),
    seal_no VARCHAR(32),
    notes VARCHAR(300),
    dispatched_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    received_at TIMESTAMPTZ,
    received_by VARCHAR(80),
    receive_note VARCHAR(300),
    client_ref VARCHAR(96) UNIQUE,
    CHECK (from_location_id <> to_location_id)
);

CREATE TABLE IF NOT EXISTS consignment_items (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    consignment_id UUID NOT NULL REFERENCES consignments(id) ON DELETE CASCADE,
    intake_lot_id UUID NOT NULL REFERENCES intake_lots(id),
    sent_kg NUMERIC(12, 3) NOT NULL CHECK (sent_kg > 0),
    keep_separate BOOLEAN NOT NULL DEFAULT FALSE,
    received_kg NUMERIC(12, 3) CHECK (received_kg >= 0),
    received_moisture_pct NUMERIC(4, 1),
    received_moisture_readings JSONB,
    note VARCHAR(200),
    UNIQUE (consignment_id, intake_lot_id)
);
CREATE INDEX IF NOT EXISTS consignment_items_lot_idx ON consignment_items (intake_lot_id);

CREATE TABLE IF NOT EXISTS stock_batches (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    code VARCHAR(32) NOT NULL UNIQUE,
    kind VARCHAR(8) NOT NULL CHECK (kind IN ('MIXED', 'MICRO')),
    product VARCHAR(20) NOT NULL,
    location_id UUID NOT NULL REFERENCES stock_locations(id),
    consignment_id UUID REFERENCES consignments(id),
    kg NUMERIC(12, 3) NOT NULL CHECK (kg >= 0),
    moisture_pct NUMERIC(4, 1),
    status VARCHAR(12) NOT NULL DEFAULT 'IN_STOCK' CHECK (status IN ('IN_STOCK', 'PROCESSING', 'USED')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS stock_batch_sources (
    batch_id UUID NOT NULL REFERENCES stock_batches(id) ON DELETE CASCADE,
    intake_lot_id UUID NOT NULL REFERENCES intake_lots(id),
    kg NUMERIC(12, 3) NOT NULL,
    PRIMARY KEY (batch_id, intake_lot_id)
);
