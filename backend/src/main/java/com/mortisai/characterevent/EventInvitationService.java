package com.mortisai.characterevent;

import static com.mortisai.characterevent.CharacterEvent.*;
import static com.mortisai.characterevent.EventInvitationPolicy.*;

import com.mortisai.characterstate.CharacterStateService;
import com.mortisai.common.exception.ResourceNotFoundException;
import com.mortisai.security.CurrentUser;
import java.sql.Timestamp;
import java.time.*;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.ObjectMapper;

/** Durable authored offers; every operation locks character before derived source/offer rows. */
@Service
@Transactional(timeout = 5)
public class EventInvitationService {
    public enum Status {
        OFFERED,
        ACCEPTED,
        DISMISSED,
        EXPIRED
    }

    public record Offer(
            UUID id,
            UUID characterId,
            String eventId,
            int definitionVersion,
            long epoch,
            UUID attemptId,
            Status status,
            Content content,
            Instant offeredAt,
            Instant expiresAt) {}

    /** A captured chat turn (character_event_invitation_turns). Completion fields are null until completed. */
    private record Turn(
            UUID generationId,
            UUID characterId,
            UUID ownerId,
            long epoch,
            long settingsVersion,
            Boolean enabled,
            Long completedSequence,
            Instant completedAt,
            String matches) {}

    /** A stored offer (character_event_invitations). */
    private record Invitation(
            UUID id,
            UUID characterId,
            String eventId,
            int definitionVersion,
            long epoch,
            long settingsVersion,
            UUID attemptId,
            String status,
            String content,
            Instant offeredAt,
            Instant expiresAt) {
        Invitation withStatus(String next) {
            return new Invitation(
                    id,
                    characterId,
                    eventId,
                    definitionVersion,
                    epoch,
                    settingsVersion,
                    attemptId,
                    next,
                    content,
                    offeredAt,
                    expiresAt);
        }
    }

    private record OwnedCharacter(UUID id, UUID ownerId) {}

    private static final RowMapper<Turn> TURN = (rs, n) -> new Turn(
            rs.getObject("generation_id", UUID.class),
            rs.getObject("character_id", UUID.class),
            rs.getObject("owner_id", UUID.class),
            rs.getLong("epoch"),
            rs.getLong("settings_version"),
            rs.getObject("enabled", Boolean.class),
            rs.getObject("completed_sequence", Long.class),
            instant(rs.getTimestamp("completed_at")),
            rs.getString("matches"));

    private static final RowMapper<Invitation> INVITATION = (rs, n) -> new Invitation(
            rs.getObject("id", UUID.class),
            rs.getObject("character_id", UUID.class),
            rs.getString("event_id"),
            rs.getInt("definition_version"),
            rs.getLong("epoch"),
            rs.getLong("settings_version"),
            rs.getObject("attempt_id", UUID.class),
            rs.getString("status"),
            rs.getString("content"),
            instant(rs.getTimestamp("offered_at")),
            instant(rs.getTimestamp("expires_at")));

    private static final RowMapper<OwnedCharacter> OWNED_CHARACTER =
            (rs, n) -> new OwnedCharacter(rs.getObject("id", UUID.class), rs.getObject("owner_id", UUID.class));

    private final JdbcTemplate jdbc;
    private final Clock clock;
    private final ObjectMapper json;
    private final CharacterStateService states;
    private final CharacterEventRegistry registry;
    private final CharacterEventService events;
    private final CharacterEventGameplayService gameplay;
    private final EventInvitationPolicy policy;

    public EventInvitationService(
            JdbcTemplate jdbc,
            Clock clock,
            ObjectMapper json,
            CharacterStateService states,
            CharacterEventRegistry registry,
            CharacterEventService events,
            CharacterEventGameplayService gameplay,
            EventInvitationPolicy policy) {
        this.jdbc = jdbc;
        this.clock = clock;
        this.json = json;
        this.states = states;
        this.registry = registry;
        this.events = events;
        this.gameplay = gameplay;
        this.policy = policy;
    }

