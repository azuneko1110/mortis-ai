package com.mortisai.characterevent;

import static com.mortisai.characterevent.CharacterEvent.*;
import static com.mortisai.characterstate.CharacterState.Stage.*;
import static org.assertj.core.api.Assertions.*;

import java.util.*;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;

class CharacterEventChoicesTest {
    Definition definition(Presentation presentation) {
        return new Definition(
                "choices",
                1,
                null,
                STRANGER,
                0,
                0,
                Set.of(),
                Type.STORY,
                Map.of("done", new Outcome(1, 2, null)),
                presentation);
    }

    @Test
    void immutableChoicesMustHaveUniqueIdsAndRegisteredOutcomes() {
        var choices = new ArrayList<>(List.of(new Choice("first", "First response", "done")));
        var presentation = new Presentation("Title", "Introduction", choices, Map.of("done", "Completed"));
        choices.clear();
        assertThat(definition(presentation).presentation().choices()).hasSize(1);
        assertThatThrownBy(() -> presentation.choices().clear()).isInstanceOf(UnsupportedOperationException.class);
        assertThatThrownBy(() -> new Presentation(
                        "Title",
                        "Introduction",
                        List.of(new Choice("same", "First", "done"), new Choice("same", "Second", "done")),
                        Map.of()))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> definition(new Presentation(
                        "Title", "Introduction", List.of(new Choice("first", "First", "unknown")), Map.of())))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> definition(
                        new Presentation("Title", "Introduction", presentation.choices(), Map.of("unknown", "Text"))))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void authoredContentAndChoiceIdsAreBoundedAndLiteral() {
        assertThatThrownBy(() -> new Choice("../choice", "Text", "done")).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new Choice("choice", " ", "done")).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new Presentation(
                        "Title", "x".repeat(4001), List.of(new Choice("choice", "Text", "done")), Map.of()))
                .isInstanceOf(IllegalArgumentException.class);
        assertThat(definition(new Presentation("标题", "纯文本", List.of(new Choice("choice", "选择", "done")), Map.of()))
                        .presentation()
                        .title())
                .isEqualTo("标题");
    }

    @Test
    void sampleRequiresDevelopmentProfileFlagAndAnExplicitCharacter() {
        var runner = new ApplicationContextRunner().withUserConfiguration(DevelopmentCharacterEvents.class);
        runner.run(context -> assertThat(context).hasNotFailed().doesNotHaveBean(Definition.class));
        runner.withPropertyValues("mortis.events.sample.enabled=true")
                .run(context -> assertThat(context).hasNotFailed().doesNotHaveBean(Definition.class));
        runner.withInitializer(context -> context.getEnvironment().setActiveProfiles("development"))
                .run(context -> assertThat(context).hasNotFailed().doesNotHaveBean(Definition.class));
        runner.withInitializer(context -> context.getEnvironment().setActiveProfiles("development"))
                .withPropertyValues("mortis.events.sample.enabled=true")
                .run(context -> assertThat(context).hasFailed());
        UUID character = UUID.randomUUID();
        runner.withInitializer(context -> context.getEnvironment().setActiveProfiles("development"))
                .withPropertyValues(
                        "mortis.events.sample.enabled=true", "mortis.events.sample.character-id=" + character)
                .run(context -> {
                    assertThat(context).hasNotFailed().hasSingleBean(Definition.class);
                    assertThat(context.getBean(Definition.class).characterId()).isEqualTo(character);
                });
        runner.withInitializer(context -> context.getEnvironment().setActiveProfiles("development", "production"))
                .withPropertyValues(
                        "mortis.events.sample.enabled=true", "mortis.events.sample.character-id=" + character)
                .run(context -> assertThat(context).hasNotFailed().doesNotHaveBean(Definition.class));
    }

    @Test
    void everySampleChoiceIsNonDestructiveAndCanPromoteWithoutADeadEnd() {
        var definition = DevelopmentCharacterEvents.sample(UUID.randomUUID());
        for (var choice : definition.presentation().choices()) {
            var outcome = definition.outcomes().get(choice.outcomeKey());
            assertThat(outcome.familiarityDelta()).isGreaterThanOrEqualTo(0);
            assertThat(outcome.trustDelta()).isGreaterThanOrEqualTo(0);
            assertThat(outcome.promotion()).isEqualTo(ACQUAINTANCE);
            com.mortisai.characterstate.CharacterState.transition(
                    STRANGER, outcome.promotion(), 10 + outcome.familiarityDelta(), 10 + outcome.trustDelta());
        }
    }
}
