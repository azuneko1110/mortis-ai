-- Private images an account uploads to its gallery. Applied by explicit upgrade-schema while writers are stopped.
CREATE TABLE gallery_images (
    id UUID PRIMARY KEY,
    owner_id UUID NOT NULL REFERENCES app_users(id) ON DELETE RESTRICT,
    storage_key VARCHAR(36) NOT NULL UNIQUE,
    content_type VARCHAR(16) NOT NULL CHECK (content_type IN ('image/jpeg', 'image/png', 'image/webp')),
    thumbnail_type VARCHAR(16) NOT NULL CHECK (thumbnail_type IN ('image/jpeg', 'image/png')),
    file_size INTEGER NOT NULL CHECK (file_size BETWEEN 1 AND 10485760),
    thumbnail_size INTEGER NOT NULL CHECK (thumbnail_size BETWEEN 1 AND 1048576),
    width INTEGER NOT NULL CHECK (width BETWEEN 1 AND 4096),
    height INTEGER NOT NULL CHECK (height BETWEEN 1 AND 4096),
    created_at TIMESTAMP(6) WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX gallery_images_owner_created_idx ON gallery_images (owner_id, created_at DESC, id DESC);

-- Reservations cover files before their row exists; retired objects stay recoverable after a crash.
CREATE TABLE gallery_image_cleanup (
    storage_key VARCHAR(36) PRIMARY KEY,
    eligible_after TIMESTAMP(6) WITH TIME ZONE NOT NULL
);
CREATE INDEX gallery_image_cleanup_due_idx ON gallery_image_cleanup (eligible_after, storage_key);
