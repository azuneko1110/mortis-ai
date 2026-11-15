CREATE TABLE character_relationships (
    character_id UUID PRIMARY KEY REFERENCES characters(id) ON DELETE CASCADE,
    familiarity INTEGER NOT NULL DEFAULT 0 CHECK (familiarity BETWEEN 0 AND 100),
    trust INTEGER NOT NULL DEFAULT 0 CHECK (trust BETWEEN 0 AND 100),
    stage VARCHAR(16) NOT NULL DEFAULT 'STRANGER' CHECK (stage IN ('STRANGER','ACQUAINTANCE','FAMILIAR','CLOSE')),
    updated_at TIMESTAMP(6) WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    version BIGINT NOT NULL DEFAULT 0 CHECK (version >= 0)
);
CREATE TABLE character_emotions (
    character_id UUID PRIMARY KEY REFERENCES characters(id) ON DELETE CASCADE,
    mood VARCHAR(16) NOT NULL DEFAULT 'NEUTRAL' CHECK (mood IN ('NEUTRAL','HAPPY','SAD','WORRIED','FRUSTRATED','CALM')),
    intensity INTEGER NOT NULL DEFAULT 0 CHECK (intensity BETWEEN 0 AND 100),
    updated_at TIMESTAMP(6) WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    version BIGINT NOT NULL DEFAULT 0 CHECK (version >= 0),
    CHECK ((mood='NEUTRAL')=(intensity=0))
);
CREATE TABLE character_state_settings (
    character_id UUID PRIMARY KEY REFERENCES characters(id) ON DELETE CASCADE,
    mode VARCHAR(16) NOT NULL DEFAULT 'MANUAL' CHECK (mode IN ('OFF','MANUAL','LLM_ASSISTED')),
    enabled_at TIMESTAMP(6) WITH TIME ZONE,
    version BIGINT NOT NULL DEFAULT 0 CHECK (version >= 0)
);
CREATE TABLE character_state_evaluations (
    id UUID PRIMARY KEY,
    character_id UUID NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
    status VARCHAR(16) NOT NULL CHECK (status IN ('queued','running','completed','stale','failed')),
    relationship_version BIGINT NOT NULL,
    emotion_version BIGINT NOT NULL,
    settings_version BIGINT NOT NULL,
    personality_updated_at TIMESTAMP(6) WITH TIME ZONE NOT NULL,
    created_at TIMESTAMP(6) WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    evidence_refs JSONB NOT NULL DEFAULT '[]'::jsonb
);
CREATE UNIQUE INDEX character_state_active_evaluation_idx ON character_state_evaluations(character_id) WHERE status IN ('queued','running');
CREATE INDEX character_state_evaluation_order_idx ON character_state_evaluations(character_id,created_at DESC,id DESC);
CREATE TABLE character_state_evaluation_turns (
    request_id UUID PRIMARY KEY REFERENCES chat_generations(request_id) ON DELETE CASCADE,
    evaluation_id UUID NOT NULL REFERENCES character_state_evaluations(id) ON DELETE CASCADE
);
