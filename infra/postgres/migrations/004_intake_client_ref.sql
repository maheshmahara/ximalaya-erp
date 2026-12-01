-- Field intake: each tablet record carries its own reference so a retried sync
-- returns the stored lot instead of booking the delivery twice.
ALTER TABLE intake_lots ADD COLUMN IF NOT EXISTS client_ref VARCHAR(64);
CREATE UNIQUE INDEX IF NOT EXISTS intake_lots_client_ref_key ON intake_lots (client_ref);
