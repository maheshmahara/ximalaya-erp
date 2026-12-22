-- How the sacks reach us after a field intake:
--   OPERATOR_PICKUP  our intake operator brings them to the collection point
--   FARMER_TO_POINT  the farmer brings them to the collection point
--   FARMER_TO_STORE  the farmer sends them straight to the Central store by public vehicle
-- A direct delivery is a consignment without a "from" place (kind DIRECT); the store receives it like any truck.
ALTER TABLE intake_lots ADD COLUMN IF NOT EXISTS delivery_mode VARCHAR(16) NOT NULL DEFAULT 'FARMER_TO_POINT';
ALTER TABLE intake_lots DROP CONSTRAINT IF EXISTS intake_lots_delivery_mode_check;
ALTER TABLE intake_lots ADD CONSTRAINT intake_lots_delivery_mode_check
    CHECK (delivery_mode IN ('OPERATOR_PICKUP', 'FARMER_TO_POINT', 'FARMER_TO_STORE'));
ALTER TABLE intake_lots ADD COLUMN IF NOT EXISTS sacks INT CHECK (sacks IS NULL OR sacks BETWEEN 0 AND 1000);

ALTER TABLE consignments ALTER COLUMN from_location_id DROP NOT NULL;
ALTER TABLE consignments ADD COLUMN IF NOT EXISTS kind VARCHAR(8) NOT NULL DEFAULT 'TRUCK';
ALTER TABLE consignments DROP CONSTRAINT IF EXISTS consignments_kind_check;
ALTER TABLE consignments ADD CONSTRAINT consignments_kind_check CHECK (kind IN ('TRUCK', 'DIRECT'));
ALTER TABLE consignments ADD COLUMN IF NOT EXISTS carrier VARCHAR(80);          -- bus / jeep / courier name
ALTER TABLE consignments ADD COLUMN IF NOT EXISTS expected_at TIMESTAMPTZ;
ALTER TABLE consignments ADD COLUMN IF NOT EXISTS sacks INT;
