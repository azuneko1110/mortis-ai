package com.mortisai.progression;

import java.security.SecureRandom;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

/** Internal metadata only. Call while holding the owned character lock. Public state settings use the same locked revision boundary. */
@Component
public class ProgressionScope {
    public record Capture(
            UUID character, UUID owner, long epoch, long revision, boolean enabled, int policy, byte[] key) {}

    private final JdbcTemplate jdbc;
    private final java.time.Clock clock;
    private final SecureRandom random = new SecureRandom();

    public ProgressionScope(JdbcTemplate jdbc, java.time.Clock clock) {
        this.jdbc = jdbc;
        this.clock = clock;
    }

    private Capture read(UUID character, UUID owner) {
        if (character == null) return null;
        var rows = jdbc.query(
                "SELECT c.id,COALESCE(e.revision,0),COALESCE(p.revision,0),COALESCE(p.basic_enabled,FALSE) AND COALESCE(s.mode,'MANUAL')<>'OFF',p.fingerprint_key FROM characters c LEFT JOIN character_event_epochs e ON e.character_id=c.id LEFT JOIN character_progression_controls p ON p.character_id=c.id LEFT JOIN character_state_settings s ON s.character_id=c.id WHERE c.id=? AND c.owner_id=?",
                (rs, n) -> new Capture(
                        character,
                        owner,
                        rs.getLong(2),
                        rs.getLong(3),
                        rs.getBoolean(4),
                        ConversationProgressionPolicy.VERSION,
                        rs.getBytes(5)),
                character,
                owner);
        return rows.isEmpty() ? null : rows.getFirst();
    }
    /** A pre-V18 receipt had no consent. Its retry can record the observed attachment
     * in a disabled tuple without initializing a key or granting progression work. */
    public void recordDisabledRetryScope(UUID generation, UUID character, UUID owner) {
        var scope = read(character, owner);
        if (scope != null)
            jdbc.update(
                    "UPDATE chat_generations SET progression_character_id=?,progression_owner_id=?,"
                            + "progression_epoch=?,progression_revision=?,progression_policy=? "
                            + "WHERE request_id=? AND progression_character_id IS NULL AND NOT progression_enabled",
                    character,
                    owner,
                    scope.epoch(),
                    scope.revision(),
                    scope.policy(),
                    generation);
    }

    public Capture capture(UUID character, UUID owner) {
        var scope = read(character, owner);
        if (scope == null) return null;
        if (scope.enabled() && scope.key() == null) {
            byte[] key = new byte[32];
            random.nextBytes(key);
            jdbc.update(
                    "UPDATE character_progression_controls SET fingerprint_key=? WHERE character_id=? AND fingerprint_key IS NULL",
                    key,
                    character);
            return new Capture(character, owner, scope.epoch(), scope.revision(), true, scope.policy(), key);
        }
        return scope;
    }
    /** Only after the owner-locked state save has advanced the control revision. */
    public void preference(UUID character, boolean enabled) {
        if (jdbc.update(
                        "UPDATE character_progression_controls SET basic_enabled=? WHERE character_id=?",
                        enabled,
                        character)
                != 1) throw new IllegalStateException("Progression control boundary is missing.");
    }

    public void invalidate(UUID character, boolean reset) {
        jdbc.update(
                "INSERT INTO character_progression_controls(character_id,revision) VALUES (?,1) ON CONFLICT(character_id) DO UPDATE SET revision=character_progression_controls.revision+1,basic_enabled=CASE WHEN ? THEN FALSE ELSE character_progression_controls.basic_enabled END",
                character,
                reset);
        jdbc.update(
                "UPDATE character_turn_progression SET status='STALE',reason='CONTROL_CHANGED',claim_id=NULL,lease_until=NULL,processed_at=? WHERE character_id=? AND status IN ('PENDING','RUNNING')",
                java.sql.Timestamp.from(clock.instant()),
                character);
    }
}
