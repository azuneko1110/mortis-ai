-- One stored scene per event attempt. Scenes are written before the attempt row exists, so there is
-- no foreign key to character_event_progress; attempt_id is unique there too.
CREATE TABLE character_event_scenes (
    attempt_id UUID PRIMARY KEY,
    character_id UUID NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
    event_id VARCHAR(80) NOT NULL CHECK (event_id ~ '^[a-z][a-z0-9_.-]{0,79}$'),
    definition_version INTEGER NOT NULL CHECK (definition_version > 0),
    epoch BIGINT NOT NULL CHECK (epoch >= 0),
    theme_id VARCHAR(80) NOT NULL CHECK (theme_id ~ '^[a-z][a-z0-9_.-]{0,79}$'),
    language VARCHAR(8) NOT NULL CHECK (language IN ('en','zh-CN')),
    source VARCHAR(16) NOT NULL CHECK (source IN ('GENERATED','TEMPLATE')),
    failure VARCHAR(32) CHECK (failure IS NULL OR failure ~ '^[a-z][a-z0-9_.-]{0,31}$'),
    scene JSONB NOT NULL CHECK (jsonb_typeof(scene)='object'),
    outcomes JSONB NOT NULL CHECK (jsonb_typeof(outcomes)='object'),
    recall JSONB CHECK (recall IS NULL OR jsonb_typeof(recall)='object'),
    created_at TIMESTAMP(6) WITH TIME ZONE NOT NULL,
    CHECK ((source='GENERATED' AND failure IS NULL AND recall IS NOT NULL) OR (source='TEMPLATE' AND recall IS NULL))
);
CREATE INDEX character_event_scenes_recent ON character_event_scenes (character_id, created_at DESC);
