-- Opt-in fictional romance track. It lives on the relationship row so the existing relationship
-- version guards every romance change with the same optimistic lock as familiarity and trust.
ALTER TABLE character_relationships
    ADD COLUMN romance_enabled BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN romance_disposition VARCHAR(8) NOT NULL DEFAULT 'SLOW'
        CHECK (romance_disposition IN ('OPEN','SLOW','NEVER')),
    ADD COLUMN affection INTEGER NOT NULL DEFAULT 0 CHECK (affection BETWEEN 0 AND 100),
    ADD COLUMN romance_status VARCHAR(16) NOT NULL DEFAULT 'NONE'
        CHECK (romance_status IN ('NONE','INTERESTED','DATING')),
    ADD CONSTRAINT character_relationship_romance_status
        CHECK (romance_enabled OR romance_status='NONE');

-- Basic progression records the affection it applied, like familiarity and trust.
ALTER TABLE character_turn_progression
    ADD COLUMN affection_change INTEGER NOT NULL DEFAULT 0 CHECK (affection_change BETWEEN 0 AND 1),
    ADD CONSTRAINT character_turn_progression_affection_credit CHECK (credited OR affection_change=0);
