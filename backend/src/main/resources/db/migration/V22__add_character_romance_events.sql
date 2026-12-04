-- Romance milestones: confessions (with the outcome the application decided before the reply) and
-- break-ups. A confession is keyed by its generation request, so a retried reply reuses its outcome.
-- No generation or conversation FK: deleting history never undoes a decided outcome.
CREATE TABLE character_romance_events (
    id UUID PRIMARY KEY,
    character_id UUID NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
    kind VARCHAR(16) NOT NULL CHECK (kind IN ('CONFESSION','BREAKUP')),
    outcome VARCHAR(16) CHECK (outcome IN ('ACCEPT','NOT_YET','DECLINE')),
    request_id UUID UNIQUE,
    created_at TIMESTAMP(6) WITH TIME ZONE NOT NULL,
    CHECK ((kind='CONFESSION' AND outcome IS NOT NULL AND request_id IS NOT NULL)
        OR (kind='BREAKUP' AND outcome IS NULL AND request_id IS NULL))
);
CREATE INDEX character_romance_events_recent ON character_romance_events(character_id, created_at DESC);
