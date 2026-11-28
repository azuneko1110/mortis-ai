package com.mortisai.legacyimport;

import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.List;
import java.util.UUID;
import javax.sql.DataSource;
import org.springframework.jdbc.core.JdbcTemplate;

/** Persistence foundation for Phase 2B. Callers must obtain owner from an authenticated principal. */
public final class OwnedImportRepository {
    private final JdbcTemplate jdbc;

    public OwnedImportRepository(DataSource dataSource) {
        jdbc = new JdbcTemplate(dataSource);
    }

    public String receipt(UUID owner, String fingerprint) {
        java.util.Objects.requireNonNull(owner);
        return jdbc
                .queryForList(
                        "SELECT response FROM legacy_import_receipts WHERE owner_id=? AND fingerprint=?",
                        String.class,
                        owner,
                        fingerprint)
                .stream()
                .findFirst()
                .orElse(null);
    }

    public List<String> sourceIds(UUID owner, String entityType) {
        java.util.Objects.requireNonNull(owner);
        return jdbc.queryForList(
                "SELECT source_id FROM legacy_import_items WHERE owner_id=? AND entity_type=? ORDER BY source_id",
                String.class,
                owner,
                entityType);
    }
    /** Invoke inside the import transaction, before checking the owned receipt. */
    public void lock(UUID owner, String fingerprint) {
        jdbc.queryForList("SELECT pg_advisory_xact_lock(?)", lockKey(owner, fingerprint));
    }

    public static long lockKey(UUID owner, String fingerprint) {
        java.util.Objects.requireNonNull(owner);
        try {
            byte[] hash = MessageDigest.getInstance("SHA-256")
                    .digest((owner + "\n" + fingerprint).getBytes(StandardCharsets.UTF_8));
            return ByteBuffer.wrap(hash).getLong();
        } catch (java.security.NoSuchAlgorithmException error) {
            throw new IllegalStateException("SHA-256 is required.");
        }
    }
}
