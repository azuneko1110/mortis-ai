package com.mortisai.characterevent;

import static com.mortisai.characterstate.CharacterState.Mood.*;
import static org.assertj.core.api.Assertions.*;

import java.util.*;
import java.util.random.RandomGenerator;
import org.junit.jupiter.api.Test;

class EventThemesTest {
    static final Set<String> FAMILIAR = Set.of("milestone.familiar");

    /** Returns rolls in order, so a test can pick each position of the weighted list. */
    static RandomGenerator rolls(int... values) {
        var queue = new ArrayDeque<Integer>();
        for (int value : values) queue.add(value);
        return new RandomGenerator() {
            public long nextLong() {
                throw new UnsupportedOperationException();
            }

            public int nextInt(int bound) {
                int value = queue.remove();
                assertThat(value).isBetween(0, bound - 1);
                return value;
            }
        };
    }

    @Test
    void theDeckCoversEveryMilestoneWithUniqueIds() {
        assertThat(EventThemes.ALL).extracting(EventThemes.Theme::id).doesNotHaveDuplicates();
        for (var definition : List.of(
                RelationshipMilestoneEvents.acquaintance(),
                RelationshipMilestoneEvents.familiar(),
                RelationshipMilestoneEvents.close()))
            assertThat(EventThemes.ALL)
                    .filteredOn(theme -> !Collections.disjoint(
                            theme.tags(), definition.generation().themeTags()))
                    .hasSizeBetween(8, 12);
    }

    @Test
    void onlyMatchingTagsAreCandidates() {
        var seen = new HashSet<String>();
        for (int i = 0; i < 400; i++)
            seen.add(EventThemes.pick(EventThemes.ALL, FAMILIAR, List.of(), NEUTRAL, new Random(i))
                    .orElseThrow()
                    .id());
        assertThat(seen)
                .hasSize(10)
                .allSatisfy(id -> assertThat(EventThemes.ALL.stream()
                                .filter(t -> t.id().equals(id))
                                .findFirst()
                                .orElseThrow()
                                .tags())
                        .isEqualTo(FAMILIAR));
        assertThat(EventThemes.pick(EventThemes.ALL, Set.of("unknown"), List.of(), NEUTRAL, new Random()))
                .isEmpty();
    }

    @Test
    void recentThemesAreSkippedThenRelaxedToTheLastOne() {
        var deck = List.of(
                new EventThemes.Theme("a", FAMILIAR, "A.", Map.of()),
                new EventThemes.Theme("b", FAMILIAR, "B.", Map.of()),
                new EventThemes.Theme("c", FAMILIAR, "C.", Map.of()));
        // Five recent themes cover the deck, so only the very last one is excluded.
        var recent = List.of("a", "b", "c", "a", "b", "c");
        assertThat(EventThemes.pick(deck, FAMILIAR, recent, NEUTRAL, rolls(0))
                        .orElseThrow()
                        .id())
                .isEqualTo("b");
        assertThat(EventThemes.pick(deck, FAMILIAR, List.of("a", "b"), NEUTRAL, rolls(0))
                        .orElseThrow()
                        .id())
                .isEqualTo("c");
        // Only the five most recent count.
        assertThat(EventThemes.pick(deck, FAMILIAR, List.of("b", "b", "b", "b", "b", "a"), NEUTRAL, rolls(0))
                        .orElseThrow()
                        .id())
                .isEqualTo("a");
        // A one-theme deck still returns its theme.
        assertThat(EventThemes.pick(deck.subList(0, 1), FAMILIAR, List.of("a"), NEUTRAL, rolls(0)))
                .isPresent();
    }

    @Test
    void moodWeightsTheRoll() {
        var deck = List.of(
                new EventThemes.Theme("plain", FAMILIAR, "Plain.", Map.of()),
                new EventThemes.Theme("sleepless", FAMILIAR, "Late.", Map.of(SAD, 3)));
        // Weights 1 + 3: rolls 1..3 land on the sad theme only when the mood is SAD.
        assertThat(EventThemes.pick(deck, FAMILIAR, List.of(), SAD, rolls(1))
                        .orElseThrow()
                        .id())
                .isEqualTo("sleepless");
        assertThat(EventThemes.pick(deck, FAMILIAR, List.of(), SAD, rolls(0))
                        .orElseThrow()
                        .id())
                .isEqualTo("plain");
        assertThat(EventThemes.pick(deck, FAMILIAR, List.of(), HAPPY, rolls(1))
                        .orElseThrow()
                        .id())
                .isEqualTo("sleepless");
        assertThatThrownBy(() -> EventThemes.pick(deck, FAMILIAR, List.of(), HAPPY, rolls(2)))
                .isInstanceOf(AssertionError.class);
    }

    @Test
    void themesAreBounded() {
        assertThat(EventThemes.ALL)
                .allSatisfy(theme -> assertThat(theme.brief()).hasSizeLessThanOrEqualTo(200));
        assertThatThrownBy(() -> new EventThemes.Theme("x", FAMILIAR, "a".repeat(201), Map.of()))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new EventThemes.Theme("x", FAMILIAR, "Ok.", Map.of(SAD, 0)))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new EventThemes.Theme("Bad Id", FAMILIAR, "Ok.", Map.of()))
                .isInstanceOf(IllegalArgumentException.class);
    }
}
