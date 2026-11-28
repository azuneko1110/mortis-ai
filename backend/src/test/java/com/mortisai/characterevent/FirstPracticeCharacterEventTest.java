package com.mortisai.characterevent;

import static com.mortisai.characterevent.CharacterEvent.*;
import static com.mortisai.characterstate.CharacterState.*;
import static com.mortisai.characterstate.CharacterState.Stage.*;
import static org.assertj.core.api.Assertions.*;

import java.time.Instant;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;

class FirstPracticeCharacterEventTest {
    final UUID character = UUID.randomUUID();

    ApplicationContextRunner context() {
        return new ApplicationContextRunner()
                .withUserConfiguration(
                        FirstPracticeCharacterEvent.class,
                        DevelopmentCharacterEvents.class,
                        CharacterEventRegistry.class);
    }

    @Test
    void productionRegistryIsEmptyWithoutExplicitPilotConsent() {
        context()
                .withInitializer(c -> c.getEnvironment().setActiveProfiles("production"))
                .run(c -> {
                    assertThat(c).hasNotFailed();
                    assertThat(c.getBean(CharacterEventRegistry.class).forCharacter(character))
                            .isEmpty();
                });
        context()
                .withPropertyValues("mortis.events.first-practice.character-id=" + character)
                .run(c -> assertThat(c).hasNotFailed().doesNotHaveBean(Definition.class));
    }

    @Test
    void pilotRequiresAnExactUuidAndIsIndependentOfTheDevelopmentSample() {
        for (String invalid : List.of("", "some character name", "1-1-1-1-1", "*", "not-a-uuid"))
            context()
                    .withPropertyValues(
                            "mortis.events.first-practice.enabled=true",
                            "mortis.events.first-practice.character-id=" + invalid)
                    .run(c -> assertThat(c).hasFailed());
        context()
                .withInitializer(c -> c.getEnvironment().setActiveProfiles("production"))
                .withPropertyValues(
                        "mortis.events.first-practice.enabled=true",
                        "mortis.events.first-practice.character-id=" + character,
                        "mortis.events.sample.enabled=true",
                        "mortis.events.sample.character-id=" + character)
                .run(c -> {
                    assertThat(c).hasNotFailed();
                    assertThat(c.getBeansOfType(Definition.class)).hasSize(4);
                    var registry = c.getBean(CharacterEventRegistry.class);
                    assertThat(registry.forCharacter(character))
                            .extracting(Definition::id)
                            .containsExactly(FirstPracticeCharacterEvent.ID);
                    assertThat(registry.forCharacter(UUID.randomUUID())).isEmpty();
                });
        context()
                .withInitializer(c -> c.getEnvironment().setActiveProfiles("development"))
                .withPropertyValues(
                        "mortis.events.first-practice.enabled=true",
                        "mortis.events.first-practice.character-id=" + character,
                        "mortis.events.sample.enabled=true",
                        "mortis.events.sample.character-id=" + character)
                .run(c -> {
                    assertThat(c).hasNotFailed();
                    assertThat(c.getBean(CharacterEventRegistry.class).forCharacter(character))
                            .hasSize(2);
                });
        assertThatThrownBy(() -> FirstPracticeCharacterEvent.definition(null)).isInstanceOf(NullPointerException.class);
    }

    View state(UUID id, int f, int t, Stage stage) {
        return new View(
                id,
                new Relationship(f, t, stage, Instant.EPOCH, 0),
                new Emotion(Mood.NEUTRAL, 0, Instant.EPOCH, 0),
                new Settings(Mode.MANUAL, 0));
    }

    @Test
    void unlockRequiresExactCharacterStrangerAndBothTenPointThresholds() {
        var event = FirstPracticeCharacterEvent.definition(character);
        assertThat(event.eligible(state(character, 10, 10, STRANGER), Set.of())).isTrue();
        for (var view : List.of(
                state(character, 9, 10, STRANGER),
                state(character, 10, 9, STRANGER),
                state(character, 100, 100, ACQUAINTANCE),
                state(UUID.randomUUID(), 10, 10, STRANGER)))
            assertThat(event.eligible(view, Set.of())).isFalse();
    }

    @Test
    void allThreeAuthoredChoicesHaveDistinctSmallSuccessfulOneStageOutcomes() {
        var event = FirstPracticeCharacterEvent.definition(character);
        assertThat(event.id()).isEqualTo("first-practice-together");
        assertThat(event.version()).isEqualTo(1);
        assertThat(event.presentation().choices())
                .extracting(Choice::id)
                .containsExactly("encourage", "keep-time", "take-it-easy");
        assertThat(event.presentation().introduction()).contains("「你现在有空吗？陪我把这几小节过一遍就好，不用从头来。」");
        for (var choice : event.presentation().choices()) {
            var outcome = event.outcomes().get(choice.outcomeKey());
            assertThat(outcome.familiarityDelta()).isBetween(1, 2);
            assertThat(outcome.trustDelta()).isBetween(1, 2);
            assertThat(outcome.promotion()).isEqualTo(ACQUAINTANCE);
            transition(STRANGER, outcome.promotion(), 10 + outcome.familiarityDelta(), 10 + outcome.trustDelta());
            assertThat(event.presentation().outcomeNarration().get(choice.outcomeKey()))
                    .isNotBlank();
        }
    }

    @Test
    void balancedVersionSharesPromotionMinimumsAndRetainsAllAuthoredContent() {
        var old = FirstPracticeCharacterEvent.invitingDefinition(character);
        var latest = FirstPracticeCharacterEvent.balancedDefinition(character);
        assertThat(old.version()).isEqualTo(3);
        assertThat(old.minimumTrust()).isEqualTo(10);
        assertThat(latest.version()).isEqualTo(4);
        assertThat(latest.minimumTrust()).isEqualTo(5);
        assertThat(latest.presentation()).isEqualTo(old.presentation());
        assertThat(latest.outcomes()).isEqualTo(old.outcomes());
        assertThat(latest.invitation()).isEqualTo(old.invitation());
        assertThat(latest.eligible(state(character, 10, 5, STRANGER), Set.of())).isTrue();
        for (var view : List.of(
                state(character, 9, 5, STRANGER),
                state(character, 10, 4, STRANGER),
                state(character, 10, 5, ACQUAINTANCE),
                state(UUID.randomUUID(), 10, 5, STRANGER)))
            assertThat(latest.eligible(view, Set.of())).isFalse();
    }
}
