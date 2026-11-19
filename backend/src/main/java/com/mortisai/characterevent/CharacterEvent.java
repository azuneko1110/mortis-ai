package com.mortisai.characterevent;

import com.mortisai.characterstate.CharacterState.Stage;
import com.mortisai.characterstate.CharacterState.View;
import java.time.Instant;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;

/** Server-owned definitions and receipts; no client-supplied relationship values. */
public final class CharacterEvent {
    private CharacterEvent() {}
    public enum Type { STORY, RELATIONSHIP_PROGRESSION }
    public enum Status { LOCKED, AVAILABLE, IN_PROGRESS, COMPLETED }

    public record Outcome(int familiarityDelta, int trustDelta, Stage promotion) {
        public Outcome {
            if (familiarityDelta < -100 || familiarityDelta > 100 || trustDelta < -100 || trustDelta > 100)
                throw new IllegalArgumentException("Event rewards must be bounded to -100..100.");
        }
    }

    /** A null characterId applies to any owned character. Definitions contain no executable client input. */
    public record Definition(String id, int version, UUID characterId, Stage requiredStage,
            int minimumFamiliarity, int minimumTrust, Set<String> prerequisites,
            Type type, Map<String, Outcome> outcomes) {
        public Definition {
            identifier(id);
            Objects.requireNonNull(requiredStage);
            Objects.requireNonNull(type);
            prerequisites = Set.copyOf(prerequisites);
            outcomes = Map.copyOf(outcomes);
            if (version < 1 || minimumFamiliarity < 0 || minimumFamiliarity > 100
                    || minimumTrust < 0 || minimumTrust > 100 || prerequisites.size() > 32
                    || outcomes.isEmpty() || outcomes.size() > 32)
                throw new IllegalArgumentException("Invalid event definition bounds.");
            prerequisites.forEach(CharacterEvent::identifier);
            if (prerequisites.contains(id)) throw new IllegalArgumentException("An event cannot require itself.");
            outcomes.forEach((key, outcome) -> {
                identifier(key);
                if (type == Type.RELATIONSHIP_PROGRESSION) {
                    if (outcome.promotion() == null || outcome.promotion().ordinal() != requiredStage.ordinal() + 1)
                        throw new IllegalArgumentException("Progression outcomes must promote exactly one stage.");
                } else if (outcome.promotion() != null) {
                    throw new IllegalArgumentException("Story outcomes cannot promote a stage.");
                }
            });
        }
        public boolean appliesTo(UUID character) { return characterId == null || characterId.equals(character); }
        public boolean eligible(View state, Set<String> completed) {
            return appliesTo(state.characterId()) && state.relationship().stage() == requiredStage
                    && state.relationship().familiarity() >= minimumFamiliarity
                    && state.relationship().trust() >= minimumTrust && completed.containsAll(prerequisites);
        }
    }

    public record Progress(UUID characterId, String eventId, int definitionVersion, long epoch,
            UUID attemptId, Status status, Instant startedAt, Instant completedAt,
            String outcomeKey, long version) {}
    public record Availability(String eventId, int definitionVersion, long epoch, Status status, Progress progress) {}

    static void identifier(String value) {
        if (value == null || !value.matches("[a-z][a-z0-9_.-]{0,79}"))
            throw new IllegalArgumentException("Invalid event identifier.");
    }
}