    private long epoch(UUID character) {
        return jdbc.queryForObject(
                "SELECT COALESCE((SELECT revision FROM character_event_epochs WHERE character_id=?),0)",
                Long.class,
                character);
    }
    /** Capture only once at original begin; no changes to chat generation receipts. */
    public void capture(UUID character, UUID owner, UUID generation) {
        if (character == null) return;
        var state = states.getOwned(character, owner);
        jdbc.update(
                "INSERT INTO character_event_invitation_turns(generation_id,character_id,owner_id,epoch,settings_version,enabled) VALUES (?,?,?,?,?,?) ON CONFLICT DO NOTHING",
                generation,
                character,
                owner,
                epoch(character),
                state.settings().version(),
                state.settings().naturalEventInvitationsEnabled());
    }
    /** Joins the authoritative completed assistant transaction. No model calls or transcript copies. */
    public void completed(
            UUID character, UUID owner, UUID generation, long sequence, Instant completedAt, String user) {
        if (character == null) return;
        // Pre-V19 generations did not capture consent, so they can only advance the latest-turn marker.
        jdbc.update(
                "INSERT INTO character_event_invitation_turns(generation_id,character_id,owner_id,epoch,settings_version,enabled) VALUES (?,?,?,?,0,FALSE) ON CONFLICT DO NOTHING",
                generation,
                character,
                owner,
                epoch(character));
        var source = jdbc.queryForObject(
                "SELECT * FROM character_event_invitation_turns WHERE generation_id=?", TURN, generation);
        if (!character.equals(source.characterId())
                || !owner.equals(source.ownerId())
                || source.completedSequence() != null) return;
        var state = states.getOwned(character, owner);
        boolean consent = Boolean.TRUE.equals(source.enabled())
                && state.settings().naturalEventInvitationsEnabled()
                && source.epoch() == epoch(character)
                && source.settingsVersion() == state.settings().version();
        var matches = new ArrayList<Map<String, Object>>();
        if (consent)
            for (var definition : registry.forCharacter(character))
                if (definition.invitation() != null
                        && policy.matches(definition.invitation().trigger(), user))
                    matches.add(Map.of("eventId", definition.id(), "version", definition.version()));
        jdbc.update(
                "UPDATE character_event_invitation_turns SET completed_sequence=?,completed_at=?,matches=?::jsonb,status=? WHERE generation_id=? AND completed_sequence IS NULL",
                sequence,
                Timestamp.from(completedAt),
                json.writeValueAsString(matches),
                consent ? "PENDING" : "STALE",
                generation);
        jdbc.update(
                "UPDATE character_event_invitation_turns SET status='STALE' WHERE character_id=? AND status='PENDING' AND completed_sequence<?",
                character,
                sequence);
    }

    public void failed(UUID generation) {
        jdbc.update(
                "UPDATE character_event_invitation_turns SET status='STALE' WHERE generation_id=? AND status='CAPTURED'",
                generation);
    }

    public void recover() {
        jdbc.update("UPDATE character_event_invitation_turns SET status='STALE' WHERE status='CAPTURED'");
    }

    private Turn latest(UUID character) {
        var rows = jdbc.query(
                "SELECT * FROM character_event_invitation_turns WHERE character_id=? AND completed_sequence IS NOT NULL ORDER BY completed_sequence DESC LIMIT 1",
                TURN,
                character);
        return rows.isEmpty() ? null : rows.getFirst();
    }

    private boolean matched(Turn source, String eventId, int version) {
        if (source == null) return false;
        var values = json.readTree(source.matches());
        for (var value : values)
            if (eventId.equals(value.path("eventId").asText())
                    && value.path("version").asInt() == version) return true;
        return false;
    }

    private boolean running(UUID character) {
        return jdbc.queryForObject(
                "SELECT EXISTS(SELECT 1 FROM chat_generations g JOIN conversations c ON c.id=g.conversation_id WHERE c.character_id=? AND g.status='running')",
                Boolean.class,
                character);
    }

