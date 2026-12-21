-- Admin panel: staff accounts, settings (prices, limits, formulas, process rules), approvals, backups.
-- Safe to run again.

-- Staff accounts (same shape as the earlier auth module, in case that was never applied)
CREATE TABLE IF NOT EXISTS users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email VARCHAR(255) UNIQUE NOT NULL,
    hashed_password VARCHAR(255) NOT NULL,
    full_name VARCHAR(128) NOT NULL,
    role VARCHAR(16) NOT NULL DEFAULT 'OPERATOR',
    is_active BOOLEAN NOT NULL DEFAULT true,
    last_login_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);
ALTER TABLE users ADD COLUMN IF NOT EXISTS phone VARCHAR(16);
ALTER TABLE users ADD COLUMN IF NOT EXISTS location_id UUID REFERENCES stock_locations(id);
ALTER TABLE users ADD COLUMN IF NOT EXISTS note VARCHAR(200);

CREATE TABLE IF NOT EXISTS audit_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    user_email VARCHAR(255),
    role VARCHAR(32),
    action VARCHAR(64) NOT NULL,
    resource_type VARCHAR(64) NOT NULL,
    resource_id VARCHAR(128),
    ip_address VARCHAR(45),
    user_agent TEXT,
    payload JSONB,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS audit_logs_created_idx ON audit_logs (created_at DESC);

-- The demo accounts had their passwords printed on the sign-in screen (and in the public repo).
-- Switch them off; the first real admin is created with a one-time setup code.
UPDATE users SET is_active = false, note = 'Demo account switched off: its password was public'
WHERE lower(email) IN ('operator.wh1@ximalayacoffee.com', 'manager.ruru@ximalayacoffee.com', 'admin@ximalayacoffee.com')
  AND is_active;

-- Settings: one JSON value per key; the code falls back to built-in defaults for anything missing
CREATE TABLE IF NOT EXISTS app_settings (
    key VARCHAR(48) PRIMARY KEY,
    value JSONB NOT NULL,
    updated_by VARCHAR(255),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Approvals. HOLD: the action waits until approved. REVIEW: done already, an admin checks it.
CREATE TABLE IF NOT EXISTS approvals (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code VARCHAR(24) UNIQUE NOT NULL,
    kind VARCHAR(24) NOT NULL CHECK (kind IN ('RATE', 'PAYMENT', 'ADVANCE', 'STOCK_ADJUST', 'STOCK_COUNT', 'TRANSFER_LOSS', 'MILL_YIELD', 'ROAST_LOSS', 'CUPPING')),
    mode VARCHAR(8) NOT NULL CHECK (mode IN ('HOLD', 'REVIEW')),
    status VARCHAR(10) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED')),
    ref_code VARCHAR(40),
    title VARCHAR(200) NOT NULL,
    detail VARCHAR(600),
    amount NUMERIC(14, 2),
    payload JSONB,
    requested_by VARCHAR(255),
    requested_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    decided_by VARCHAR(255),
    decided_at TIMESTAMPTZ,
    decision_note VARCHAR(300),
    result JSONB
);
CREATE INDEX IF NOT EXISTS approvals_status_idx ON approvals (status, requested_at);
CREATE INDEX IF NOT EXISTS approvals_ref_idx ON approvals (ref_code);

-- Backups taken by the admin panel before clearing data (each table as JSON rows)
CREATE TABLE IF NOT EXISTS data_backups (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    label VARCHAR(120) NOT NULL,
    tables JSONB NOT NULL,
    row_counts JSONB NOT NULL,
    created_by VARCHAR(255),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Selling price per pack size (for Sales, set in the admin panel)
ALTER TABLE pack_skus ADD COLUMN IF NOT EXISTS price_npr NUMERIC(10, 2);
