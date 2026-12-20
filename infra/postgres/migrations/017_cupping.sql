-- Cupping (QC): a 250 g sample of each roasted batch goes to the QC grader. The grader cups it with
-- his class in a blind session (each cupper scores on their phone through a share link), compares
-- the class with his own scores and sets the final result, which decides packing and labels.
-- Form: SCA cupping form (100 points).
CREATE TABLE IF NOT EXISTS cupping_samples (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    code VARCHAR(32) NOT NULL UNIQUE,
    batch_id UUID NOT NULL REFERENCES stock_batches(id),
    grams INT NOT NULL DEFAULT 250 CHECK (grams BETWEEN 50 AND 2000),
    sent_to VARCHAR(80),
    sent_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    status VARCHAR(8) NOT NULL DEFAULT 'SENT' CHECK (status IN ('SENT', 'CUPPING', 'FINAL')),
    note VARCHAR(200),
    client_ref VARCHAR(96) UNIQUE
);

CREATE TABLE IF NOT EXISTS cupping_sessions (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    code VARCHAR(32) NOT NULL UNIQUE,
    title VARCHAR(100) NOT NULL,
    grader_name VARCHAR(80) NOT NULL,
    held_on DATE NOT NULL DEFAULT CURRENT_DATE,
    form VARCHAR(8) NOT NULL DEFAULT 'SCA',
    status VARCHAR(8) NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'CLOSED')),
    share_token VARCHAR(40) NOT NULL UNIQUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS cupping_session_samples (
    session_id UUID NOT NULL REFERENCES cupping_sessions(id) ON DELETE CASCADE,
    sample_id UUID NOT NULL REFERENCES cupping_samples(id),
    blind_code VARCHAR(4) NOT NULL,
    PRIMARY KEY (session_id, sample_id),
    UNIQUE (session_id, blind_code)
);

CREATE TABLE IF NOT EXISTS cupping_scores (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    session_id UUID NOT NULL REFERENCES cupping_sessions(id) ON DELETE CASCADE,
    sample_id UUID NOT NULL REFERENCES cupping_samples(id),
    cupper_name VARCHAR(60) NOT NULL,
    role VARCHAR(8) NOT NULL DEFAULT 'CUPPER' CHECK (role IN ('GRADER', 'CUPPER')),
    attrs JSONB NOT NULL,
    total NUMERIC(5, 2) NOT NULL,
    notes TEXT[] NOT NULL DEFAULT '{}',
    comment VARCHAR(300),
    submitted_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (session_id, sample_id, cupper_name)
);

CREATE TABLE IF NOT EXISTS cupping_results (
    sample_id UUID PRIMARY KEY REFERENCES cupping_samples(id),
    session_id UUID REFERENCES cupping_sessions(id),
    final_score NUMERIC(5, 2) NOT NULL CHECK (final_score BETWEEN 0 AND 100),
    grade VARCHAR(16) NOT NULL,
    notes TEXT[] NOT NULL DEFAULT '{}',
    recommended_use VARCHAR(12) CHECK (recommended_use IN ('FILTER', 'ESPRESSO', 'OMNI', 'DRIP_BAG', 'BLEND')),
    approved BOOLEAN NOT NULL DEFAULT FALSE,
    comment VARCHAR(400),
    decided_by VARCHAR(80),
    decided_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

ALTER TABLE stock_batches ADD COLUMN IF NOT EXISTS cup_score NUMERIC(5, 2);
ALTER TABLE stock_batches ADD COLUMN IF NOT EXISTS cup_notes TEXT[];
ALTER TABLE stock_batches ADD COLUMN IF NOT EXISTS cup_approved BOOLEAN;
