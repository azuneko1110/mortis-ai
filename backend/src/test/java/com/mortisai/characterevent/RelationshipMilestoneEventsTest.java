package com.mortisai.characterevent;

import static com.mortisai.characterevent.CharacterEvent.*;
import static com.mortisai.characterstate.CharacterState.*;
import static com.mortisai.characterstate.CharacterState.Stage.*;
import static org.assertj.core.api.Assertions.*;

import java.time.Instant;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;

class RelationshipMilestoneEventsTest {
    final UUID character = UUID.randomUUID();
    final List<Definition> milestones = List.of(
            RelationshipMilestoneEvents.acquaintance(),
            RelationshipMilestoneEvents.familiar(),
            RelationshipMilestoneEvents.close());

    ApplicationContextRunner context() {
        return new ApplicationContextRunner()
                .withUserConfiguration(
                        RelationshipMilestoneEvents.class,
                        FirstPracticeCharacterEvent.class,
                        CharacterEventRegistry.class);
    }

    @Test
    void milestonesRequireExplicitOptIn() {
        context().run(c -> {
            assertThat(c).hasNotFailed().doesNotHaveBean(Definition.class);
            assertThat(c.getBean(CharacterEventRegistry.class).forCharacter(character))
                    .isEmpty();
        });
        context()
                .withPropertyValues("mortis.events.milestones.enabled=true")
                .run(c -> assertThat(c.getBean(CharacterEventRegistry.class).forCharacter(character))
                        .extracting(Definition::id)
                        .containsExactly(
                                RelationshipMilestoneEvents.ACQUAINTANCE_ID,
                                RelationshipMilestoneEvents.CLOSE_ID,
                                RelationshipMilestoneEvents.FAMILIAR_ID));
    }

    @Test
    void everyStageHasOneGenericPromotionAtTheSharedMinimums() {
        var stages = List.of(STRANGER, ACQUAINTANCE, FAMILIAR);
        for (int i = 0; i < milestones.size(); i++) {
            var definition = milestones.get(i);
            var target = Stage.values()[i + 1];
            var minimum = promotionMinimum(target);
            assertThat(definition.characterId()).isNull();
            assertThat(definition.type()).isEqualTo(Type.RELATIONSHIP_PROGRESSION);
            assertThat(definition.requiredStage()).isEqualTo(stages.get(i));
            assertThat(definition.minimumFamiliarity()).isEqualTo(minimum.familiarity());
            assertThat(definition.minimumTrust()).isEqualTo(minimum.trust());
            assertThat(definition.outcomes().values()).allSatisfy(outcome -> {
                assertThat(outcome.promotion()).isEqualTo(target);
                assertThat(outcome.familiarityDelta()).isBetween(1, 4);
                assertThat(outcome.trustDelta()).isBetween(1, 4);
            });
            assertThat(definition.eligible(state(minimum.familiarity(), minimum.trust(), stages.get(i)), Set.of()))
                    .isTrue();
            assertThat(definition.eligible(state(minimum.familiarity() - 1, minimum.trust(), stages.get(i)), Set.of()))
                    .isFalse();
            var presentation = definition.presentation();
            assertThat(presentation.sceneContent().locales()).containsOnlyKeys("zh-CN", "en");
            assertThat(presentation.outcomeContent())
                    .containsOnlyKeys(definition.outcomes().keySet());
            for (var choice : presentation.choices())
                assertThat(choice.outcomeKey()).isEqualTo(choice.id());
        }
    }

    @Test
    void everyChoiceHasABoundedRecallSummary() {
        for (var definition : milestones) {
            var summaries = RelationshipMilestoneEvents.SUMMARIES.get(definition.id());
            assertThat(summaries).containsOnlyKeys(definition.outcomes().keySet());
            assertThat(summaries.values())
                    .allSatisfy(summary -> assertThat(summary.length()).isLessThan(150));
        }
        var all = milestones.stream()
                .map(d -> new CharacterEventMemoryResolver.Memory(
                        d.id(),
                        Instant.EPOCH,
                        RelationshipMilestoneEvents.SUMMARIES.get(d.id()).values().stream()
                                .max(Comparator.comparingInt(String::length))
                                .orElseThrow()))
                .toList();
        assertThat(CharacterEventMemoryResolver.format(all).lines()).hasSize(4);
    }

    @Test
    void aCharacterScopedStageStoryReplacesTheGenericMilestone() {
        context()
                .withPropertyValues(
                        "mortis.events.milestones.enabled=true",
                        "mortis.events.first-practice.enabled=true",
                        "mortis.events.first-practice.character-id=" + character)
                .run(c -> {
                    var registry = c.getBean(CharacterEventRegistry.class);
                    assertThat(registry.forCharacter(character))
                            .extracting(Definition::id)
                            .containsExactly(
                                    FirstPracticeCharacterEvent.ID,
                                    RelationshipMilestoneEvents.CLOSE_ID,
                                    RelationshipMilestoneEvents.FAMILIAR_ID);
                    assertThatThrownBy(() -> registry.require(character, RelationshipMilestoneEvents.ACQUAINTANCE_ID))
                            .isInstanceOf(com.mortisai.common.exception.ResourceNotFoundException.class);
                    assertThat(registry.forCharacter(UUID.randomUUID()))
                            .extracting(Definition::id)
                            .contains(RelationshipMilestoneEvents.ACQUAINTANCE_ID)
                            .doesNotContain(FirstPracticeCharacterEvent.ID);
                });
    }

    View state(int familiarity, int trust, Stage stage) {
        return new View(
                character,
                new Relationship(familiarity, trust, stage, Instant.EPOCH, 0),
                new Emotion(Mood.NEUTRAL, 0, Instant.EPOCH, 0),
                new Settings(Mode.MANUAL, 0));
    }
}
