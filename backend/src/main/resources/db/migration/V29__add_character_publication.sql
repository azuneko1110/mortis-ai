-- Characters stay private until their owner publishes them. Copies of a public character keep only its author's name.
ALTER TABLE characters
    ADD COLUMN published_at TIMESTAMP(6) WITH TIME ZONE,
    ADD COLUMN copied_from_author VARCHAR(80),
    ADD CONSTRAINT characters_copies_stay_private CHECK (copied_from_author IS NULL OR published_at IS NULL);
CREATE INDEX characters_published_idx ON characters (published_at DESC, id DESC) WHERE published_at IS NOT NULL;
