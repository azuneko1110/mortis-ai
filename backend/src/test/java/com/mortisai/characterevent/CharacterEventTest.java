package com.mortisai.characterevent;

import static com.mortisai.characterevent.CharacterEvent.*;
import static com.mortisai.characterstate.CharacterState.*;
import static org.assertj.core.api.Assertions.*;

import java.time.Instant;
import java.util.*;
import org.junit.jupiter.api.Test;

class CharacterEventTest {
    Definition definition(
            String id, Set<String> prerequisites, UUID character, Stage required, int familiarity, int trust) {
        return new Definition(
                id,
                1,
                character,
                required,
                familiarity,
                trust,
                prerequisites,
                Type.STORY,
                Map.of("finish", new Outcome(1, 2, null)));
    }

    View state(UUID character, int familiarity, int trust, Stage stage) {
        return new View(
                character,
                new Relationship(familiarity, trust, stage, Instant.EPOCH, 0),
                new Emotion(Mood.NEUTRAL, 0, Instant.EPOCH, 0),
                new Settings(Mode.MANUAL, 0));
    }

    @Test
    void eligibilityRequiresCorrectCharacterStageBothScoresAndEveryPrerequisite() {
        UUID character = UUID.randomUUID();
        var definition = definition("test", Set.of("first"), character, Stage.ACQUAINTANCE, 35, 25);
        assertThat(definition.eligible(state(character, 35, 25, Stage.ACQUAINTANCE), Set.of("first")))
                .isTrue();
        assertThat(definition.eligible(state(character, 34, 25, Stage.ACQUAINTANCE), Set.of("first")))
                .isFalse();
        assertThat(definition.eligible(state(character, 35, 24, Stage.ACQUAINTANCE), Set.of("first")))
                .isFalse();
        assertThat(definition.eligible(state(character, 100, 100, Stage.STRANGER), Set.of("first")))
                .isFalse();
        assertThat(definition.eligible(state(character, 100, 100, Stage.FAMILIAR), Set.of("first")))
                .isFalse();
        assertThat(definition.eligible(state(character, 35, 25, Stage.ACQUAINTANCE), Set.of()))
                .isFalse();
        assertThat(definition.eligible(state(UUID.randomUUID(), 35, 25, Stage.ACQUAINTANCE), Set.of("first")))
                .isFalse();
    }

    @Test
    void definitionsAreImmutableAndGlobalEligibilitySupportsCustomOwnedCharacters() {
        var prerequisites = new HashSet<>(Set.of("first"));
        var outcomes = new HashMap<>(Map.of("finish", new Outcome(1, 2, null)));
        var definition = new Definition("test", 1, null, Stage.STRANGER, 0, 0, prerequisites, Type.STORY, outcomes);
        prerequisites.clear();
        outcomes.clear();
        assertThat(definition.prerequisites()).containsExactly("first");
        assertThat(definition.outcomes()).hasSize(1);
        assertThatThrownBy(() -> definition.outcomes().clear()).isInstanceOf(UnsupportedOperationException.class);
        assertThat(definition.appliesTo(UUID.randomUUID())).isTrue();
    }

    @Test
    void registryRejectsDuplicateMissingAndCyclicPrerequisites() {
        var first = definition("first", Set.of(), null, Stage.STRANGER, 0, 0);
        assertThatThrownBy(() -> new CharacterEventRegistry(List.of(first, first)))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new CharacterEventRegistry(
                        List.of(definition("second", Set.of("missing"), null, Stage.STRANGER, 0, 0))))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new CharacterEventRegistry(List.of(
                        definition("first", Set.of("second"), null, Stage.STRANGER, 0, 0),
                        definition("second", Set.of("first"), null, Stage.STRANGER, 0, 0))))
                .isInstanceOf(IllegalArgumentException.class);
        assertThat(new CharacterEventRegistry(List.of()).forCharacter(UUID.randomUUID()))
                .isEmpty();
    }

    @Test
    void invalidIdsVersionsBoundsAndProgressionTargetsAreRejected() {
        for (String id : List.of("", "../event", "event with spaces", "A", "a".repeat(81)))
            assertThatThrownBy(() -> definition(id, Set.of(), null, Stage.STRANGER, 0, 0))
                    .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new Outcome(Integer.MAX_VALUE, 0, null)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> definition("test", Set.of("test"), null, Stage.STRANGER, 0, 0))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> definition("test", Set.of(), null, Stage.STRANGER, 101, 0))
                .isInstanceOf(IllegalArgumentException.class);
        for (Stage target : List.of(Stage.STRANGER, Stage.FAMILIAR, Stage.CLOSE))
            assertThatThrownBy(() -> new Definition(
                            "test",
                            1,
                            null,
                            Stage.STRANGER,
                            0,
                            0,
                            Set.of(),
                            Type.RELATIONSHIP_PROGRESSION,
                            Map.of("finish", new Outcome(0, 0, target))))
                    .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new Definition(
                        "test",
                        0,
                        null,
                        Stage.STRANGER,
                        0,
                        0,
                        Set.of(),
                        Type.STORY,
                        Map.of("finish", new Outcome(0, 0, null))))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new Definition(
                        "test",
                        1,
                        null,
                        Stage.STRANGER,
                        0,
                        0,
                        Set.of(),
                        Type.STORY,
                        Map.of("finish", new Outcome(0, 0, Stage.ACQUAINTANCE))))
                .isInstanceOf(IllegalArgumentException.class);
    }
}
