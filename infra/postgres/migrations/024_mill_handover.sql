-- Store hands coffee over to milling, and the mill confirms it got it, before any milling starts.
ALTER TABLE mill_runs DROP CONSTRAINT IF EXISTS mill_runs_status_check;
ALTER TABLE mill_runs ADD CONSTRAINT mill_runs_status_check CHECK (status IN ('ISSUED', 'CHECK', 'PROCESSING', 'DRYING', 'READY', 'DONE', 'CANCELLED'));
ALTER TABLE mill_runs ADD COLUMN IF NOT EXISTS received_kg NUMERIC(12, 3);
ALTER TABLE mill_runs ADD COLUMN IF NOT EXISTS received_at TIMESTAMPTZ;
ALTER TABLE mill_runs ADD COLUMN IF NOT EXISTS received_by VARCHAR(80);
