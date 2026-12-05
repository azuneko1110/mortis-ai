-- A user message may carry only images; every other message still needs visible text.
ALTER TABLE messages DROP CONSTRAINT messages_content_check;
ALTER TABLE messages ADD CONSTRAINT messages_content_check CHECK (role = 'USER' OR length(btrim(content)) > 0);

-- Images a user sends in a conversation. A row without message_id is an upload that has not been sent yet;
-- it expires and is cleaned up if no message claims it.
CREATE TABLE message_images (
    id UUID PRIMARY KEY,
    conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    message_id UUID REFERENCES messages(id) ON DELETE CASCADE,
    position SMALLINT CHECK (position BETWEEN 0 AND 3),
    storage_key VARCHAR(36) NOT NULL UNIQUE,
    content_type VARCHAR(16) NOT NULL CHECK (content_type IN ('image/jpeg', 'image/png')),
    file_size INTEGER NOT NULL CHECK (file_size BETWEEN 1 AND 12582912),
    thumbnail_size INTEGER CHECK (thumbnail_size BETWEEN 1 AND 1048576),
    width INTEGER NOT NULL CHECK (width BETWEEN 1 AND 1568),
    height INTEGER NOT NULL CHECK (height BETWEEN 1 AND 1568),
    created_at TIMESTAMP(6) WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT message_images_attachment CHECK ((message_id IS NULL) = (position IS NULL)),
    UNIQUE (message_id, position)
);
CREATE INDEX message_images_pending_idx ON message_images (conversation_id, created_at) WHERE message_id IS NULL;

-- Reservations cover files before their row exists; retired objects stay recoverable after a crash.
CREATE TABLE chat_image_cleanup (
    storage_key VARCHAR(36) PRIMARY KEY,
    eligible_after TIMESTAMP(6) WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);
