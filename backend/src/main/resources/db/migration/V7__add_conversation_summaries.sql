-- Original messages are unchanged. Assign existing successful turns by their
-- persisted assistant timestamp; UUID breaks exact timestamp ties only.
CREATE SEQUENCE completed_turn_sequence;
ALTER TABLE chat_generations ADD COLUMN completed_sequence BIGINT;
WITH ordered AS (
    SELECT g.request_id,row_number() OVER (ORDER BY a.created_at,g.created_at,u.created_at,g.request_id) AS position
    FROM chat_generations g JOIN messages a ON a.id=g.assistant_message_id JOIN messages u ON u.id=g.user_message_id
    WHERE g.status='completed'
)
UPDATE chat_generations g SET completed_sequence=o.position FROM ordered o WHERE o.request_id=g.request_id;
SELECT setval('completed_turn_sequence',COALESCE((SELECT max(completed_sequence) FROM chat_generations),0)+1,false);
CREATE UNIQUE INDEX completed_turn_sequence_idx ON chat_generations(completed_sequence) WHERE completed_sequence IS NOT NULL;
CREATE INDEX completed_turn_conversation_idx ON chat_generations(conversation_id,completed_sequence) WHERE status='completed';
CREATE TABLE conversation_summaries (
    conversation_id UUID PRIMARY KEY REFERENCES conversations(id) ON DELETE CASCADE,
    summary_text VARCHAR(3000) NOT NULL DEFAULT '',
    covered_through BIGINT NOT NULL DEFAULT 0 CHECK (covered_through>=0),
    covered_message_count INTEGER NOT NULL DEFAULT 0 CHECK (covered_message_count>=0 AND covered_message_count%2=0),
    summary_version BIGINT NOT NULL DEFAULT 0 CHECK (summary_version>=0),
    mode VARCHAR(8) NOT NULL DEFAULT 'MANUAL' CHECK (mode IN ('OFF','MANUAL')),
    source VARCHAR(8) NOT NULL DEFAULT 'NONE' CHECK (source IN ('NONE','MANUAL','AI')),
    updated_at TIMESTAMP(6) WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE conversation_summary_jobs (
    id UUID PRIMARY KEY,
    conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    status VARCHAR(16) NOT NULL CHECK (status IN ('queued','running','completed','stale','failed')),
    base_version BIGINT NOT NULL,
    base_cursor BIGINT NOT NULL,
    end_cursor BIGINT NOT NULL,
    turn_count INTEGER NOT NULL CHECK (turn_count BETWEEN 1 AND 8),
    source_hash VARCHAR(64) NOT NULL,
    created_at TIMESTAMP(6) WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX conversation_summary_active_idx ON conversation_summary_jobs(conversation_id) WHERE status IN ('queued','running');
CREATE INDEX conversation_summary_jobs_order_idx ON conversation_summary_jobs(conversation_id,created_at DESC,id DESC);
