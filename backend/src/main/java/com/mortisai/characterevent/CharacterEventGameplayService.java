package com.mortisai.characterevent;

import static com.mortisai.characterevent.CharacterEvent.*;
import static com.mortisai.characterevent.EventGameplay.*;
import static com.mortisai.characterevent.EventProblem.Code.*;

import com.mortisai.characterstate.CharacterStateService;
import com.mortisai.common.exception.InvalidReferenceException;
import com.mortisai.common.exception.ResourceNotFoundException;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.ObjectMapper;

/** Presentation and choice boundary over the existing event engine; rewards remain server-owned. */
@Service
@Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
public class CharacterEventGameplayService {
    private final CharacterEventService engine;
    private final CharacterEventRegistry registry;
    private final CharacterStateService states;
    private final JdbcTemplate jdbc;
    private final ObjectMapper json;
    private final EventSceneStore scenes;

    public CharacterEventGameplayService(
            CharacterEventService engine,
            CharacterEventRegistry registry,
            CharacterStateService states,
            JdbcTemplate jdbc,
            ObjectMapper json,
            EventSceneStore scenes) {
        this.engine = engine;
        this.registry = registry;
        this.states = states;
        this.jdbc = jdbc;
        this.json = json;
        this.scenes = scenes;
    }

    public List<Summary> list(UUID character) {
        states.require(character, false);
        var receipts = receipts(character);
        return engine.list(character).stream()
                .filter(item -> registry.forVersion(character, item.eventId(), item.definitionVersion())
                                .presentation()
                        != null)
                .map(item -> summary(
                        presentation(
                                registry.forVersion(character, item.eventId(), item.definitionVersion()),
                                item.progress()),
                        registry.forVersion(character, item.eventId(), item.definitionVersion()),
                        item,
                        receipts.get(item.eventId())))
                .toList();
    }

    public Detail get(UUID character, String eventId) {
        states.require(character, false);
        var definition = definition(character, eventId);
        var availability = engine.get(character, eventId);
        var pinned = pinned(character, eventId, availability);
        return detail(
                presentation(pinned, availability.progress()),
                pinned,
                availability,
                receipts(character).get(eventId));
    }

    /**
     * Lock-free read for scene generation: present only when {@code input} would start a brand-new attempt of a slot
     * definition that has no stored scene yet. Every check is repeated by {@link #start} under the lock.
     */
    public Optional<EventSceneGenerator.Request> sceneRequest(UUID character, String eventId, StartRequest input) {
        states.require(character, false);
        definition(character, eventId);
        var availability = engine.get(character, eventId);
        var definition = pinned(character, eventId, availability);
        if (definition.generation() == null
                || availability.status() != Status.AVAILABLE
                || availability.progress() != null
                || availability.epoch() != input.epoch()
                || definition.version() != input.definitionVersion()
                || scenes.find(input.attemptId()).isPresent()) return Optional.empty();
        var state = states.get(character);
        var profile = jdbc.queryForObject(
                "SELECT name,description,personality,system_prompt FROM characters WHERE id=?",
                (rs, row) -> new EventSceneGenerator.Profile(
                        rs.getString("name"),
                        rs.getString("description"),
                        rs.getString("personality"),
                        rs.getString("system_prompt")),
                character);
        var recent = jdbc.queryForList(
                "SELECT theme_id FROM character_event_scenes WHERE character_id=? AND theme_id<>? ORDER BY created_at DESC LIMIT ?",
                String.class,
                character,
                EventSceneStore.TEMPLATE_THEME,
                EventThemes.RECENT);
        return Optional.of(new EventSceneGenerator.Request(
                character,
                definition,
                input.epoch(),
                input.attemptId(),
                EventSceneStore.language(input.language()),
                state.relationship().stage().name(),
                state.emotion().mood().name(),
                state.emotion().intensity(),
                profile,
                recent));
    }

