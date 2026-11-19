-- Explicit independent consent; existing and new characters remain opted out.
ALTER TABLE character_state_settings ADD COLUMN natural_event_invitations_enabled BOOLEAN NOT NULL DEFAULT FALSE;

-- Derived scope/matches only, never transcripts. No FK to conversation/generation history.
CREATE TABLE character_event_invitation_turns (
    generation_id UUID PRIMARY KEY,
    character_id UUID NOT NULL,
    owner_id UUID NOT NULL,
    epoch BIGINT NOT NULL CHECK (epoch>=0),
    settings_version BIGINT NOT NULL CHECK (settings_version>=0),
    enabled BOOLEAN NOT NULL,
    completed_sequence BIGINT,
    completed_at TIMESTAMPTZ,
    matches JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(matches)='array'),
    status VARCHAR(16) NOT NULL DEFAULT 'CAPTURED' CHECK (status IN ('CAPTURED','PENDING','DONE','STALE')),
    FOREIGN KEY(character_id,owner_id) REFERENCES characters(id,owner_id) ON DELETE CASCADE,
    CHECK ((completed_sequence IS NULL)=(completed_at IS NULL))
);
CREATE INDEX invitation_turn_latest ON character_event_invitation_turns(character_id,completed_sequence DESC) WHERE completed_sequence IS NOT NULL;
CREATE INDEX invitation_turn_pending ON character_event_invitation_turns(character_id,completed_sequence) WHERE status='PENDING';

CREATE TABLE character_event_invitations (
    id UUID PRIMARY KEY,
    character_id UUID NOT NULL,
    owner_id UUID NOT NULL,
    event_id VARCHAR(80) NOT NULL,
    definition_version INTEGER NOT NULL CHECK (definition_version>0),
    epoch BIGINT NOT NULL CHECK (epoch>=0),
    settings_version BIGINT NOT NULL CHECK (settings_version>=0),
    source_generation_id UUID NOT NULL UNIQUE,
    source_sequence BIGINT NOT NULL,
    attempt_id UUID NOT NULL UNIQUE,
    status VARCHAR(16) NOT NULL CHECK (status IN ('OFFERED','ACCEPTED','DISMISSED','EXPIRED')),
    content JSONB NOT NULL CHECK (jsonb_typeof(content)='object'),
    offered_at TIMESTAMPTZ NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL,
    FOREIGN KEY(character_id,owner_id) REFERENCES characters(id,owner_id) ON DELETE CASCADE,
    CHECK(expires_at>offered_at)
);
CREATE UNIQUE INDEX invitation_one_active ON character_event_invitations(character_id) WHERE status='OFFERED';
CREATE INDEX invitation_frequency ON character_event_invitations(character_id,offered_at DESC);
CREATE INDEX invitation_dismissal ON character_event_invitations(character_id,event_id,updated_at DESC) WHERE status='DISMISSED';
