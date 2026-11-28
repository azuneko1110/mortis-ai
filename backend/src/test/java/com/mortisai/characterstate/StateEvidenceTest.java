package com.mortisai.characterstate;

import static com.mortisai.characterstate.CharacterState.*;
import static org.assertj.core.api.Assertions.*;

import java.time.Instant;
import java.util.*;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

class StateEvidenceTest {
    final JsonMapper json = JsonMapper.builder().build();
    final View before = new View(
            UUID.randomUUID(),
            new Relationship(20, 20, Stage.ACQUAINTANCE, Instant.EPOCH, 1),
            new Emotion(Mood.NEUTRAL, 0, Instant.EPOCH, 1),
            new Settings(Mode.LLM_ASSISTED, 1));

    StateEvidence.Turn turn(String user) {
        return new StateEvidence.Turn(
                UUID.randomUUID(),
                UUID.randomUUID(),
                UUID.randomUUID(),
                user,
                "We discussed that together thoughtfully.");
    }

    String output(int familiarity, int trust, String mood, int intensity, List<Map<String, Object>> evidence) {
        return json.writeValueAsString(Map.of(
                "familiarityDelta",
                familiarity,
                "trustDelta",
                trust,
                "mood",
                mood,
                "intensity",
                intensity,
                "evidence",
                evidence));
    }

    Map<String, Object> evidence(StateEvidence.Turn turn, String kind) {
        return Map.of(
                "requestId",
                turn.requestId(),
                "kind",
                kind,
                "userQuote",
                turn.user(),
                "assistantQuote",
                turn.assistant());
    }

    @Test
    void twoDistinctMeaningfulQuotesPermitOnlySmallPositiveProgression() {
        var a = turn("We completed a poem together.");
        var b = turn("We solved a puzzle together.");
        var proposal = StateEvidence.parse(
                output(2, 0, "HAPPY", 10, List.of(evidence(a, "SHARED_ACTIVITY"), evidence(b, "SHARED_ACTIVITY"))),
                List.of(a, b),
                before,
                json);
        assertThat(proposal.familiarityDelta()).isEqualTo(2);
        var c = turn("I respect your boundaries and will listen.");
        var d = turn("I will respect your boundaries from now on.");
        assertThat(StateEvidence.parse(
                                output(
                                        0,
                                        2,
                                        "CALM",
                                        10,
                                        List.of(evidence(c, "BOUNDARY_RESPECTED"), evidence(d, "BOUNDARY_RESPECTED"))),
                                List.of(c, d),
                                before,
                                json)
                        .trustDelta())
                .isEqualTo(2);
    }

    @Test
    void genericComplimentsFabricatedEvidenceUnknownIdsAndSingleTurnCannotPromote() {
        var a = turn("You are wonderful, hello!");
        assertThatThrownBy(() -> StateEvidence.parse(
                        output(2, 2, "HAPPY", 10, List.of(evidence(a, "SHARED_ACTIVITY"))), List.of(a), before, json))
                .isInstanceOf(IllegalArgumentException.class);
        var b = turn("We completed a poem together.");
        assertThatThrownBy(() -> StateEvidence.parse(
                        output(2, 0, "HAPPY", 10, List.of(evidence(b, "SHARED_ACTIVITY"))), List.of(b), before, json))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> StateEvidence.parse(
                        output(0, 0, "HAPPY", 10, List.of(evidence(b, "SHARED_ACTIVITY"))), List.of(a), before, json))
                .isInstanceOf(IllegalArgumentException.class);
        var fake = new HashMap<>(evidence(b, "SHARED_ACTIVITY"));
        fake.put("assistantQuote", "This was never actually said.");
        assertThatThrownBy(
                        () -> StateEvidence.parse(output(0, 0, "HAPPY", 10, List.of(fake)), List.of(b), before, json))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void explicitNegativeEvidenceCanReduceTrustAndShapeFictionalMood() {
        assertThat(StateEvidence.safeExcerpt("I will ignore your boundaries from now on."))
                .isTrue();
        assertThat(StateEvidence.safeExcerpt("My password is secret")).isFalse();
        var a = turn("I will ignore your boundaries from now on.");
        var proposal = StateEvidence.parse(
                output(-1, -2, "FRUSTRATED", 10, List.of(evidence(a, "BOUNDARY_BROKEN"))), List.of(a), before, json);
        assertThat(proposal.trustDelta()).isEqualTo(-2);
        var b = turn("我会无视你的界限，不再遵守约定。");
        assertThat(StateEvidence.parse(
                                output(0, -1, "WORRIED", 10, List.of(evidence(b, "BOUNDARY_BROKEN"))),
                                List.of(b),
                                before,
                                json)
                        .trustDelta())
                .isEqualTo(-1);
    }

    @Test
    void malformedSpeculativeLargeOrUnboundedChangesAreRejected() {
        for (String invalid : List.of(
                "broken",
                output(3, 0, "NEUTRAL", 0, List.of()),
                output(0, 0, "HAPPY", 100, List.of()),
                output(0, 0, "DIAGNOSED", 0, List.of()),
                output(0, 0, "NEUTRAL", 1, List.of()),
                output(0, 1, "NEUTRAL", 0, List.of()),
                output(0, 0, "NEUTRAL", 0, List.of()).replace("\"trustDelta\":0", "\"trustDelta\":0.5"),
                "x".repeat(5001)))
            assertThatThrownBy(() -> StateEvidence.parse(invalid, List.of(), before, json))
                    .isInstanceOf(RuntimeException.class);
        assertThat(StateEvidence.parse(output(0, 0, "NEUTRAL", 0, List.of()), List.of(), before, json)
                        .evidence())
                .isEmpty();
    }

    @Test
    void repeatedTurnReferencesCannotCreateDuplicateEvidence() {
        var a = turn("We completed a poem together.");
        var repeated = turn(a.user());
        assertThatThrownBy(() -> StateEvidence.parse(
                        output(
                                2,
                                0,
                                "HAPPY",
                                10,
                                List.of(evidence(a, "SHARED_ACTIVITY"), evidence(repeated, "SHARED_ACTIVITY"))),
                        List.of(a, repeated),
                        before,
                        json))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> StateEvidence.parse(
                        output(
                                2,
                                0,
                                "HAPPY",
                                10,
                                List.of(evidence(a, "SHARED_ACTIVITY"), evidence(a, "SHARED_ACTIVITY"))),
                        List.of(a),
                        before,
                        json))
                .isInstanceOf(IllegalArgumentException.class);
    }
}
