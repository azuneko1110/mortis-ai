CREATE EXTENSION IF NOT EXISTS vector;
CREATE TABLE memory_embeddings (
    memory_id UUID PRIMARY KEY REFERENCES character_memories(id) ON DELETE CASCADE,
    embedding_model VARCHAR(100) NOT NULL,
    embedding_dimension INTEGER NOT NULL CHECK (embedding_dimension BETWEEN 1 AND 3072),
    embedding_vector vector NOT NULL,
    content_hash VARCHAR(64) NOT NULL,
    updated_at TIMESTAMP(6) WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CHECK (vector_dims(embedding_vector)=embedding_dimension),
    CHECK (vector_norm(embedding_vector)>0)
);
CREATE FUNCTION invalidate_memory_embedding() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.content IS DISTINCT FROM OLD.content OR NEW.category IS DISTINCT FROM OLD.category THEN
        DELETE FROM memory_embeddings WHERE memory_id=OLD.id;
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER memory_embedding_invalidation BEFORE UPDATE OF content,category ON character_memories
    FOR EACH ROW EXECUTE FUNCTION invalidate_memory_embedding();
ALTER TABLE character_memory_settings ADD COLUMN extraction_mode VARCHAR(16) NOT NULL DEFAULT 'OFF'
    CHECK (extraction_mode IN ('OFF','RULE_BASED','LLM_ASSISTED'));
UPDATE character_memory_settings SET extraction_mode=CASE WHEN auto_extraction THEN 'RULE_BASED' ELSE 'OFF' END;
CREATE TABLE memory_llm_jobs (
    id UUID PRIMARY KEY,
    character_id UUID NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
    status VARCHAR(16) NOT NULL CHECK (status IN ('queued','running','completed','failed')),
    created_at TIMESTAMP(6) WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    saved_count INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX memory_llm_active_idx ON memory_llm_jobs(character_id) WHERE status IN ('queued','running');
-- Reserved turns never cause an automatic second paid call after failure/restart.
CREATE TABLE memory_llm_turns (
    request_id UUID PRIMARY KEY REFERENCES chat_generations(request_id) ON DELETE CASCADE,
    job_id UUID NOT NULL REFERENCES memory_llm_jobs(id) ON DELETE CASCADE
);
