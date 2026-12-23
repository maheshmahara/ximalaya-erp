-- Green coffee is graded on screens 17, 16 and 15 only (below 15 goes with the rejects).
-- Older mill outputs keep their grades (18+, 14-15, below 14) so the history stays true.
ALTER TABLE mill_outputs DROP CONSTRAINT IF EXISTS mill_outputs_grade_check;
ALTER TABLE mill_outputs ADD CONSTRAINT mill_outputs_grade_check CHECK (grade IN (
    'SCREEN_17', 'SCREEN_16', 'SCREEN_15', 'REJECT', 'HUSK', 'PARCHMENT', 'DRY_CHERRY', 'PULP',
    'SCREEN_18', 'SCREEN_14', 'SCREEN_LOW'));
