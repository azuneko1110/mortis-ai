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
                "SELECT COALESCE(r.familiarity,0) AS familiarity,COALESCE(r.trust,0) AS trust,COALESCE(r.stage,'STRANGER') AS stage,r.updated_at AS relationship_at,COALESCE(r.version,0) AS relationship_version,COALESCE(e.mood,'NEUTRAL') AS mood,COALESCE(e.intensity,0) AS intensity,e.updated_at AS emotion_at,COALESCE(e.version,0) AS emotion_version,COALESCE(s.mode,'MANUAL') AS mode,COALESCE(s.version,0) AS settings_version,COALESCE(p.basic_enabled,FALSE) AS basic_enabled,COALESCE(r.romance_enabled,FALSE) AS romance_enabled,COALESCE(r.romance_disposition,'SLOW') AS romance_disposition,COALESCE(r.affection,0) AS affection,COALESCE(r.romance_status,'NONE') AS romance_status,(SELECT max(v.created_at) FROM character_romance_events v WHERE v.character_id=c.id AND v.kind='CONFESSION' AND v.outcome<>'ACCEPT') AS last_unaccepted,o.id AS offer_id,o.created_at AS offer_at FROM characters c LEFT JOIN character_romance_offers o ON o.character_id=c.id AND o.status='OPEN' AND EXISTS(SELECT 1 FROM chat_generations g WHERE g.request_id=o.request_id AND g.status='completed') LEFT JOIN character_relationships r ON r.character_id=c.id LEFT JOIN character_emotions e ON e.character_id=c.id LEFT JOIN character_state_settings s ON s.character_id=c.id LEFT JOIN character_progression_controls p ON p.character_id=c.id WHERE c.id=?",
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
                                    rs.getBoolean("basic_enabled") && !"OFF".equals(rs.getString("mode"))),
                            withOffer(
                                    withCooldown(romance(rs), rs.getTimestamp("last_unaccepted")),
                                    (UUID) rs.getObject("offer_id"),
                                    rs.getTimestamp("offer_at")));
                },
                character);
        if (rows.isEmpty()) throw new ResourceNotFoundException("Character");
        return rows.getFirst();
    }

    private static Romance romance(java.sql.ResultSet rs) throws java.sql.SQLException {
        return new Romance(
                rs.getBoolean("romance_enabled"),
                Disposition.valueOf(rs.getString("romance_disposition")),
                rs.getInt("affection"),
                RomanceStatus.valueOf(rs.getString("romance_status")));
    }

    private Romance withCooldown(Romance romance, Timestamp lastUnaccepted) {
        if (lastUnaccepted == null) return romance;
        var available = lastUnaccepted.toInstant().plus(CONFESSION_COOLDOWN);
        return available.isAfter(clock.instant())
                ? new Romance(
                        romance.enabled(), romance.disposition(), romance.affection(), romance.status(), available)
                : romance;
    }

    private static Romance withOffer(Romance romance, UUID id, Timestamp at) {
        if (id == null) return romance;
        return new Romance(
                romance.enabled(),
                romance.disposition(),
                romance.affection(),
                romance.status(),
                romance.confessionAvailableAt(),
                new Offer(id, at.toInstant()));
    }

    // A responded offer's answer is acknowledged once, by the first character reply that follows it.
    private static final String RESPONDED = "status IN ('ACCEPTED','DECLINED','DEFERRED')";

    /**
     * Romance directives for a new, non-confession character reply, inside the generation transaction that holds the
     * character lock. Lapses OPEN offers whose reply failed, assigns a pending answer acknowledgement to this request,
     * or, when the character is eligible and no recent confession limits it, records a confession in this reply.
     */
    @Transactional
    public Turn prepareTurn(UUID character, UUID requestId) {
        require(character, true);
        ensure(character);
        jdbc.update(
                "UPDATE character_romance_offers o SET status='CLOSED' WHERE o.character_id=? AND o.status='OPEN' AND NOT EXISTS(SELECT 1 FROM chat_generations g WHERE g.request_id=o.request_id AND g.status IN ('running','completed'))",
                character);
        var view = read(character);
        var romance = view.romance();
        if (!romance.enabled()) return Turn.NONE;
        var pending = jdbc.queryForList(
                "SELECT id,status FROM character_romance_offers WHERE character_id=? AND " + RESPONDED
                        + " AND acknowledged_request_id IS NULL ORDER BY responded_at DESC LIMIT 1",
                character);
        if (!pending.isEmpty()) {
            jdbc.update(
                    "UPDATE character_romance_offers SET acknowledged_request_id=? WHERE id=?",
                    requestId,
                    pending.getFirst().get("id"));
            return new Turn(
                    null, false, OfferStatus.valueOf((String) pending.getFirst().get("status")));
        }
        if (romance.offer() != null) return new Turn(null, false, OfferStatus.OPEN);
        var now = clock.instant();
        if (!offerEligible(romance, view.relationship().stage())
                || jdbc.queryForObject(
                        "SELECT EXISTS(SELECT 1 FROM character_romance_offers WHERE character_id=? AND (status='OPEN' OR (status<>'CLOSED' AND created_at>?) OR (status='DECLINED' AND responded_at>?)))",
                        Boolean.class,
                        character,
                        Timestamp.from(now.minus(OFFER_GAP)),
                        Timestamp.from(now.minus(DECLINED_OFFER_COOLDOWN)))) return Turn.NONE;
        jdbc.update(
                "INSERT INTO character_romance_offers(id,character_id,request_id,status,created_at) VALUES (?,?,?,'OPEN',?)",
                UUID.randomUUID(),
                character,
                requestId,
                Timestamp.from(now));
        return new Turn(null, true, null);
    }

    /** The directives a retried reply repeats: its own confession, its acknowledgement, or a still-pending offer. */
    public Turn turn(UUID character, UUID requestId) {
        var confession = confession(requestId);
        if (confession != null) return new Turn(confession, false, null);
        var rows = jdbc.queryForList(
                "SELECT request_id,status FROM character_romance_offers WHERE character_id=? AND (request_id=? OR acknowledged_request_id=?)",
                character,
                requestId,
                requestId);
        if (!rows.isEmpty()) {
            var status = OfferStatus.valueOf((String) rows.getFirst().get("status"));
            if (requestId.equals(rows.getFirst().get("request_id")))
                return status == OfferStatus.OPEN ? new Turn(null, true, null) : Turn.NONE;
            return new Turn(null, false, status);
        }
        var view = read(character);
        return view.romance().enabled() && view.romance().offer() != null
                ? new Turn(null, false, OfferStatus.OPEN)
                : Turn.NONE;
    }

    /** The user answers a character confession whose reply has completed. ACCEPT starts DATING. */
    @Transactional
    public View respond(UUID character, OfferAnswer answer) {
        require(character, true);
        ensure(character);
        var before = get(character);
        var offer = before.romance().offer();
        if (answer == null || answer.offerId() == null || answer.response() == null)
            throw new InvalidReferenceException("An offer and a response are required.");
        if (offer == null || !offer.id().equals(answer.offerId())) throw new StateConflict();
        var now = Timestamp.from(clock.instant());
        if (jdbc.update(
                        "UPDATE character_romance_offers SET status=?,responded_at=? WHERE id=? AND status='OPEN'",
                        answer.response().status().name(),
                        now,
                        offer.id())
                != 1) throw new StateConflict();
        if (answer.response() == OfferResponse.ACCEPT
                && jdbc.update(
                                "UPDATE character_relationships SET romance_status='DATING',updated_at=?,version=version+1 WHERE character_id=? AND version=?",
                                now,
                                character,
                                before.relationship().version())
                        != 1) throw new StateConflict();
        return get(character);
    }

    private void closeOffers(UUID character) {
        jdbc.update(
                "UPDATE character_romance_offers SET status='CLOSED' WHERE character_id=? AND status='OPEN'",
                character);
    }

    /**
     * Decides and records a user confession inside the caller's generation transaction, before the user message
     * exists. ACCEPT starts DATING at once; other outcomes change nothing but start the cooldown. Requires the
     * current user to own the character.
     */
    @Transactional
    public ConfessionOutcome confess(UUID character, UUID requestId) {
        require(character, true);
        ensure(character);
        var view = read(character);
        var romance = view.romance();
        if (!romance.enabled() || romance.status() == RomanceStatus.DATING || romance.confessionAvailableAt() != null)
            throw new IllegalStateException("Confession unavailable");
        var outcome = confessionOutcome(romance, view.relationship().stage());
        // The user spoke first: a character confession still awaiting an answer lapses.
        closeOffers(character);
        jdbc.update(
                "INSERT INTO character_romance_events(id,character_id,kind,outcome,request_id,created_at) VALUES (?,?,'CONFESSION',?,?,?)",
                UUID.randomUUID(),
                character,
                outcome.name(),
                requestId,
                Timestamp.from(clock.instant()));
        if (outcome == ConfessionOutcome.ACCEPT
                && jdbc.update(
                                "UPDATE character_relationships SET romance_status='DATING',updated_at=?,version=version+1 WHERE character_id=? AND version=?",
                                Timestamp.from(clock.instant()),
                                character,
                                view.relationship().version())
                        != 1) throw new StateConflict();
        return outcome;
    }

    /** The outcome already decided for a confession request, so a retried reply portrays the same answer. */
    public ConfessionOutcome confession(UUID requestId) {
        var rows = jdbc.queryForList(
                "SELECT outcome FROM character_romance_events WHERE request_id=? AND kind='CONFESSION'",
                String.class,
                requestId);
        return rows.isEmpty() ? null : ConfessionOutcome.valueOf(rows.getFirst());
    }

    /** The user ends a fictional relationship: status NONE, affection drops below the feelings threshold. */
    @Transactional
    public View breakUp(UUID character, Versions versions) {
        require(character, true);
        ensure(character);
        var before = get(character);
        check(before, versions.relationshipVersion(), versions.emotionVersion(), versions.settingsVersion());
        if (before.romance().status() != RomanceStatus.DATING)
            throw new InvalidReferenceException("No relationship to end.");
        if (jdbc.update(
                        "UPDATE character_relationships SET romance_status='NONE',affection=LEAST(affection,?),updated_at=?,version=version+1 WHERE character_id=? AND version=?",
                        BREAKUP_AFFECTION,
                        Timestamp.from(clock.instant()),
                        character,
                        before.relationship().version())
                != 1) throw new StateConflict();
        jdbc.update(
                "INSERT INTO character_romance_events(id,character_id,kind,created_at) VALUES (?,?,'BREAKUP',?)",
                UUID.randomUUID(),
                character,
                Timestamp.from(clock.instant()));
        return get(character);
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
        if (input.affection() != null && (input.affection() < 0 || input.affection() > 100))
            throw new InvalidReferenceException("Invalid fictional state");
        try {
            validate(input.familiarity(), input.trust(), input.stage(), input.mood(), input.intensity());
            transition(before.relationship().stage(), input.stage(), input.familiarity(), input.trust());
        } catch (IllegalArgumentException e) {
            throw new InvalidReferenceException(e.getMessage());
        }
        var saved = before.romance();
        var romance = new Romance(
                input.romanceEnabled() == null ? saved.enabled() : input.romanceEnabled(),
                input.romanceDisposition() == null ? saved.disposition() : input.romanceDisposition(),
                input.affection() == null ? saved.affection() : input.affection(),
                saved.status());
        write(
                character,
                before,
                input.familiarity(),
                input.trust(),
                input.stage(),
                input.mood(),
                input.intensity(),
                input.mode(),
                false,
                false,
                romance);
        // write() already advanced the control boundary and invalidated pending work.
        // An absent optional field preserves the saved preference for older clients.
        if (input.basicProgressionEnabled() != null) progression.preference(character, input.basicProgressionEnabled());
        return get(character);
    }

    @Transactional
    public View reset(UUID character, Versions versions) {
        require(character, true);
        ensure(character);
        var before = get(character);
        check(before, versions.relationshipVersion(), versions.emotionVersion(), versions.settingsVersion());
        // Reset clears earned affection and turns romance off; the authored disposition survives.
        write(
                character,
                before,
                0,
                0,
                Stage.STRANGER,
                Mood.NEUTRAL,
                0,
                Mode.MANUAL,
                false,
                true,
                new Romance(false, before.romance().disposition(), 0, RomanceStatus.NONE));
        // The reset revision, which progression captures to discard work from before a reset. The table keeps its
        // historical name from the retired event feature.
        // Romance history and the confession cooldown start over with the relationship.
        jdbc.update("DELETE FROM character_romance_events WHERE character_id=?", character);
        jdbc.update("DELETE FROM character_romance_offers WHERE character_id=?", character);
        jdbc.update(
                "INSERT INTO character_event_epochs(character_id,revision) VALUES (?,1) ON CONFLICT(character_id) DO UPDATE SET revision=character_event_epochs.revision+1",
                character);
        return get(character);
    }

    public record BasicResult(int familiarityChange, int trustChange, int affectionChange, long version) {
        public BasicResult(int familiarityChange, int trustChange, long version) {
            this(familiarityChange, trustChange, 0, version);
        }
    }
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
        record Row(Relationship relationship, Romance romance) {}
        var row = jdbc.queryForObject(
                "SELECT familiarity,trust,stage,updated_at,version,romance_enabled,romance_disposition,affection,romance_status FROM character_relationships WHERE character_id=?",
                (rs, n) -> new Row(
                        new Relationship(
                                rs.getInt("familiarity"),
                                rs.getInt("trust"),
                                Stage.valueOf(rs.getString("stage")),
                                rs.getTimestamp("updated_at").toInstant(),
                                rs.getLong("version")),
                        romance(rs)),
                character);
        if (row.relationship().version() != version) throw new StateConflict();
        return writeRelationship(character, row.relationship(), row.romance(), familiarityDelta, trustDelta);
    }

    private BasicResult writeRelationship(
            UUID character, Relationship before, Romance romance, int familiarityDelta, int trustDelta) {
        int familiarity = (int) Math.clamp((long) before.familiarity() + familiarityDelta, 0L, 100L);
        int trust = (int) Math.clamp((long) before.trust() + trustDelta, 0L, 100L);
        var stage = promoted(before.stage(), familiarity, trust);
        // A credited interaction is the only automatic source of affection; the promoted stage gates it.
        int affection = romance.affection() + affectionGain(romance, stage);
        var status = romanceStatus(romance.status(), romance.enabled(), romance.disposition(), stage, affection);
        try {
            validate(familiarity, trust, stage, Mood.NEUTRAL, 0);
            transition(before.stage(), stage, familiarity, trust);
        } catch (IllegalArgumentException error) {
            throw new InvalidReferenceException(error.getMessage());
        }
        if (familiarity == before.familiarity()
                && trust == before.trust()
                && stage == before.stage()
                && affection == romance.affection()
                && status == romance.status()) return new BasicResult(0, 0, 0, before.version());
        if (jdbc.update(
                        "UPDATE character_relationships SET familiarity=?,trust=?,stage=?,affection=?,romance_status=?,updated_at=?,version=version+1 WHERE character_id=? AND version=?",
                        familiarity,
                        trust,
                        stage.name(),
                        affection,
                        status.name(),
                        Timestamp.from(clock.instant()),
                        character,
                        before.version())
                != 1) throw new StateConflict();
        return new BasicResult(
                familiarity - before.familiarity(),
                trust - before.trust(),
                affection - romance.affection(),
                before.version() + 1);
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
        write(
                character,
                before,
                familiarity,
                trust,
                stage,
                mood,
                intensity,
                mode,
                preserveEmotion,
                false,
                before.romance());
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
            boolean reset,
            Romance romance) {
        require(character, false);
        var now = Timestamp.from(clock.instant());
        // The status always follows the values being written, so a stage or affection edit re-derives it.
        var status =
                romanceStatus(romance.status(), romance.enabled(), romance.disposition(), stage, romance.affection());
        if (jdbc.update(
                        "UPDATE character_relationships SET familiarity=?,trust=?,stage=?,romance_enabled=?,romance_disposition=?,affection=?,romance_status=?,updated_at=?,version=version+1 WHERE character_id=? AND version=?",
                        familiarity,
                        trust,
                        stage.name(),
                        romance.enabled(),
                        romance.disposition().name(),
                        romance.affection(),
                        status.name(),
                        now,
                        character,
                        before.relationship().version())
                != 1) throw new StateConflict();
        // A confession awaiting an answer lapses once the feelings it expressed are no longer current.
        if (!romance.enabled() || status != RomanceStatus.INTERESTED) closeOffers(character);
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
        progression.invalidate(character, reset);
    }
}
