-- Field intake: moisture (M1 meter) for dry cherry, parchment and green bean.
ALTER TABLE intake_lots ADD COLUMN IF NOT EXISTS moisture_pct NUMERIC(4, 1);
ALTER TABLE intake_lots ADD COLUMN IF NOT EXISTS moisture_readings JSONB;
