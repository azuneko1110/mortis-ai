-- Receipts are independent of imported records: deletion must never enable reimport.
CREATE TABLE legacy_import_receipts (
    fingerprint VARCHAR(64) PRIMARY KEY,
    response TEXT NOT NULL,
    created_at TIMESTAMP(6) WITH TIME ZONE NOT NULL
);

-- Prevent overlapping or edited snapshots from duplicating previously imported IDs.
CREATE TABLE legacy_import_items (
    entity_type VARCHAR(16) NOT NULL CHECK (entity_type IN ('character', 'conversation', 'message')),
    source_id VARCHAR(128) NOT NULL,
    import_fingerprint VARCHAR(64) NOT NULL REFERENCES legacy_import_receipts(fingerprint),
    entity_id UUID NOT NULL,
    PRIMARY KEY (entity_type, source_id)
);