    @Transactional
    public Detail start(UUID character, String eventId, StartRequest input) {
        states.require(character, true);
        definition(character, eventId);
        var availability = engine.get(character, eventId);
        var definition = pinned(character, eventId, availability);
        checkEpoch(availability, input.epoch());
        var active = availability.progress();
        if (active != null && active.status() == Status.COMPLETED) {
            if (!active.attemptId().equals(input.attemptId())) throw new EventProblem(ALREADY_COMPLETED);
            checkVersion(input.definitionVersion(), active.definitionVersion());
            return detail(
                    presentation(definition, active),
                    definition,
                    availability,
                    receipts(character).get(eventId));
        }
        checkVersion(input.definitionVersion(), definition.version());
        if (active != null) {
            checkVersion(active.definitionVersion(), definition.version());
            if (!active.attemptId().equals(input.attemptId())) throw new EventProblem(STALE_ATTEMPT);
        } else if (availability.status() != Status.AVAILABLE) throw new EventProblem(LOCKED);
        // Inside this transaction, so a rejected start also discards a scene stored for it here.
        if (definition.generation() != null)
            scenes.ensure(character, definition, input.epoch(), input.attemptId(), input.language());
        try {
            engine.start(character, eventId, input.epoch(), input.attemptId());
        } catch (EventConflict conflict) {
            throw new EventProblem(STALE_ATTEMPT);
        } catch (InvalidReferenceException locked) {
            throw new EventProblem(LOCKED);
        }
        var started = engine.get(character, eventId);
        return detail(presentation(definition, started.progress()), definition, started, null);
    }

    @Transactional
    public Resolution choose(UUID character, String eventId, ChoiceRequest input) {
        states.require(character, true);
        definition(character, eventId);
        var availability = engine.get(character, eventId);
        var definition = pinned(character, eventId, availability);
        checkEpoch(availability, input.epoch());
        var active = availability.progress();
        if (active == null || !active.attemptId().equals(input.attemptId())) throw new EventProblem(STALE_ATTEMPT);
        checkVersion(input.definitionVersion(), active.definitionVersion());
        if (active.status() == Status.COMPLETED) {
            var receipt = receipts(character).get(eventId);
            if (receipt == null) throw new EventProblem(ALREADY_COMPLETED);
            if (!receipt.choiceId().equals(input.choiceId())) throw new EventProblem(RESOLUTION_CONFLICT);
            return receipt;
        }
        checkVersion(active.definitionVersion(), definition.version());
        var choice = definition.presentation().choices().stream()
                .filter(item -> item.id().equals(input.choiceId()))
                .findFirst()
                .orElseThrow(() -> new EventProblem(INVALID_CHOICE));
        var before = states.get(character);
        var completed = completedIds(character, input.epoch());
        if (!definition.eligible(before, completed)) throw new EventProblem(LOCKED);
        Progress progress;
        try {
            progress = engine.complete(character, eventId, input.epoch(), input.attemptId(), choice.outcomeKey());
        } catch (EventConflict conflict) {
            throw new EventProblem(STALE_ATTEMPT);
        } catch (InvalidReferenceException invalid) {
            throw new EventProblem(PROGRESSION_INVALID);
        }
        var relationship = states.get(character).relationship();
        var shown = presentation(definition, active);
        var receipt = new Resolution(
                character,
                eventId,
                shown.title(),
                active.definitionVersion(),
                input.epoch(),
                active.attemptId(),
                Status.COMPLETED,
                choice.id(),
                choice.outcomeKey(),
                shown.outcomeNarration().get(choice.outcomeKey()),
                relationship.familiarity() - before.relationship().familiarity(),
                relationship.trust() - before.relationship().trust(),
                relationship,
                progress.completedAt(),
                shown.outcomeContent().get(choice.outcomeKey()));
        // Joining the engine transaction makes receipt failure roll back completion and rewards too.
        if (jdbc.update(
                        "UPDATE character_event_progress SET choice_id=?,resolution=?::jsonb WHERE character_id=? AND event_id=? AND epoch=? AND attempt_id=? AND status='COMPLETED' AND choice_id IS NULL AND resolution IS NULL",
                        choice.id(),
                        json.writeValueAsString(receipt),
                        character,
                        eventId,
                        input.epoch(),
                        input.attemptId())
                != 1) throw new EventProblem(RESOLUTION_CONFLICT);
        return receipt;
    }

