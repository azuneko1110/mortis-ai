CREATE TABLE character_lore_entries (
    id UUID PRIMARY KEY,
    character_id UUID NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
    name VARCHAR(120) NOT NULL CHECK (length(btrim(name))>0),
    content VARCHAR(8000) NOT NULL CHECK (length(btrim(content))>0),
    keywords JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(keywords)='array' AND jsonb_array_length(keywords)<=20),
    category VARCHAR(16) NOT NULL DEFAULT 'OTHER' CHECK (category IN ('CHARACTER','LOCATION','EVENT','ORGANIZATION','OTHER')),
    canon_type VARCHAR(24) NOT NULL DEFAULT 'CANON' CHECK (canon_type IN ('CANON','HEADCANON','ALTERNATE_UNIVERSE')),
    activation_mode VARCHAR(8) NOT NULL DEFAULT 'KEYWORD' CHECK (activation_mode IN ('KEYWORD','ALWAYS')),
    priority INTEGER NOT NULL DEFAULT 50 CHECK (priority BETWEEN 0 AND 100),
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP(6) WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP(6) WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP CHECK (updated_at>=created_at),
    version BIGINT NOT NULL DEFAULT 0 CHECK (version>=0),
    CHECK (activation_mode<>'KEYWORD' OR jsonb_array_length(keywords)>0)
);
CREATE INDEX character_lore_order_idx ON character_lore_entries(character_id,priority DESC,id);
