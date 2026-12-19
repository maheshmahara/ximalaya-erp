-- Store floor map: where each position (bay / rack) sits on a grid, and an optional zone name.
ALTER TABLE store_positions ADD COLUMN IF NOT EXISTS grid_row INT CHECK (grid_row >= 0 AND grid_row < 50);
ALTER TABLE store_positions ADD COLUMN IF NOT EXISTS grid_col INT CHECK (grid_col >= 0 AND grid_col < 50);
ALTER TABLE store_positions ADD COLUMN IF NOT EXISTS zone VARCHAR(40);
CREATE UNIQUE INDEX IF NOT EXISTS store_positions_cell_idx
    ON store_positions (location_id, grid_row, grid_col) WHERE grid_row IS NOT NULL AND grid_col IS NOT NULL;