    /** The text shown for an attempt: its stored scene for slot definitions, else the authored presentation. */
    private Presentation presentation(Definition definition, Progress progress) {
        if (definition.generation() == null || progress == null) return definition.presentation();
        return scenes.find(progress.attemptId())
                .filter(scene -> scene.matches(progress.characterId(), definition, progress.epoch()))
                .map(scene -> EventSceneStore.presentation(definition, scene))
                .orElse(definition.presentation());
    }

    private Definition pinned(UUID character, String eventId, Availability availability) {
        var value = registry.forVersion(character, eventId, availability.definitionVersion());
        if (value.presentation() == null) throw new EventProblem(NOT_FOUND);
        return value;
    }

    private Definition definition(UUID character, String eventId) {
        Definition definition;
        try {
            definition = registry.require(character, eventId);
        } catch (ResourceNotFoundException missing) {
            throw new EventProblem(NOT_FOUND);
        }
        if (definition.presentation() == null) throw new EventProblem(NOT_FOUND);
        return definition;
    }

    private static void checkEpoch(Availability availability, long epoch) {
        if (epoch < 0 || availability.epoch() != epoch) throw new EventProblem(STALE_ATTEMPT);
    }

    private static void checkVersion(int actual, int expected) {
        if (actual != expected) throw new EventProblem(DEFINITION_MISMATCH);
    }

    private Set<String> completedIds(UUID character, long epoch) {
        return new HashSet<>(jdbc.queryForList(
                "SELECT event_id FROM character_event_progress WHERE character_id=? AND epoch=? AND status='COMPLETED'",
                String.class,
                character,
                epoch));
    }

    private Map<String, Resolution> receipts(UUID character) {
        var receipts = new HashMap<String, Resolution>();
        jdbc.query(
                        "SELECT event_id,definition_version,epoch,attempt_id,choice_id,outcome_key,resolution FROM character_event_progress WHERE character_id=? AND resolution IS NOT NULL",
                        (rs, row) -> {
                            var receipt = json.readValue(rs.getString("resolution"), Resolution.class);
                            if (receipt == null
                                    || !character.equals(receipt.characterId())
                                    || !rs.getString("event_id").equals(receipt.eventId())
                                    || receipt.definitionVersion() != rs.getInt("definition_version")
                                    || receipt.epoch() != rs.getLong("epoch")
                                    || !rs.getObject("attempt_id", UUID.class).equals(receipt.attemptId())
                                    || !rs.getString("choice_id").equals(receipt.choiceId())
                                    || !rs.getString("outcome_key").equals(receipt.outcomeId())
                                    || receipt.status() != Status.COMPLETED
                                    || receipt.relationship() == null)
                                throw new IllegalStateException("Invalid stored event resolution.");
                            return receipt;
                        },
                        character)
                .forEach(receipt -> receipts.put(receipt.eventId(), receipt));
        return receipts;
    }

    private static Summary summary(
            Presentation presentation, Definition definition, Availability availability, Resolution receipt) {
        return new Summary(
                definition.id(),
                receipt == null ? presentation.title() : receipt.title(),
                availability.definitionVersion(),
                availability.epoch(),
                availability.status(),
                availability.status() == Status.AVAILABLE,
                availability.status() == Status.COMPLETED,
                availability.progress() == null ? null : availability.progress().attemptId(),
                receipt != null
                        ? (receipt.content() == null
                                ? Map.of()
                                : receipt.content().titles())
                        : (presentation.sceneContent() == null
                                ? Map.of()
                                : presentation.sceneContent().titles()));
    }

    private static Detail detail(
            Presentation presentation, Definition definition, Availability availability, Resolution receipt) {
        var summary = summary(presentation, definition, availability, receipt);
        if (availability.status() == Status.COMPLETED) {
            if (receipt == null) throw new EventProblem(ALREADY_COMPLETED);
            return new Detail(summary, null, List.of(), receipt);
        }
        if (availability.status() != Status.IN_PROGRESS) return new Detail(summary, null, List.of(), null);
        checkVersion(availability.definitionVersion(), definition.version());
        return new Detail(
                summary,
                presentation.introduction(),
                presentation.choices().stream()
                        .map(choice -> new ChoiceView(choice.id(), choice.text()))
                        .toList(),
                null,
                presentation.sceneContent());
    }
}
