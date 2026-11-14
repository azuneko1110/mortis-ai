CREATE TABLE characters (
    id UUID PRIMARY KEY,
    name VARCHAR(80) NOT NULL CHECK (length(btrim(name)) > 0),
    description VARCHAR(500) NOT NULL DEFAULT '',
    avatar VARCHAR(16) CHECK (avatar IN ('sparkles', 'moon', 'flower', 'leaf')),
    personality VARCHAR(2000) NOT NULL DEFAULT '',
    system_prompt VARCHAR(4000) NOT NULL DEFAULT '',
    created_at TIMESTAMP(6) WITH TIME ZONE NOT NULL,
    updated_at TIMESTAMP(6) WITH TIME ZONE NOT NULL,
    CONSTRAINT characters_timestamp_order CHECK (updated_at >= created_at)
);

CREATE TABLE conversations (
    id UUID PRIMARY KEY,
    title VARCHAR(160) NOT NULL CHECK (length(btrim(title)) > 0),
    character_id UUID REFERENCES characters(id) ON DELETE SET NULL,
    created_at TIMESTAMP(6) WITH TIME ZONE NOT NULL,
    updated_at TIMESTAMP(6) WITH TIME ZONE NOT NULL,
    CONSTRAINT conversations_timestamp_order CHECK (updated_at >= created_at)
);

CREATE TABLE messages (
    id UUID PRIMARY KEY,
    conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    role VARCHAR(16) NOT NULL CHECK (role IN ('USER', 'ASSISTANT')),
    content VARCHAR(16000) NOT NULL CHECK (length(btrim(content)) > 0),
    created_at TIMESTAMP(6) WITH TIME ZONE NOT NULL
);

CREATE INDEX characters_created_idx ON characters (created_at DESC, id DESC);
CREATE INDEX conversations_character_idx ON conversations (character_id);
CREATE INDEX conversations_updated_idx ON conversations (updated_at DESC, id DESC);
CREATE INDEX messages_conversation_order_idx ON messages (conversation_id, created_at ASC, id ASC);
