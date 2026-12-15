-- Applied by explicit upgrade-schema while writers are stopped.
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE INDEX messages_content_trgm_idx ON messages USING gin (lower(content) gin_trgm_ops);
CREATE INDEX conversations_latest_character_idx ON conversations (owner_id, character_id, updated_at DESC, id DESC)
    WHERE character_id IS NOT NULL;
CREATE INDEX message_images_expiry_idx ON message_images (created_at) WHERE message_id IS NULL;
CREATE INDEX chat_image_cleanup_due_idx ON chat_image_cleanup (eligible_after, storage_key);
CREATE INDEX message_images_conversation_idx ON message_images (conversation_id);
