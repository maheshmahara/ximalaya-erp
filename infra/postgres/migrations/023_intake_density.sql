-- Bean density at intake (g/L, several readings and their average), next to the moisture readings.
ALTER TABLE intake_lots ADD COLUMN IF NOT EXISTS density_readings JSONB;
ALTER TABLE intake_lots ADD COLUMN IF NOT EXISTS density_g_per_l NUMERIC(6, 1);
