package com.mortisai.characterstate;

import static com.mortisai.characterstate.CharacterState.*;

import com.mortisai.common.exception.*;
import java.sql.Timestamp;
import java.time.*;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@Transactional(readOnly = true)
public class CharacterStateService {
    private final JdbcTemplate jdbc;
    private final Clock clock;
    private final com.mortisai.progression.ProgressionScope progression;

    public CharacterStateService(
            JdbcTemplate jdbc, Clock clock, com.mortisai.progression.ProgressionScope progression) {
        this.jdbc = jdbc;
        this.clock = clock;
        this.progression = progression;
    }

    public void require(UUID character, boolean lock) {
        com.mortisai.security.OwnerAccess.character(jdbc, character, lock);
    }

    public void ensure(UUID character) {
        require(character, false);
        jdbc.update("INSERT INTO character_relationships(character_id) VALUES (?) ON CONFLICT DO NOTHING", character);
        jdbc.update("INSERT INTO character_emotions(character_id) VALUES (?) ON CONFLICT DO NOTHING", character);
        jdbc.update("INSERT INTO character_state_settings(character_id) VALUES (?) ON CONFLICT DO NOTHING", character);
    }

    public View get(UUID character) {
        require(character, false);
        return read(character);
    }
    /** Internal background boundary, authorized from durable owned work, never a saved session. */
    public View getOwned(UUID character, UUID owner) {
        if (jdbc.queryForList(
                        "SELECT c.id FROM characters c JOIN app_users u ON u.id=c.owner_id WHERE c.id=? AND c.owner_id=? AND u.status='ACTIVE'",
                        character,
                        owner)
                .isEmpty()) throw new ResourceNotFoundException("Character");
        return read(character);
    }

    private View read(UUID character) {
        var rows = jdbc.query(
                "SELECT COALESCE(r.familiarity,0) AS familiarity,COALESCE(r.trust,0) AS trust,COALESCE(r.stage,'STRANGER') AS stage,r.updated_at AS relationship_at,COALESCE(r.version,0) AS relationship_version,COALESCE(e.mood,'NEUTRAL') AS mood,COALESCE(e.intensity,0) AS intensity,e.updated_at AS emotion_at,COALESCE(e.version,0) AS emotion_version,COALESCE(s.mode,'MANUAL') AS mode,COALESCE(s.version,0) AS settings_version,COALESCE(p.basic_enabled,FALSE) AS basic_enabled,COALESCE(s.natural_event_invitations_enabled,FALSE) AS natural_invitations FROM characters c LEFT JOIN character_relationships r ON r.character_id=c.id LEFT JOIN character_emotions e ON e.character_id=c.id LEFT JOIN character_state_settings s ON s.character_id=c.id LEFT JOIN character_progression_controls p ON p.character_id=c.id WHERE c.id=?",
                (rs, n) -> {
                    var relationshipAt = rs.getTimestamp("relationship_at");
                    var emotionAt = rs.getTimestamp("emotion_at");
                    return new View(
                            character,
                            new Relationship(
                                    rs.getInt("familiarity"),
                                    rs.getInt("trust"),
                                    Stage.valueOf(rs.getString("stage")),
                                    relationshipAt == null ? Instant.EPOCH : relationshipAt.toInstant(),
                                    rs.getLong("relationship_version")),
                            decay(
                                    new Emotion(
                                            Mood.valueOf(rs.getString("mood")),
                                            rs.getInt("intensity"),
                                            emotionAt == null ? Instant.EPOCH : emotionAt.toInstant(),
                                            rs.getLong("emotion_version")),
                                    clock.instant()),
                            new Settings(
                                    Mode.valueOf(rs.getString("mode")),
                                    rs.getLong("settings_version"),
                                    rs.getBoolean("basic_enabled"),
                                    rs.getBoolean("basic_enabled") && !"OFF".equals(rs.getString("mode")),
                                    rs.getBoolean("natural_invitations")));
                },
                character);
        if (rows.isEmpty()) throw new ResourceNotFoundException("Character");
        return rows.getFirst();
    }

    public void check(View current, long relationshipVersion, long emotionVersion, long settingsVersion) {
        if (current.relationship().version() != relationshipVersion
                || current.emotion().version() != emotionVersion
                || current.settings().version() != settingsVersion) throw new StateConflict();
    }

