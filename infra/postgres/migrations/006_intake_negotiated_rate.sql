-- Field intake: the rate is bargained with each farmer/collector at the field.
-- rate_per_kg_npr holds the agreed (paid) rate; grade_rate_npr keeps what the grade rules alone would pay.
ALTER TABLE intake_lots ADD COLUMN IF NOT EXISTS rate_basis VARCHAR(12) NOT NULL DEFAULT 'GRADE';
ALTER TABLE intake_lots ADD COLUMN IF NOT EXISTS grade_rate_npr NUMERIC(14, 2);
