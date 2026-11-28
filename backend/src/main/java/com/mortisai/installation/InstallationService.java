package com.mortisai.installation;

import com.mortisai.user.UserIdentity;
import java.util.Map;
import java.util.UUID;
import javax.sql.DataSource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/** Local maintenance operations only; intentionally not a scanned service or HTTP API. */
public final class InstallationService {
    private final JdbcTemplate jdbc;
    private final TransactionTemplate transaction;
    private static final String[] ROOTS = {
        "characters", "conversations", "legacy_import_receipts", "legacy_import_items"
    };

    public InstallationService(DataSource dataSource) {
        jdbc = new JdbcTemplate(dataSource);
        transaction = new TransactionTemplate(new DataSourceTransactionManager(dataSource));
        transaction.setTimeout(120);
    }

    private Map<String, Object> lockedState() {
        jdbc.execute("SET LOCAL lock_timeout='10s'");
        jdbc.queryForList("SELECT pg_advisory_xact_lock(1297044052,2)");
        return jdbc.queryForMap("SELECT * FROM installation_state WHERE singleton FOR UPDATE");
    }

    public String state() {
        return jdbc.queryForObject("SELECT state FROM installation_state WHERE singleton", String.class);
    }

    public UUID bootstrap(String email, String displayName, char[] password) {
        String original = UserIdentity.email(email),
                normalized = UserIdentity.normalizeEmail(email),
                name = UserIdentity.displayName(displayName);
        var secret = InstallationPasswords.validated(password);
        var encoder = InstallationPasswords.encoder();
        return transaction.execute(status -> {
            var state = lockedState();
            UUID existing = (UUID) state.get("initial_admin_id");
            if (existing != null) {
                var user = jdbc.queryForMap(
                        "SELECT normalized_email,display_name,password_hash,role,status FROM app_users WHERE id=?",
                        existing);
                if (!normalized.equals(user.get("normalized_email"))
                        || !name.equals(user.get("display_name"))
                        || !"ADMIN".equals(user.get("role"))
                        || !"ACTIVE".equals(user.get("status"))
                        || !encoder.matches(secret, (String) user.get("password_hash")))
                    throw new IllegalStateException("Bootstrap conflicts with the recorded administrator.");
                return existing; // Identical retry; never overwrite credentials or create another account.
            }
            if (!"UNINITIALIZED".equals(state.get("state"))
                    || jdbc.queryForObject("SELECT count(*) FROM app_users", Long.class) != 0)
                throw new IllegalStateException("Bootstrap requires an uninitialized installation without accounts.");
            UUID id = UUID.randomUUID();
            jdbc.update(
                    "INSERT INTO app_users(id,email,normalized_email,password_hash,display_name,role,status) VALUES (?,?,?,?,?,'ADMIN','ACTIVE')",
                    id,
                    original,
                    normalized,
                    encoder.encode(secret),
                    name);
            jdbc.update(
                    "UPDATE installation_state SET initial_admin_id=?,state='BOOTSTRAPPED',bootstrapped_at=CURRENT_TIMESTAMP WHERE singleton",
                    id);
            return id;
        });
    }

    public void backfill() {
        transaction.executeWithoutResult(status -> {
            var state = lockedState();
            if ("COMPLETE".equals(state.get("state"))) {
                validate(true);
                return;
            }
            if (!"BOOTSTRAPPED".equals(state.get("state")) && !"BACKFILLED".equals(state.get("state")))
                throw new IllegalStateException("Explicit administrator bootstrap is required.");
            UUID admin = (UUID) state.get("initial_admin_id");
            jdbc.execute(
                    "LOCK TABLE app_users,characters,conversations,legacy_import_receipts,legacy_import_items IN SHARE ROW EXCLUSIVE MODE");
            for (String table : ROOTS) {
                if (jdbc.queryForObject(
                                "SELECT count(*) FROM " + table + " WHERE owner_id IS NOT NULL AND owner_id<>?",
                                Long.class,
                                admin)
                        != 0)
                    throw new IllegalStateException("Existing ownership conflicts with the bootstrap administrator.");
            }
            for (String table : ROOTS) jdbc.update("UPDATE " + table + " SET owner_id=? WHERE owner_id IS NULL", admin);
            validate(false);
            jdbc.update(
                    "UPDATE installation_state SET state='BACKFILLED',backfilled_at=COALESCE(backfilled_at,CURRENT_TIMESTAMP) WHERE singleton");
        });
    }

    public void validate(boolean completeRequired) {
        var admin = jdbc.queryForList(
                "SELECT u.id FROM installation_state s JOIN app_users u ON u.id=s.initial_admin_id WHERE s.singleton AND u.role='ADMIN'");
        if (admin.size() != 1) throw new IllegalStateException("Recorded initial administrator is missing or invalid.");
        jdbc.execute("SELECT validate_workspace_ownership()");
        if (completeRequired) {
            if (!"COMPLETE".equals(state())
                    || jdbc.queryForObject(
                                    "SELECT count(*) FROM flyway_schema_history WHERE version='13' AND success",
                                    Long.class)
                            != 1) throw new IllegalStateException("Ownership finalization is incomplete.");
            for (String table : ROOTS) {
                if (!"NO"
                        .equals(jdbc.queryForObject(
                                "SELECT is_nullable FROM information_schema.columns WHERE table_schema=current_schema() AND table_name=? AND column_name='owner_id'",
                                String.class,
                                table))) throw new IllegalStateException("Ownership constraints are incomplete.");
            }
            if (jdbc.queryForObject(
                            "SELECT count(*) FROM pg_constraint WHERE connamespace=current_schema()::regnamespace AND conname IN ('characters_owner_id_fkey','conversations_owner_id_fkey','legacy_import_receipts_owner_id_fkey','legacy_import_items_owner_id_fkey','conversations_owner_character_fkey','legacy_import_items_owner_receipt_fkey','characters_owner_id_id_key','legacy_import_receipts_pkey','legacy_import_items_pkey') AND convalidated",
                            Long.class)
                    != 9)
                throw new IllegalStateException("Owner-aware foreign keys or unique constraints are incomplete.");
        }
    }
}
