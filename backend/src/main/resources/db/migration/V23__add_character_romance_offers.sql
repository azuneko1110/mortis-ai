-- Character-initiated confessions. The application chooses the reply (request_id) in which the
-- character confesses; the user answers ACCEPTED, DECLINED or DEFERRED ("later"). The next reply
-- acknowledges that answer once, recorded by acknowledged_request_id so a retry repeats it.
-- CLOSED means the offer lapsed (its reply failed, romance was turned off or the user confessed).
CREATE TABLE character_romance_offers (
    id UUID PRIMARY KEY,
    character_id UUID NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
    request_id UUID NOT NULL UNIQUE,
    status VARCHAR(16) NOT NULL CHECK (status IN ('OPEN','ACCEPTED','DECLINED','DEFERRED','CLOSED')),
    created_at TIMESTAMP(6) WITH TIME ZONE NOT NULL,
    responded_at TIMESTAMP(6) WITH TIME ZONE,
    acknowledged_request_id UUID UNIQUE,
    CHECK ((status IN ('OPEN','CLOSED')) = (responded_at IS NULL)),
    CHECK (acknowledged_request_id IS NULL OR status IN ('ACCEPTED','DECLINED','DEFERRED'))
);
CREATE UNIQUE INDEX character_romance_offers_open ON character_romance_offers(character_id) WHERE status='OPEN';
CREATE INDEX character_romance_offers_recent ON character_romance_offers(character_id, created_at DESC);
