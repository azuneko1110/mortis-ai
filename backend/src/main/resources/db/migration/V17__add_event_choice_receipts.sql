-- V16 receipts remain intact. Legacy internal completions have no fabricated choice or result.
ALTER TABLE character_event_progress ADD COLUMN choice_id VARCHAR(80);
ALTER TABLE character_event_progress ADD COLUMN resolution JSONB;
ALTER TABLE character_event_progress ADD CONSTRAINT character_event_choice_receipt_check CHECK (
    (choice_id IS NULL AND resolution IS NULL)
    OR (status='COMPLETED' AND choice_id IS NOT NULL
        AND choice_id ~ '^[a-z][a-z0-9_.-]{0,79}$'
        AND resolution IS NOT NULL AND jsonb_typeof(resolution)='object')
);
