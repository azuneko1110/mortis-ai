-- Deliberately outside the automatic migration location. Invoked explicitly after
-- bootstrap/backfill/validation, with the application stopped. PostgreSQL DDL and
-- the completion marker commit together with Flyway's history entry.
SET LOCAL lock_timeout='10s';
SELECT pg_advisory_xact_lock(1297044052,2);
LOCK TABLE installation_state, app_users, characters, conversations,
    legacy_import_receipts, legacy_import_items IN SHARE ROW EXCLUSIVE MODE;
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM installation_state s JOIN app_users u ON u.id=s.initial_admin_id
                   WHERE s.singleton AND s.state='BACKFILLED' AND u.role='ADMIN') THEN
        RAISE EXCEPTION 'Explicit administrator bootstrap and validated backfill required';
    END IF;
    IF EXISTS (SELECT 1 FROM characters WHERE owner_id IS NULL)
       OR EXISTS (SELECT 1 FROM conversations WHERE owner_id IS NULL)
       OR EXISTS (SELECT 1 FROM legacy_import_receipts WHERE owner_id IS NULL)
       OR EXISTS (SELECT 1 FROM legacy_import_items WHERE owner_id IS NULL) THEN
        RAISE EXCEPTION 'Ownership backfill is incomplete';
    END IF;
END $$;
SELECT validate_workspace_ownership();

ALTER TABLE characters ALTER COLUMN owner_id SET NOT NULL;
ALTER TABLE conversations ALTER COLUMN owner_id SET NOT NULL;
ALTER TABLE legacy_import_receipts ALTER COLUMN owner_id SET NOT NULL;
ALTER TABLE legacy_import_items ALTER COLUMN owner_id SET NOT NULL;

ALTER TABLE conversations DROP CONSTRAINT conversations_character_id_fkey;
ALTER TABLE conversations ADD CONSTRAINT conversations_owner_character_fkey
    FOREIGN KEY(owner_id,character_id) REFERENCES characters(owner_id,id)
    ON DELETE SET NULL (character_id);

ALTER TABLE legacy_import_items DROP CONSTRAINT legacy_import_items_import_fingerprint_fkey;
ALTER TABLE legacy_import_receipts DROP CONSTRAINT legacy_import_receipts_pkey;
ALTER TABLE legacy_import_receipts ADD PRIMARY KEY(owner_id,fingerprint);
ALTER TABLE legacy_import_items DROP CONSTRAINT legacy_import_items_pkey;
ALTER TABLE legacy_import_items ADD PRIMARY KEY(owner_id,entity_type,source_id);
ALTER TABLE legacy_import_items ADD CONSTRAINT legacy_import_items_owner_receipt_fkey
    FOREIGN KEY(owner_id,import_fingerprint) REFERENCES legacy_import_receipts(owner_id,fingerprint);
CREATE INDEX legacy_import_items_owner_receipt_idx ON legacy_import_items(owner_id,import_fingerprint);

UPDATE installation_state SET state='COMPLETE',completed_at=CURRENT_TIMESTAMP WHERE singleton;
