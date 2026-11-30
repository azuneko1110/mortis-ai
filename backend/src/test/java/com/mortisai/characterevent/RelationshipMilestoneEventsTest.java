package com.mortisai.characterevent;

import static com.mortisai.characterevent.CharacterEvent.*;
import static com.mortisai.characterevent.RelationshipMilestoneEvents.*;
import static com.mortisai.characterstate.CharacterState.*;
import static com.mortisai.characterstate.CharacterState.Stage.*;
import static org.assertj.core.api.Assertions.*;

import java.time.Instant;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;

class RelationshipMilestoneEventsTest {
    final UUID character = UUID.randomUUID();
    final List<Definition> milestones = List.of(acquaintance(), familiar(), close());
    final List<Definition> legacy = List.of(legacyAcquaintance(), legacyFamiliar(), legacyClose());

    ApplicationContextRunner context() {
        return new ApplicationContextRunner()
                .withUserConfiguration(
                        RelationshipMilestoneEvents.class,
                        FirstPracticeCharacterEvent.class,
                        CharacterEventRegistry.class);
    }

    @Test
    void milestonesRequireExplicitOptInAndKeepVersionOneRegistered() {
        context().run(c -> {
            assertThat(c).hasNotFailed().doesNotHaveBean(Definition.class);
            assertThat(c.getBean(CharacterEventRegistry.class).forCharacter(character))
                    .isEmpty();
        });
        context().withPropertyValues("mortis.events.milestones.enabled=true").run(c -> {
            var registry = c.getBean(CharacterEventRegistry.class);
            assertThat(registry.forCharacter(character))
                    .extracting(Definition::id, Definition::version)
                    .containsExactly(
                            tuple(ACQUAINTANCE_ID, VERSION), tuple(CLOSE_ID, VERSION), tuple(FAMILIAR_ID, VERSION));
            for (var old : legacy)
                assertThat(registry.forVersion(character, old.id(), LEGACY_VERSION))
                        .isEqualTo(old);
        });
    }

    @Test
    void everyStageHasOneSlotPromotionAtTheSharedMinimums() {
        var stages = List.of(STRANGER, ACQUAINTANCE, FAMILIAR);
        for (int i = 0; i < milestones.size(); i++) {
            var definition = milestones.get(i);
            var target = Stage.values()[i + 1];
            var minimum = promotionMinimum(target);
            assertThat(definition.characterId()).isNull();
            assertThat(definition.version()).isEqualTo(VERSION);
            assertThat(definition.type()).isEqualTo(Type.RELATIONSHIP_PROGRESSION);
            assertThat(definition.requiredStage()).isEqualTo(stages.get(i));
            assertThat(definition.minimumFamiliarity()).isEqualTo(minimum.familiarity());
            assertThat(definition.minimumTrust()).isEqualTo(minimum.trust());
            assertThat(definition.outcomes()).containsOnlyKeys(SLOTS);
            assertThat(definition.outcomes().values()).allSatisfy(outcome -> {
                assertThat(outcome.promotion()).isEqualTo(target);
                assertThat(outcome.familiarityDelta()).isBetween(1, 4);
                assertThat(outcome.trustDelta()).isBetween(1, 4);
            });
            assertThat(definition.eligible(state(minimum.familiarity(), minimum.trust(), stages.get(i)), Set.of()))
                    .isTrue();
            assertThat(definition.eligible(state(minimum.familiarity() - 1, minimum.trust(), stages.get(i)), Set.of()))
                    .isFalse();
            assertThat(definition.generation().slotGuidance()).isEqualTo(SLOT_GUIDANCE);
            assertThat(definition.generation().themeTags())
                    .containsExactly("milestone." + target.name().toLowerCase(Locale.ROOT));
            var presentation = definition.presentation();
            assertThat(presentation.choices())
                    .extracting(Choice::id)
                    .containsExactlyElementsOf(SLOTS)
                    .isEqualTo(presentation.choices().stream()
                            .map(Choice::outcomeKey)
                            .toList());
            assertThat(presentation.sceneContent().locales()).containsOnlyKeys("zh-CN", "en");
            assertThat(presentation.outcomeContent()).containsOnlyKeys(SLOTS);
            assertThat(presentation.choices().stream().map(Choice::text).distinct())
                    .hasSize(3);
        }
    }

