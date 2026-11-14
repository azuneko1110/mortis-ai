CREATE TABLE character_memory_settings (
    character_id UUID PRIMARY KEY REFERENCES characters(id) ON DELETE CASCADE,
    auto_extraction BOOLEAN NOT NULL DEFAULT FALSE,
    completed_turns BIGINT NOT NULL DEFAULT 0 CHECK (completed_turns >= 0),
    enabled_at TIMESTAMP(6) WITH TIME ZONE
);
CREATE TABLE character_memories (
    id UUID PRIMARY KEY,
    character_id UUID NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
    conversation_id UUID REFERENCES conversations(id) ON DELETE SET NULL,
    category VARCHAR(32) NOT NULL CHECK (category IN ('USER_FACT','USER_PREFERENCE','RELATIONSHIP','SHARED_EXPERIENCE','OTHER')),
    content VARCHAR(1000) NOT NULL CHECK (length(btrim(content)) > 0),
    normalized_content VARCHAR(1000) NOT NULL,
    source VARCHAR(8) NOT NULL CHECK (source IN ('MANUAL','AUTO')),
    created_at TIMESTAMP(6) WITH TIME ZONE NOT NULL,
    updated_at TIMESTAMP(6) WITH TIME ZONE NOT NULL CHECK (updated_at >= created_at),
    UNIQUE (character_id, normalized_content)
);
CREATE INDEX character_memories_order_idx ON character_memories(character_id, updated_at DESC, id DESC);
-- Suppress re-extraction of deleted or edited facts, including after a restart.
CREATE TABLE memory_exclusions (
    character_id UUID NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
    content_hash VARCHAR(64) NOT NULL,
    PRIMARY KEY (character_id, content_hash)
);
CREATE TABLE memory_extraction_receipts (
    request_id UUID PRIMARY KEY REFERENCES chat_generations(request_id) ON DELETE CASCADE
);
