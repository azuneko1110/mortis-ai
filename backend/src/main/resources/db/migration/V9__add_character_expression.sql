-- Presentation preferences only; historical message text and prior migrations are unchanged.
ALTER TABLE characters
    ADD COLUMN expression_style VARCHAR(16) NOT NULL DEFAULT 'DIALOGUE'
        CHECK (expression_style IN ('DIALOGUE','ROLEPLAY','LIGHT_NOVEL')),
    ADD COLUMN response_length VARCHAR(8) NOT NULL DEFAULT 'MEDIUM'
        CHECK (response_length IN ('SHORT','MEDIUM','DETAILED')),
    ADD COLUMN internal_monologue_enabled BOOLEAN NOT NULL DEFAULT FALSE;