    @Test
    void versionTwoTemplatesReuseTheVersionOneScenes() {
        for (int i = 0; i < milestones.size(); i++) {
            var current = milestones.get(i).presentation();
            var old = legacy.get(i).presentation();
            assertThat(current.title()).isEqualTo(old.title());
            assertThat(current.introduction()).isEqualTo(old.introduction());
            assertThat(current.sceneContent().fallback().blocks())
                    .isEqualTo(old.sceneContent().fallback().blocks());
        }
        var acquaintance = acquaintance().presentation();
        var oldAcquaintance = legacyAcquaintance().presentation();
        assertThat(acquaintance.outcomeContent().get(SUPPORTIVE))
                .isEqualTo(oldAcquaintance.outcomeContent().get("ask-back"));
        assertThat(close().presentation()
                        .outcomeContent()
                        .get(PLAYFUL)
                        .fallback()
                        .blocks())
                .isNotEmpty();
    }

    @Test
    void sceneSlotsMustMatchChoicesAndOutcomes() {
        var definition = familiar();
        var missing = new Generation(Map.of(SUPPORTIVE, "a", PLAYFUL, "b"), Set.of("milestone.familiar"));
        assertThatThrownBy(() -> new Definition(
                        definition.id(),
                        definition.version(),
                        null,
                        definition.requiredStage(),
                        definition.minimumFamiliarity(),
                        definition.minimumTrust(),
                        Set.of(),
                        definition.type(),
                        definition.outcomes(),
                        definition.presentation(),
                        null,
                        missing))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new Definition(
                        definition.id(),
                        definition.version(),
                        null,
                        definition.requiredStage(),
                        definition.minimumFamiliarity(),
                        definition.minimumTrust(),
                        Set.of(),
                        definition.type(),
                        definition.outcomes(),
                        null,
                        null,
                        definition.generation()))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void templateScenePresentationMatchesTheDefinition() {
        for (var definition : milestones) {
            var p = definition.presentation();
            var scene = new EventSceneStore.Scene(
                    UUID.randomUUID(),
                    character,
                    definition.id(),
                    definition.version(),
                    0,
                    EventSceneStore.TEMPLATE_THEME,
                    "zh-CN",
                    EventSceneStore.Source.TEMPLATE,
                    null,
                    p.sceneContent(),
                    p.outcomeContent(),
                    null,
                    Instant.EPOCH);
            var shown = EventSceneStore.presentation(definition, scene);
            assertThat(shown.title()).isEqualTo(p.title());
            assertThat(shown.introduction()).isEqualTo(p.introduction());
            assertThat(shown.choices()).isEqualTo(p.choices());
            assertThat(shown.outcomeNarration()).isEqualTo(p.outcomeNarration());
            assertThat(shown.outcomeContent()).isEqualTo(p.outcomeContent());
        }
    }

    @Test
    void everyChoiceHasABoundedRecallSummary() {
        for (int i = 0; i < milestones.size(); i++) {
            assertThat(TEMPLATE_SUMMARIES.get(milestones.get(i).id())).containsOnlyKeys(SLOTS);
            assertThat(LEGACY_SUMMARIES.get(legacy.get(i).id()))
                    .containsOnlyKeys(legacy.get(i).outcomes().keySet());
        }
        var all = new ArrayList<CharacterEventMemoryResolver.Memory>();
        for (var summaries : List.of(TEMPLATE_SUMMARIES, LEGACY_SUMMARIES))
            summaries
                    .values()
                    .forEach(bySlot -> assertThat(bySlot.values())
                            .allSatisfy(summary -> assertThat(summary.length()).isLessThan(150)));
        for (var definition : milestones)
            all.add(new CharacterEventMemoryResolver.Memory(
                    definition.id(),
                    Instant.EPOCH,
                    TEMPLATE_SUMMARIES.get(definition.id()).values().stream()
                            .max(Comparator.comparingInt(String::length))
                            .orElseThrow()));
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
                            .containsExactly(FirstPracticeCharacterEvent.ID, CLOSE_ID, FAMILIAR_ID);
                    assertThatThrownBy(() -> registry.require(character, ACQUAINTANCE_ID))
                            .isInstanceOf(com.mortisai.common.exception.ResourceNotFoundException.class);
                    assertThat(registry.forCharacter(UUID.randomUUID()))
                            .extracting(Definition::id)
                            .contains(ACQUAINTANCE_ID)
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
