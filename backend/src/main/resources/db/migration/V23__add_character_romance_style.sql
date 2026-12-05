-- How a character expresses romantic feelings (jealousy, sulking, wanting attention), authored
-- next to the disposition. AUTO lets the character's personality decide.
ALTER TABLE character_relationships
    ADD COLUMN romance_style VARCHAR(16) NOT NULL DEFAULT 'AUTO'
        CHECK (romance_style IN ('AUTO','TSUNDERE','DIRECT','RESERVED','CLINGY'));
