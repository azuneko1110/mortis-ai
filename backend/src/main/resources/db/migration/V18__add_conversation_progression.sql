-- Internal opt-in only. No existing or new character is automatically enabled.
CREATE TABLE character_progression_controls (
    character_id UUID PRIMARY KEY REFERENCES characters(id) ON DELETE CASCADE,
    basic_enabled BOOLEAN NOT NULL DEFAULT FALSE,
    revision BIGINT NOT NULL DEFAULT 0 CHECK (revision >= 0),
    fingerprint_key BYTEA CHECK (fingerprint_key IS NULL OR octet_length(fingerprint_key)=32)
);

-- Scope is captured once, when the original generation starts, and never renewed on retry.
-- Deliberately no FK: character deletion detaches existing conversations/receipts.
ALTER TABLE chat_generations ADD COLUMN progression_character_id UUID;
ALTER TABLE chat_generations ADD COLUMN progression_owner_id UUID;
ALTER TABLE chat_generations ADD COLUMN progression_epoch BIGINT;
ALTER TABLE chat_generations ADD COLUMN progression_revision BIGINT;
ALTER TABLE chat_generations ADD COLUMN progression_policy INTEGER;
ALTER TABLE chat_generations ADD COLUMN progression_enabled BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE chat_generations ADD CONSTRAINT chat_generation_progression_scope CHECK (
    (progression_character_id IS NULL AND progression_owner_id IS NULL AND progression_epoch IS NULL
      AND progression_revision IS NULL AND progression_policy IS NULL AND NOT progression_enabled)
    OR (progression_character_id IS NOT NULL AND progression_owner_id IS NOT NULL
      AND progression_epoch IS NOT NULL AND progression_epoch>=0 AND progression_revision IS NOT NULL
      AND progression_revision>=0 AND progression_policy IS NOT NULL AND progression_policy>0)
);

-- One durable work item/receipt per authoritative generation. Epoch and policy are NOT identity.
-- No conversation/message/generation FK: deleting history is not progression rollback.
CREATE TABLE character_turn_progression (
    generation_id UUID PRIMARY KEY,
    owner_id UUID NOT NULL,
    character_id UUID NOT NULL,
    method VARCHAR(16) NOT NULL DEFAULT 'BASIC' CHECK (method='BASIC'),
    epoch BIGINT NOT NULL CHECK (epoch>=0),
    control_revision BIGINT NOT NULL CHECK (control_revision>=0),
    policy_version INTEGER NOT NULL CHECK (policy_version>0),
    completed_sequence BIGINT NOT NULL UNIQUE,
    completed_at TIMESTAMP(6) WITH TIME ZONE NOT NULL,
    status VARCHAR(16) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','RUNNING','APPLIED','SKIPPED','STALE','FAILED')),
    reason VARCHAR(32),
    fingerprint VARCHAR(64) CHECK (fingerprint IS NULL OR fingerprint ~ '^[a-f0-9]{64}$'),
    shingles JSONB CHECK (shingles IS NULL OR (jsonb_typeof(shingles)='array' AND jsonb_array_length(shingles)<=64)),
    credited BOOLEAN NOT NULL DEFAULT FALSE,
    familiarity_change INTEGER NOT NULL DEFAULT 0 CHECK (familiarity_change BETWEEN 0 AND 1),
    trust_change INTEGER NOT NULL DEFAULT 0 CHECK (trust_change BETWEEN 0 AND 1),
    relationship_version_before BIGINT CHECK (relationship_version_before>=0),
    relationship_version_after BIGINT CHECK (relationship_version_after>=0),
    attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 3),
    claim_id UUID,
    lease_until TIMESTAMP(6) WITH TIME ZONE,
    next_attempt_at TIMESTAMP(6) WITH TIME ZONE NOT NULL,
    processed_at TIMESTAMP(6) WITH TIME ZONE,
    FOREIGN KEY(owner_id,character_id) REFERENCES characters(owner_id,id) ON DELETE CASCADE,
    CHECK ((status='RUNNING' AND claim_id IS NOT NULL AND lease_until IS NOT NULL)
      OR (status<>'RUNNING' AND claim_id IS NULL AND lease_until IS NULL)),
    CHECK ((status IN ('PENDING','RUNNING') AND processed_at IS NULL)
      OR (status NOT IN ('PENDING','RUNNING') AND processed_at IS NOT NULL)),
    CHECK (credited=(status='APPLIED')),
    CHECK (credited OR (familiarity_change=0 AND trust_change=0)),
    CHECK (NOT credited OR (relationship_version_before IS NOT NULL AND relationship_version_after IS NOT NULL
      AND relationship_version_after>=relationship_version_before))
);
CREATE INDEX character_progression_pending_idx ON character_turn_progression(next_attempt_at,completed_sequence) WHERE status IN ('PENDING','RUNNING');
CREATE INDEX character_progression_order_idx ON character_turn_progression(character_id,completed_sequence);
CREATE INDEX character_progression_credits_idx ON character_turn_progression(character_id,completed_at) WHERE credited;
CREATE INDEX character_progression_applied_credits_idx ON character_turn_progression(character_id,processed_at) WHERE credited;
CREATE INDEX character_progression_fingerprints_idx ON character_turn_progression(character_id,completed_at DESC,completed_sequence DESC) WHERE fingerprint IS NOT NULL;
