package com.mortisai.characterevent;

import static com.mortisai.characterevent.CharacterEvent.*;

import com.mortisai.characterstate.CharacterState;
import com.mortisai.characterstate.CharacterStateService;
import com.mortisai.common.exception.InvalidReferenceException;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.temporal.ChronoUnit;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Internal gameplay boundary. No chat hooks, controller, provider calls, or automatic triggers. */
@Service
@Transactional(readOnly = true)
public class CharacterEventService {
    private final JdbcTemplate jdbc;
    private final CharacterStateService states;
    private final CharacterEventRegistry registry;
    private final Clock clock;

    public CharacterEventService(
            JdbcTemplate jdbc, CharacterStateService states, CharacterEventRegistry registry, Clock clock) {
        this.jdbc = jdbc;
        this.states = states;
        this.registry = registry;
        this.clock = clock;
    }

    public List<Availability> list(UUID character) {
        states.require(character, false);
        long epoch = epoch(character);
        var state = states.get(character);
        return listWithState(character, epoch, state);
    }

    public List<Availability> forOwnedWork(UUID character, UUID owner) {
        return listWithState(character, epoch(character), states.getOwned(character, owner));
    }

    private List<Availability> listWithState(UUID character, long epoch, CharacterState.View state) {
        var progress = progress(character);
        var completed = completed(progress, epoch);
        return registry.forCharacter(character).stream()
                .map(definition -> availability(
                        progress.containsKey(definition.id())
                                ? registry.forVersion(
                                        character,
                                        definition.id(),
                                        progress.get(definition.id()).definitionVersion())
                                : definition,
                        epoch,
                        state,
                        progress.get(definition.id()),
                        completed))
                .toList();
    }

    public Availability get(UUID character, String eventId) {
        states.require(character, false);
        var definition = registry.require(character, eventId);
        long epoch = epoch(character);
        var progress = progress(character);
        return availability(
                progress.containsKey(eventId)
                        ? registry.forVersion(
                                character, eventId, progress.get(eventId).definitionVersion())
                        : definition,
                epoch,
                states.get(character),
                progress.get(eventId),
                completed(progress, epoch));
    }

    @Transactional
    public Progress start(UUID character, String eventId, long expectedEpoch, UUID attemptId) {
        states.require(character, true);
        Objects.requireNonNull(attemptId);
        checkEpoch(character, expectedEpoch);
        var definition = registry.require(character, eventId);
        var progress = progress(character);
        var previous = progress.get(eventId);
        if (previous != null) {
            checkAttempt(previous, expectedEpoch, attemptId);
            return previous; // Exact start replay never opens a second attempt.
        }
        if (!definition.eligible(states.get(character), completed(progress, expectedEpoch)))
            throw new InvalidReferenceException("Character event is locked.");
        jdbc.update("INSERT INTO character_event_epochs(character_id) VALUES (?) ON CONFLICT DO NOTHING", character);
        if (jdbc.update(
                        "INSERT INTO character_event_progress(character_id,event_id,definition_version,epoch,attempt_id,status,started_at) VALUES (?,?,?,?,?,'IN_PROGRESS',?) ON CONFLICT DO NOTHING",
                        character,
                        eventId,
                        definition.version(),
                        expectedEpoch,
                        attemptId,
                        Timestamp.from(clock.instant().truncatedTo(ChronoUnit.MICROS)))
                != 1) throw new EventConflict();
        return progress(character).get(eventId);
    }

    @Transactional
    public Progress complete(UUID character, String eventId, long expectedEpoch, UUID attemptId, String outcomeKey) {
        states.require(character, true);
        checkEpoch(character, expectedEpoch);
        var definition = registry.require(character, eventId);
        var progress = progress(character);
        var active = progress.get(eventId);
        if (active == null) throw new EventConflict();
        checkAttempt(active, expectedEpoch, attemptId);
        if (active.status() == Status.COMPLETED) {
            if (!Objects.equals(active.outcomeKey(), outcomeKey)) throw new EventConflict();
            return active; // Committed receipt wins over conditions changed by its own reward.
        }
        definition = registry.forVersion(character, eventId, active.definitionVersion());
        if (active.definitionVersion() != definition.version()) throw new EventConflict();
        var outcome = outcomeKey == null ? null : definition.outcomes().get(outcomeKey);
        if (outcome == null) throw new InvalidReferenceException("Unknown event resolution.");
        var before = states.get(character);
        if (!definition.eligible(before, completed(progress, expectedEpoch)))
            throw new InvalidReferenceException("Character event conditions changed.");
        states.applyEventProgression(
                character,
                new CharacterState.Versions(
                        before.relationship().version(),
                        before.emotion().version(),
                        before.settings().version()),
                definition.requiredStage(),
                outcome.familiarityDelta(),
                outcome.trustDelta(),
                outcome.promotion());
        var completedAt = clock.instant().truncatedTo(ChronoUnit.MICROS);
        if (completedAt.isBefore(active.startedAt())) completedAt = active.startedAt();
        if (jdbc.update(
                        "UPDATE character_event_progress SET status='COMPLETED',completed_at=?,outcome_key=?,version=version+1 WHERE character_id=? AND event_id=? AND epoch=? AND attempt_id=? AND status='IN_PROGRESS' AND version=?",
                        Timestamp.from(completedAt),
                        outcomeKey,
                        character,
                        eventId,
                        expectedEpoch,
                        attemptId,
                        active.version())
                != 1) throw new EventConflict();
        return progress(character).get(eventId);
    }

    private void checkEpoch(UUID character, long expected) {
        if (expected < 0 || epoch(character) != expected) throw new EventConflict();
    }

    private static void checkAttempt(Progress progress, long epoch, UUID attemptId) {
        if (progress.epoch() != epoch || !progress.attemptId().equals(attemptId)) throw new EventConflict();
    }

    private long epoch(UUID character) {
        var rows = jdbc.queryForList(
                "SELECT revision FROM character_event_epochs WHERE character_id=?", Long.class, character);
        return rows.isEmpty() ? 0 : rows.getFirst();
    }

    private Map<String, Progress> progress(UUID character) {
        var result = new HashMap<String, Progress>();
        jdbc.query(
                        "SELECT * FROM character_event_progress WHERE character_id=?",
                        (rs, row) -> {
                            var completed = rs.getTimestamp("completed_at");
                            return new Progress(
                                    character,
                                    rs.getString("event_id"),
                                    rs.getInt("definition_version"),
                                    rs.getLong("epoch"),
                                    rs.getObject("attempt_id", UUID.class),
                                    Status.valueOf(rs.getString("status")),
                                    rs.getTimestamp("started_at").toInstant(),
                                    completed == null ? null : completed.toInstant(),
                                    rs.getString("outcome_key"),
                                    rs.getLong("version"));
                        },
                        character)
                .forEach(item -> result.put(item.eventId(), item));
        return result;
    }

    private static Set<String> completed(Map<String, Progress> progress, long epoch) {
        var completed = new HashSet<String>();
        progress.values().stream()
                .filter(item -> item.epoch() == epoch && item.status() == Status.COMPLETED)
                .forEach(item -> completed.add(item.eventId()));
        return completed;
    }

    private static Availability availability(
            Definition definition, long epoch, CharacterState.View state, Progress progress, Set<String> completed) {
        if (progress != null && progress.epoch() == epoch)
            return new Availability(definition.id(), progress.definitionVersion(), epoch, progress.status(), progress);
        return new Availability(
                definition.id(),
                definition.version(),
                epoch,
                definition.eligible(state, completed) ? Status.AVAILABLE : Status.LOCKED,
                null);
    }
}
