-- Visitors chat through accounts without credentials; everything they own still hangs off owner_id.
ALTER TABLE app_users
    DROP CONSTRAINT app_users_role_check,
    ADD CONSTRAINT app_users_role_check CHECK (role IN ('ADMIN','MEMBER','GUEST')),
    ALTER COLUMN email DROP NOT NULL,
    ALTER COLUMN normalized_email DROP NOT NULL,
    ALTER COLUMN password_hash DROP NOT NULL,
    ADD CONSTRAINT app_users_guests_have_no_credentials CHECK (
        (role='GUEST')=(email IS NULL) AND (role='GUEST')=(normalized_email IS NULL) AND (role='GUEST')=(password_hash IS NULL));
CREATE INDEX app_users_guests_idx ON app_users (created_at, id) WHERE role='GUEST';

-- Lets a guest who opens a public character again continue with the copy they already have.
ALTER TABLE characters ADD COLUMN copied_from_id UUID REFERENCES characters(id) ON DELETE SET NULL;
CREATE INDEX characters_copied_from_idx ON characters (copied_from_id, owner_id) WHERE copied_from_id IS NOT NULL;

-- Daily guest quotas. Networks appear only as keyed hashes; the random key is deleted with its day.
CREATE TABLE guest_daily_usage (
    usage_date DATE NOT NULL,
    kind VARCHAR(8) NOT NULL CHECK (kind IN ('REPLY','GUEST')),
    bucket VARCHAR(64) NOT NULL,
    used_count INTEGER NOT NULL CHECK (used_count > 0),
    PRIMARY KEY (usage_date, kind, bucket)
);
CREATE TABLE guest_network_keys (
    usage_date DATE PRIMARY KEY,
    hash_key BYTEA NOT NULL CHECK (octet_length(hash_key)=32)
);