    @Transactional
    public View update(UUID character, Input input) {
        require(character, true);
        ensure(character);
        var before = get(character);
        if (input.familiarity() == null
                || input.trust() == null
                || input.intensity() == null
                || input.mode() == null
                || input.relationshipVersion() == null
                || input.emotionVersion() == null
                || input.settingsVersion() == null)
            throw new InvalidReferenceException("Character state fields are required.");
        check(before, input.relationshipVersion(), input.emotionVersion(), input.settingsVersion());
        try {
            validate(input.familiarity(), input.trust(), input.stage(), input.mood(), input.intensity());
            transition(before.relationship().stage(), input.stage(), input.familiarity(), input.trust());
        } catch (IllegalArgumentException e) {
            throw new InvalidReferenceException(e.getMessage());
        }
        write(
                character,
                before,
                input.familiarity(),
                input.trust(),
                input.stage(),
                input.mood(),
                input.intensity(),
                input.mode());
        // write() already advanced the control boundary and invalidated pending work.
        // An absent optional field preserves the saved preference for older clients.
        if (input.basicProgressionEnabled() != null) progression.preference(character, input.basicProgressionEnabled());
        if (input.naturalEventInvitationsEnabled() != null)
            jdbc.update(
                    "UPDATE character_state_settings SET natural_event_invitations_enabled=? WHERE character_id=?",
                    input.naturalEventInvitationsEnabled(),
                    character);
        return get(character);
    }

    @Transactional
    public View reset(UUID character, Versions versions) {
        require(character, true);
        ensure(character);
        var before = get(character);
        check(before, versions.relationshipVersion(), versions.emotionVersion(), versions.settingsVersion());
        write(character, before, 0, 0, Stage.STRANGER, Mood.NEUTRAL, 0, Mode.MANUAL, false, true);
        jdbc.update(
                "INSERT INTO character_event_epochs(character_id,revision) VALUES (?,1) ON CONFLICT(character_id) DO UPDATE SET revision=character_event_epochs.revision+1",
                character);
        jdbc.update("DELETE FROM character_event_progress WHERE character_id=?", character);
        jdbc.update("DELETE FROM character_event_scenes WHERE character_id=?", character);
        return get(character);
    }
    /** Validated relationship-only outcome; caller and receipt participate in the same transaction. */
    @Transactional
    public View applyEventProgression(
            UUID character,
            Versions versions,
            Stage requiredStage,
            int familiarityDelta,
            int trustDelta,
            Stage promotion) {
        require(character, true);
        ensure(character);
        var before = get(character);
        check(before, versions.relationshipVersion(), versions.emotionVersion(), versions.settingsVersion());
        if (before.relationship().stage() != requiredStage
                || familiarityDelta < -100
                || familiarityDelta > 100
                || trustDelta < -100
                || trustDelta > 100) throw new InvalidReferenceException("Invalid event relationship outcome.");
        Stage stage = promotion == null ? before.relationship().stage() : promotion;
        if (promotion != null
                && promotion.ordinal() != before.relationship().stage().ordinal() + 1)
            throw new InvalidReferenceException("Event promotion must advance exactly one stage.");
        writeRelationship(character, before.relationship(), familiarityDelta, trustDelta, stage, true);
        progression.invalidate(character, false);
        return get(character);
    }

    public record BasicResult(int familiarityChange, int trustChange, long version) {}
    /** Internal durable-worker boundary. The owner comes from the ledger, never an HTTP payload. */
    @Transactional
    public BasicResult applyBasicProgression(
            UUID character, UUID owner, long version, int familiarityDelta, int trustDelta) {
        if (familiarityDelta < 0 || familiarityDelta > 1 || trustDelta < 0 || trustDelta > 1)
            throw new InvalidReferenceException("Invalid basic progression delta.");
        if (jdbc.queryForList(
                        "SELECT c.id FROM characters c JOIN app_users u ON u.id=c.owner_id WHERE c.id=? AND c.owner_id=? AND u.status='ACTIVE' FOR UPDATE OF c",
                        character,
                        owner)
                .isEmpty()) throw new ResourceNotFoundException("Character");
        jdbc.update("INSERT INTO character_relationships(character_id) VALUES (?) ON CONFLICT DO NOTHING", character);
        var before = jdbc.queryForObject(
                "SELECT familiarity,trust,stage,updated_at,version FROM character_relationships WHERE character_id=?",
                (rs, n) -> new Relationship(
                        rs.getInt(1),
                        rs.getInt(2),
                        Stage.valueOf(rs.getString(3)),
                        rs.getTimestamp(4).toInstant(),
                        rs.getLong(5)),
                character);
        if (before.version() != version) throw new StateConflict();
        return writeRelationship(character, before, familiarityDelta, trustDelta, before.stage(), false);
    }

