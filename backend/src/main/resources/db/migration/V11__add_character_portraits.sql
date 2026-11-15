ALTER TABLE characters ADD COLUMN expression_variants_enabled BOOLEAN NOT NULL DEFAULT FALSE;
CREATE TABLE character_portraits (
    id UUID PRIMARY KEY,
    character_id UUID NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
    expression VARCHAR(16) NOT NULL CHECK (expression IN ('DEFAULT','NEUTRAL','HAPPY','SAD','WORRIED','FRUSTRATED','CALM')),
    storage_key VARCHAR(36) NOT NULL UNIQUE,
    original_filename VARCHAR(120) NOT NULL,
    content_type VARCHAR(16) NOT NULL CHECK (content_type='image/png'),
    file_size INTEGER NOT NULL CHECK (file_size BETWEEN 1 AND 16777216),
    width INTEGER NOT NULL CHECK (width BETWEEN 1 AND 4096),
    height INTEGER NOT NULL CHECK (height BETWEEN 1 AND 4096),
    created_at TIMESTAMP(6) WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP(6) WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP CHECK (updated_at>=created_at),
    UNIQUE(character_id,expression)
);
-- Reservations cover files before creation; retired objects remain recoverable after a crash.
CREATE TABLE portrait_cleanup (
    storage_key VARCHAR(36) PRIMARY KEY,
    eligible_after TIMESTAMP(6) WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);
