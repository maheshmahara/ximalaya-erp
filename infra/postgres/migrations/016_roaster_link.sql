-- Live roaster: where the ERP finds the roaster (ESP32 web API) and the token a bridge uses.
CREATE TABLE IF NOT EXISTS roaster_link (
    id INT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    url VARCHAR(120),
    username VARCHAR(20) NOT NULL DEFAULT 'roaster',
    password VARCHAR(80),
    push_token VARCHAR(64),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