    private boolean valid(UUID character, UUID owner, Invitation row) {
        var state = states.getOwned(character, owner);
        var source = latest(character);
        if (!state.settings().naturalEventInvitationsEnabled()
                || row.settingsVersion() != state.settings().version()
                || row.epoch() != epoch(character)
                || !row.expiresAt().isAfter(clock.instant())
                || source == null
                || !Boolean.TRUE.equals(source.enabled())
                || source.settingsVersion() != state.settings().version()
                || source.epoch() != epoch(character)
                || !matched(source, row.eventId(), row.definitionVersion())) return false;
        var availability = events.forOwnedWork(character, owner);
        if (availability.stream().anyMatch(value -> value.status() == CharacterEvent.Status.IN_PROGRESS)) return false;
        return availability.stream()
                .anyMatch(value -> value.eventId().equals(row.eventId())
                        && value.definitionVersion() == row.definitionVersion()
                        && value.status() == CharacterEvent.Status.AVAILABLE);
    }

    private void expire(UUID character, UUID owner) {
        for (var row : jdbc.query(
                "SELECT * FROM character_event_invitations WHERE character_id=? AND status='OFFERED'",
                INVITATION,
                character))
            if (!valid(character, owner, row))
                jdbc.update(
                        "UPDATE character_event_invitations SET status='EXPIRED',updated_at=? WHERE id=?",
                        Timestamp.from(clock.instant()),
                        row.id());
    }
    /** Internal bounded worker unit. Owner comes from an ACTIVE owned character, never HTTP input. */
    public boolean processNext() {
        var chars = jdbc.query(
                "SELECT c.id,c.owner_id FROM characters c JOIN app_users u ON u.id=c.owner_id WHERE u.status='ACTIVE' AND NOT EXISTS(SELECT 1 FROM chat_generations g JOIN conversations v ON v.id=g.conversation_id WHERE v.character_id=c.id AND g.status='running') AND EXISTS(SELECT 1 FROM character_event_invitation_turns t WHERE t.character_id=c.id AND t.status='PENDING' AND t.completed_sequence=(SELECT MAX(n.completed_sequence) FROM character_event_invitation_turns n WHERE n.character_id=c.id) AND NOT EXISTS(SELECT 1 FROM character_turn_progression p WHERE p.generation_id=t.generation_id AND p.status IN ('PENDING','RUNNING'))) ORDER BY c.id LIMIT 1 FOR UPDATE OF c SKIP LOCKED",
                OWNED_CHARACTER);
        if (chars.isEmpty()) return false;
        UUID character = chars.getFirst().id(), owner = chars.getFirst().ownerId();
        var source = latest(character);
        expire(character, owner);
        if (running(character)) return false;
        jdbc.update(
                "UPDATE character_event_invitation_turns SET status='DONE' WHERE generation_id=?",
                source.generationId());
        var state = states.getOwned(character, owner);
        Instant now = clock.instant();
        if (!state.settings().naturalEventInvitationsEnabled()
                || source.epoch() != epoch(character)
                || source.settingsVersion() != state.settings().version()
                || source.completedAt().isBefore(now.minus(LIFETIME))) return true;
        if (jdbc.queryForObject(
                "SELECT EXISTS(SELECT 1 FROM character_event_invitations WHERE character_id=? AND (status='OFFERED' OR offered_at>?))",
                Boolean.class,
                character,
                Timestamp.from(now.minus(WINDOW)))) return true;
        var availability = events.forOwnedWork(character, owner);
        if (availability.stream().anyMatch(value -> value.status() == CharacterEvent.Status.IN_PROGRESS)) return true;
        for (var available : availability) {
            if (available.status() != CharacterEvent.Status.AVAILABLE
                    || !matched(source, available.eventId(), available.definitionVersion())) continue;
            var definition = registry.require(character, available.eventId());
            if (definition.invitation() == null) continue;
            if (jdbc.queryForObject(
                    "SELECT EXISTS(SELECT 1 FROM character_event_invitations WHERE character_id=? AND event_id=? AND status='DISMISSED' AND updated_at>?)",
                    Boolean.class,
                    character,
                    definition.id(),
                    Timestamp.from(now.minus(DISMISS_COOLDOWN)))) continue;
            jdbc.update(
                    "INSERT INTO character_event_invitations(id,character_id,owner_id,event_id,definition_version,epoch,settings_version,source_generation_id,source_sequence,attempt_id,status,content,offered_at,expires_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,'OFFERED',?::jsonb,?,?,?) ON CONFLICT DO NOTHING",
                    UUID.randomUUID(),
                    character,
                    owner,
                    definition.id(),
                    definition.version(),
                    available.epoch(),
                    state.settings().version(),
                    source.generationId(),
                    source.completedSequence(),
                    UUID.randomUUID(),
                    json.writeValueAsString(definition.invitation().content()),
                    Timestamp.from(now),
                    Timestamp.from(now.plus(LIFETIME)),
                    Timestamp.from(now));
            break;
        }
        return true;
    }

