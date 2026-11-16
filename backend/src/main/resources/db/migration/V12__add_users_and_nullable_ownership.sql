-- Additive stage only. No account is created and no existing content is rewritten.
CREATE TABLE app_users (
    id UUID PRIMARY KEY,
    email VARCHAR(254) NOT NULL CHECK (length(btrim(email)) > 0 AND email=btrim(email)),
    normalized_email VARCHAR(254) NOT NULL UNIQUE CHECK (length(normalized_email)>0 AND normalized_email=lower(btrim(email))),
    password_hash VARCHAR(255) NOT NULL CHECK (password_hash LIKE '{argon2}$argon2id$v=19$%'),
    display_name VARCHAR(80) NOT NULL CHECK (length(btrim(display_name))>0),
    role VARCHAR(8) NOT NULL CHECK (role IN ('ADMIN','MEMBER')),
    status VARCHAR(8) NOT NULL CHECK (status IN ('ACTIVE','DISABLED')),
    security_version BIGINT NOT NULL DEFAULT 0 CHECK (security_version>=0),
    created_at TIMESTAMP(6) WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP(6) WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP CHECK (updated_at>=created_at)
);

CREATE TABLE installation_state (
    singleton BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton),
    initial_admin_id UUID UNIQUE REFERENCES app_users(id) ON DELETE RESTRICT,
    state VARCHAR(16) NOT NULL DEFAULT 'UNINITIALIZED' CHECK (state IN ('UNINITIALIZED','BOOTSTRAPPED','BACKFILLED','COMPLETE')),
    bootstrapped_at TIMESTAMP(6) WITH TIME ZONE,
    backfilled_at TIMESTAMP(6) WITH TIME ZONE,
    completed_at TIMESTAMP(6) WITH TIME ZONE,
    CHECK ((state='UNINITIALIZED')=(initial_admin_id IS NULL)),
    CHECK ((state='UNINITIALIZED')=(bootstrapped_at IS NULL)),
    CHECK ((state IN ('UNINITIALIZED','BOOTSTRAPPED'))=(backfilled_at IS NULL)),
    CHECK ((state='COMPLETE')=(completed_at IS NOT NULL))
);
INSERT INTO installation_state(singleton) VALUES (TRUE);

ALTER TABLE characters ADD COLUMN owner_id UUID REFERENCES app_users(id) ON DELETE RESTRICT;
ALTER TABLE conversations ADD COLUMN owner_id UUID REFERENCES app_users(id) ON DELETE RESTRICT;
ALTER TABLE legacy_import_receipts ADD COLUMN owner_id UUID REFERENCES app_users(id) ON DELETE RESTRICT;
ALTER TABLE legacy_import_items ADD COLUMN owner_id UUID REFERENCES app_users(id) ON DELETE RESTRICT;
ALTER TABLE characters ADD CONSTRAINT characters_owner_id_id_key UNIQUE(owner_id,id);
CREATE INDEX characters_owner_created_idx ON characters(owner_id,created_at DESC,id DESC);
CREATE INDEX conversations_owner_updated_idx ON conversations(owner_id,updated_at DESC,id DESC);

-- Shared by backfill validation and V13 inside its table locks. No private data
-- appears in failure messages. Deleted import targets are intentional tombstones.
CREATE FUNCTION validate_workspace_ownership() RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    IF EXISTS (SELECT 1 FROM characters c LEFT JOIN app_users u ON u.id=c.owner_id WHERE u.id IS NULL)
       OR EXISTS (SELECT 1 FROM conversations c LEFT JOIN app_users u ON u.id=c.owner_id WHERE u.id IS NULL)
       OR EXISTS (SELECT 1 FROM legacy_import_receipts r LEFT JOIN app_users u ON u.id=r.owner_id WHERE u.id IS NULL)
       OR EXISTS (SELECT 1 FROM legacy_import_items i LEFT JOIN app_users u ON u.id=i.owner_id WHERE u.id IS NULL) THEN
        RAISE EXCEPTION 'Missing workspace owner';
    END IF;
    IF EXISTS (SELECT 1 FROM conversations c JOIN characters ch ON ch.id=c.character_id WHERE c.owner_id<>ch.owner_id)
       OR EXISTS (SELECT 1 FROM character_memories m JOIN characters ch ON ch.id=m.character_id JOIN conversations c ON c.id=m.conversation_id
                  WHERE c.owner_id<>ch.owner_id OR (c.character_id IS NOT NULL AND c.character_id<>m.character_id))
       OR EXISTS (SELECT 1 FROM chat_generations g JOIN messages m ON m.id=g.user_message_id WHERE m.conversation_id<>g.conversation_id)
       OR EXISTS (SELECT 1 FROM chat_generations g JOIN messages m ON m.id=g.assistant_message_id WHERE m.conversation_id<>g.conversation_id)
       OR EXISTS (SELECT 1 FROM memory_llm_turns t JOIN memory_llm_jobs j ON j.id=t.job_id JOIN chat_generations g ON g.request_id=t.request_id JOIN conversations c ON c.id=g.conversation_id WHERE c.character_id IS DISTINCT FROM j.character_id)
       OR EXISTS (SELECT 1 FROM character_state_evaluation_turns t JOIN character_state_evaluations e ON e.id=t.evaluation_id JOIN chat_generations g ON g.request_id=t.request_id JOIN conversations c ON c.id=g.conversation_id WHERE c.character_id IS DISTINCT FROM e.character_id)
       OR EXISTS (SELECT 1 FROM legacy_import_items i LEFT JOIN legacy_import_receipts r ON r.fingerprint=i.import_fingerprint AND r.owner_id=i.owner_id WHERE r.fingerprint IS NULL)
       OR EXISTS (SELECT 1 FROM legacy_import_items i JOIN characters c ON i.entity_type='character' AND c.id=i.entity_id WHERE c.owner_id<>i.owner_id)
       OR EXISTS (SELECT 1 FROM legacy_import_items i JOIN conversations c ON i.entity_type='conversation' AND c.id=i.entity_id WHERE c.owner_id<>i.owner_id)
       OR EXISTS (SELECT 1 FROM legacy_import_items i JOIN messages m ON i.entity_type='message' AND m.id=i.entity_id JOIN conversations c ON c.id=m.conversation_id WHERE c.owner_id<>i.owner_id) THEN
        RAISE EXCEPTION 'Conflicting workspace references';
    END IF;
END $$;
