-- Preserve established characters; new API/entity creations explicitly use MEDIUM.
ALTER TABLE characters ADD COLUMN initiative VARCHAR(8) NOT NULL DEFAULT 'LOW'
    CHECK (initiative IN ('LOW','MEDIUM','HIGH'));
