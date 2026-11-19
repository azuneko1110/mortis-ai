-- Kept across explicit resets so requests from previous runs cannot be replayed.
CREATE TABLE character_event_epochs (
    character_id UUID PRIMARY KEY REFERENCES characters(id) ON DELETE CASCADE,
    revision BIGINT NOT NULL DEFAULT 0 CHECK (revision >= 0)
);

-- Character-owned receipts, with no conversation/message/generation dependency.
CREATE TABLE character_event_progress (
    character_id UUID NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
    event_id VARCHAR(80) NOT NULL CHECK (event_id ~ '^[a-z][a-z0-9_.-]{0,79}$'),
    definition_version INTEGER NOT NULL CHECK (definition_version > 0),
    epoch BIGINT NOT NULL CHECK (epoch >= 0),
    attempt_id UUID NOT NULL UNIQUE,
    status VARCHAR(16) NOT NULL CHECK (status IN ('IN_PROGRESS','COMPLETED')),
    started_at TIMESTAMP(6) WITH TIME ZONE NOT NULL,
    completed_at TIMESTAMP(6) WITH TIME ZONE,
    outcome_key VARCHAR(80),
    version BIGINT NOT NULL DEFAULT 0 CHECK (version >= 0),
    PRIMARY KEY (character_id,event_id),
    CHECK ((status='IN_PROGRESS' AND completed_at IS NULL AND outcome_key IS NULL AND version=0)
        OR (status='COMPLETED' AND completed_at IS NOT NULL AND outcome_key IS NOT NULL AND version=1)),
    CHECK (completed_at IS NULL OR completed_at >= started_at),
    CHECK (outcome_key IS NULL OR outcome_key ~ '^[a-z][a-z0-9_.-]{0,79}$')
);