    public Offer pending(UUID character) {
        states.require(character, true);
        expire(character, CurrentUser.id());
        var rows = jdbc.query(
                "SELECT * FROM character_event_invitations WHERE character_id=? AND status='OFFERED'",
                INVITATION,
                character);
        return rows.isEmpty() ? null : offer(rows.getFirst());
    }

    private Invitation require(UUID character, UUID id) {
        states.require(character, true);
        var rows = jdbc.query(
                "SELECT * FROM character_event_invitations WHERE id=? AND character_id=? AND owner_id=?",
                INVITATION,
                id,
                character,
                CurrentUser.id());
        if (rows.isEmpty()) throw new ResourceNotFoundException("Event invitation");
        return rows.getFirst();
    }

    private EventProblem conflict() {
        return new EventProblem(EventProblem.Code.INVITATION_STALE);
    }

    public EventGameplay.Detail accept(UUID character, UUID id) {
        var row = require(character, id);
        if (row.epoch() != epoch(character)) throw conflict();
        if ("ACCEPTED".equals(row.status())) {
            var detail = gameplay.get(character, row.eventId());
            if (!Objects.equals(detail.event().attemptId(), row.attemptId())
                    || detail.event().epoch() != row.epoch()
                    || detail.event().definitionVersion() != row.definitionVersion()) throw conflict();
            return detail;
        }
        if (!"OFFERED".equals(row.status()) || !valid(character, CurrentUser.id(), row) || running(character))
            throw conflict();
        var detail = gameplay.start(
                character,
                row.eventId(),
                new EventGameplay.StartRequest(row.definitionVersion(), row.epoch(), row.attemptId()));
        jdbc.update(
                "UPDATE character_event_invitations SET status='ACCEPTED',updated_at=? WHERE id=?",
                Timestamp.from(clock.instant()),
                id);
        return detail;
    }

    public Offer dismiss(UUID character, UUID id) {
        var row = require(character, id);
        if (row.epoch() != epoch(character)) throw conflict();
        if ("DISMISSED".equals(row.status())) return offer(row);
        if (!"OFFERED".equals(row.status()) || !valid(character, CurrentUser.id(), row)) throw conflict();
        jdbc.update(
                "UPDATE character_event_invitations SET status='DISMISSED',updated_at=? WHERE id=?",
                Timestamp.from(clock.instant()),
                id);
        return offer(row.withStatus("DISMISSED"));
    }

    private Offer offer(Invitation row) {
        return new Offer(
                row.id(),
                row.characterId(),
                row.eventId(),
                row.definitionVersion(),
                row.epoch(),
                row.attemptId(),
                Status.valueOf(row.status()),
                json.readValue(row.content(), Content.class),
                row.offeredAt(),
                row.expiresAt());
    }

    private static Instant instant(Timestamp value) {
        return value == null ? null : value.toInstant();
    }
}