    private BasicResult writeRelationship(
            UUID character,
            Relationship before,
            int familiarityDelta,
            int trustDelta,
            Stage stage,
            boolean forceVersion) {
        int familiarity = (int) Math.clamp((long) before.familiarity() + familiarityDelta, 0L, 100L);
        int trust = (int) Math.clamp((long) before.trust() + trustDelta, 0L, 100L);
        try {
            validate(familiarity, trust, stage, Mood.NEUTRAL, 0);
            transition(before.stage(), stage, familiarity, trust);
        } catch (IllegalArgumentException error) {
            throw new InvalidReferenceException(error.getMessage());
        }
        if (!forceVersion && familiarity == before.familiarity() && trust == before.trust())
            return new BasicResult(0, 0, before.version());
        if (jdbc.update(
                        "UPDATE character_relationships SET familiarity=?,trust=?,stage=?,updated_at=?,version=version+1 WHERE character_id=? AND version=?",
                        familiarity,
                        trust,
                        stage.name(),
                        Timestamp.from(clock.instant()),
                        character,
                        before.version())
                != 1) throw new StateConflict();
        return new BasicResult(familiarity - before.familiarity(), trust - before.trust(), before.version() + 1);
    }
    // Only called by a transaction holding the character row lock.
    public void write(
            UUID character, View before, int familiarity, int trust, Stage stage, Mood mood, int intensity, Mode mode) {
        write(character, before, familiarity, trust, stage, mood, intensity, mode, false);
    }

    public void write(
            UUID character,
            View before,
            int familiarity,
            int trust,
            Stage stage,
            Mood mood,
            int intensity,
            Mode mode,
            boolean preserveEmotion) {
        write(character, before, familiarity, trust, stage, mood, intensity, mode, preserveEmotion, false);
    }

    private void write(
            UUID character,
            View before,
            int familiarity,
            int trust,
            Stage stage,
            Mood mood,
            int intensity,
            Mode mode,
            boolean preserveEmotion,
            boolean reset) {
        require(character, false);
        var now = Timestamp.from(clock.instant());
        if (jdbc.update(
                        "UPDATE character_relationships SET familiarity=?,trust=?,stage=?,updated_at=?,version=version+1 WHERE character_id=? AND version=?",
                        familiarity,
                        trust,
                        stage.name(),
                        now,
                        character,
                        before.relationship().version())
                != 1) throw new StateConflict();
        int emotionRows = preserveEmotion
                ? jdbc.update(
                        "UPDATE character_emotions SET version=version+1 WHERE character_id=? AND version=?",
                        character,
                        before.emotion().version())
                : jdbc.update(
                        "UPDATE character_emotions SET mood=?,intensity=?,updated_at=?,version=version+1 WHERE character_id=? AND version=?",
                        mood.name(),
                        intensity,
                        now,
                        character,
                        before.emotion().version());
        if (emotionRows != 1) throw new StateConflict();
        if (jdbc.update(
                        "UPDATE character_state_settings SET mode=?,enabled_at=CASE WHEN mode<>? THEN ? ELSE enabled_at END,version=version+1 WHERE character_id=? AND version=?",
                        mode.name(),
                        mode.name(),
                        mode == Mode.LLM_ASSISTED ? now : null,
                        character,
                        before.settings().version())
                != 1) throw new StateConflict();
        if (reset)
            jdbc.update(
                    "UPDATE character_state_settings SET natural_event_invitations_enabled=FALSE WHERE character_id=?",
                    character);
        jdbc.update(
                "UPDATE character_event_invitations SET status='EXPIRED',updated_at=? WHERE character_id=? AND status='OFFERED'",
                now,
                character);
        progression.invalidate(character, reset);
    }
}
