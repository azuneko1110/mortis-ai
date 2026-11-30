package com.mortisai.characterevent;

import static com.mortisai.characterstate.CharacterState.Mood;
import static com.mortisai.characterstate.CharacterState.Mood.*;

import java.util.*;
import java.util.random.RandomGenerator;

/**
 * Server-owned theme deck for generated scenes. A theme only steers what the scene is about; it never selects
 * choices, rewards or promotions.
 */
public final class EventThemes {
    /** Themes used by a character's most recent scenes are skipped, relaxing to just the last one when few remain. */
    static final int RECENT = 5;

    public record Theme(String id, Set<String> tags, String brief, Map<Mood, Integer> weights) {
        public Theme {
            CharacterEvent.identifier(id);
            tags = Set.copyOf(tags);
            tags.forEach(CharacterEvent::identifier);
            weights = Map.copyOf(weights);
            if (tags.isEmpty() || brief == null || brief.isBlank() || brief.length() > 200)
                throw new IllegalArgumentException("Invalid event theme.");
            weights.values().forEach(weight -> {
                if (weight < 1 || weight > 10) throw new IllegalArgumentException("Invalid event theme weight.");
            });
        }

        int weight(Mood mood) {
            return weights.getOrDefault(mood, 1);
        }
    }

    private static final String ACQUAINTANCE = "milestone.acquaintance";
    private static final String FAMILIAR = "milestone.familiar";
    private static final String CLOSE = "milestone.close";

