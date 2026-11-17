ALTER TABLE characters ADD COLUMN example_dialogues jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE characters ADD CONSTRAINT characters_example_dialogues_array
    CHECK (jsonb_typeof(example_dialogues) = 'array' AND jsonb_array_length(example_dialogues) <= 10);
