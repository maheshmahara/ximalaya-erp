-- How a delivery travels to the store: our truck, a bus or jeep (public vehicle), the farmer brings it himself,
-- or DIRECT (sent straight from the field at intake, kept for older records).
ALTER TABLE consignments DROP CONSTRAINT IF EXISTS consignments_kind_check;
ALTER TABLE consignments ADD CONSTRAINT consignments_kind_check CHECK (kind IN ('TRUCK', 'BUS', 'FARMER', 'DIRECT'));