    public static final List<Theme> ALL = List.of(
            theme(
                    ACQUAINTANCE,
                    "rainy-shelter",
                    "A sudden rain leaves both of you waiting under the same shelter.",
                    Map.of(CALM, 2)),
            theme(
                    ACQUAINTANCE,
                    "waiting-in-line",
                    "A long, slow line gives the character a reason to start chatting.",
                    Map.of()),
            theme(
                    ACQUAINTANCE,
                    "lost-item",
                    "The character has misplaced something small and you help look for it.",
                    Map.of(WORRIED, 3, FRUSTRATED, 2)),
            theme(
                    ACQUAINTANCE,
                    "song-recommendation",
                    "The character recommends a song or piece of music they like.",
                    Map.of(HAPPY, 3)),
            theme(
                    ACQUAINTANCE,
                    "name-origin",
                    "The conversation drifts to where the character's name, or a nickname, came from.",
                    Map.of()),
            theme(
                    ACQUAINTANCE,
                    "shared-snack",
                    "The character has too much of a snack and offers to share it.",
                    Map.of(HAPPY, 2)),
            theme(
                    ACQUAINTANCE,
                    "wrong-directions",
                    "The character is a little lost on the way somewhere and asks for directions.",
                    Map.of(WORRIED, 2)),
            theme(
                    ACQUAINTANCE,
                    "favorite-spot",
                    "The character shows you a quiet spot they like to visit.",
                    Map.of(CALM, 3)),
            theme(
                    ACQUAINTANCE,
                    "small-favor",
                    "The character needs a small, ordinary favor and hesitates to ask.",
                    Map.of()),
            theme(
                    ACQUAINTANCE,
                    "same-book",
                    "You both notice you are reading, watching or playing the same thing.",
                    Map.of(HAPPY, 2)),
            theme(
                    FAMILIAR,
                    "small-worry",
                    "The character is bothered by a small everyday worry and finally mentions it.",
                    Map.of(WORRIED, 3, SAD, 2)),
            theme(
                    FAMILIAR,
                    "cooking-together",
                    "The two of you try to cook something simple together, with mixed results.",
                    Map.of(HAPPY, 3)),
            theme(
                    FAMILIAR,
                    "old-photo",
                    "An old photo or keepsake turns up and the character explains it.",
                    Map.of(CALM, 2, SAD, 2)),
            theme(
                    FAMILIAR,
                    "noticed-habit",
                    "You notice one of the character's small habits and they react to being noticed.",
                    Map.of(HAPPY, 2)),
            theme(
                    FAMILIAR,
                    "sleepless-night",
                    "Neither of you can sleep, so you end up talking late at night.",
                    Map.of(SAD, 3, WORRIED, 2)),
            theme(
                    FAMILIAR,
                    "bad-day",
                    "The character had a frustrating day and is trying not to show it.",
                    Map.of(FRUSTRATED, 3, SAD, 2)),
            theme(
                    FAMILIAR,
                    "learning-skill",
                    "The character is practicing a new skill and is not very good at it yet.",
                    Map.of(FRUSTRATED, 2, HAPPY, 2)),
            theme(
                    FAMILIAR,
                    "favorite-food",
                    "The character insists on sharing a favorite food or drink with you.",
                    Map.of(HAPPY, 3)),
            theme(
                    FAMILIAR,
                    "tidying-up",
                    "Tidying up together, the character finds something they had forgotten about.",
                    Map.of(CALM, 2)),
            theme(
                    FAMILIAR,
                    "weather-change",
                    "A change in the weather puts the character in a reflective mood.",
                    Map.of(CALM, 3)),
            theme(
                    CLOSE,
                    "rarely-told",
                    "The character decides to tell you something they rarely tell anyone.",
                    Map.of(CALM, 2, SAD, 2)),
            theme(
                    CLOSE,
                    "under-the-weather",
                    "The character is feeling unwell and you keep them company.",
                    Map.of(SAD, 2, WORRIED, 2)),
            theme(
                    CLOSE,
                    "sunrise",
                    "You end up watching a sunrise or sunset together in quiet company.",
                    Map.of(CALM, 3, HAPPY, 2)),
            theme(
                    CLOSE,
                    "future-plans",
                    "The character talks about what they hope the future looks like.",
                    Map.of(HAPPY, 2, CALM, 2)),
            theme(CLOSE, "old-scar", "A small old scar or mark comes up, along with the story behind it.", Map.of()),
            theme(
                    CLOSE,
                    "apology",
                    "The character apologizes for something small they have been worrying about.",
                    Map.of(WORRIED, 3, SAD, 2)),
            theme(
                    CLOSE,
                    "keepsake-gift",
                    "The character gives you a small, handmade or meaningful keepsake.",
                    Map.of(HAPPY, 3)),
            theme(
                    CLOSE,
                    "childhood-memory",
                    "A small detail reminds the character of a childhood memory.",
                    Map.of(CALM, 2, SAD, 2)),
            theme(
                    CLOSE,
                    "quiet-gratitude",
                    "The character tries, a little awkwardly, to say thank you for being around.",
                    Map.of(HAPPY, 2, CALM, 2)),
            theme(
                    CLOSE,
                    "shared-secret-place",
                    "The character takes you somewhere that matters to them and explains why.",
                    Map.of(CALM, 3)));

    private EventThemes() {}

    /** Mood-weighted random theme for {@code tags}, avoiding the character's recent themes when possible. */
    public static Optional<Theme> pick(
            Collection<Theme> deck, Set<String> tags, List<String> recent, Mood mood, RandomGenerator random) {
        var matching = deck.stream()
                .filter(theme -> !Collections.disjoint(theme.tags(), tags))
                .toList();
        var candidates = without(matching, recent.subList(0, Math.min(RECENT, recent.size())));
        if (candidates.isEmpty()) candidates = without(matching, recent.subList(0, Math.min(1, recent.size())));
        if (candidates.isEmpty()) candidates = matching;
        if (candidates.isEmpty()) return Optional.empty();
        int total = candidates.stream().mapToInt(theme -> theme.weight(mood)).sum();
        int roll = random.nextInt(total);
        for (var theme : candidates) {
            roll -= theme.weight(mood);
            if (roll < 0) return Optional.of(theme);
        }
        throw new IllegalStateException("Unreachable theme roll.");
    }

    private static List<Theme> without(List<Theme> themes, List<String> excluded) {
        return themes.stream().filter(theme -> !excluded.contains(theme.id())).toList();
    }

    private static Theme theme(String tag, String id, String brief, Map<Mood, Integer> weights) {
        return new Theme(id, Set.of(tag), brief, weights);
    }
}
