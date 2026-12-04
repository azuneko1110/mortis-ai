package com.mortisai.progression;

import static org.assertj.core.api.Assertions.*;

import java.time.*;
import java.util.*;
import org.junit.jupiter.api.Test;

class ConversationProgressionPolicyTest {
    final ConversationProgressionPolicy policy = new ConversationProgressionPolicy();
    final byte[] key = new byte[32];
    final Instant now = Instant.parse("2026-11-19T00:00:00Z");
    final String assistant = "The thoughtful discussion leaves plenty of details to consider together.";

    ConversationProgressionPolicy.Facts facts(String user) {
        return policy.prepare(user, assistant, key);
    }

    @Test
    void unicodeEnglishAndChineseParticipationIsBoundedAndLanguageNeutral() {
        assertThat(facts("Discussing the quiet garden beside the river.").reason())
                .isNull();
        assertThat(facts("我们一起探索山间的小路并分享沿途发现的美丽风景。").reason()).isNull();
        assertThat(facts("Ｔｈｅ quiet garden has many interesting flowers.").reason())
                .isNull();
        for (String value : List.of(
                "Hi",
                "好的",
                "thank you very much",
                "你好你好你好你好你好你好",
                "abcdefghijklabcdefghijkl",
                "aaaaaaaaaaaaaaaaaaaaaaaaa",
                "123456789012345678901"))
            assertThat(facts(value).reason()).as(value).isEqualTo("CONTENT");
        assertThat(policy.prepare("A sufficiently varied conversation about the ocean.", "ok", key)
                        .reason())
                .isEqualTo("CONTENT");
    }

    @Test
    void normalizedPunctuationCaseDigitsAndIgnorableChangesAreExactDuplicates() {
        var original = facts("Exploring an ancient castle in the mountains today.");
        var changed = facts("EXPLORING\u200b an ANCIENT castle, in the mountains today!!! 123");
        assertThat(changed.fingerprint()).isEqualTo(original.fingerprint());
        assertThat(policy.repeated(
                        changed,
                        List.of(new ConversationProgressionPolicy.Prior(original.fingerprint(), original.shingles()))))
                .isTrue();
        assertThat(original.shingles()).hasSizeLessThanOrEqualTo(64);
        assertThat(original.fingerprint()).doesNotContain("castle");
    }

    @Test
    void obviousNearDuplicatesAreRejectedWithoutEquatingDifferentTopics() {
        // A fixture above the shingle cap can cross the similarity threshold
        // depending on which keyed hashes are retained. Exercise complete sets
        // across fixed keys instead of accidentally relying on the all-zero key.
        for (int index = 0; index < 128; index++) {
            byte[] variedKey = new byte[32];
            variedKey[31] = (byte) index;
            var first = policy.prepare(
                    "We explore the ancient castle and describe its calm courtyard.", assistant, variedKey);
            var second = policy.prepare(
                    "We explore the ancient castle and describe its calm courtyards.", assistant, variedKey);
            assertThat(first.shingles()).hasSizeLessThan(ConversationProgressionPolicy.SHINGLE_LIMIT);
            assertThat(second.shingles()).hasSizeLessThan(ConversationProgressionPolicy.SHINGLE_LIMIT);
            assertThat(second.fingerprint()).isNotEqualTo(first.fingerprint());
            var prior = List.of(new ConversationProgressionPolicy.Prior(first.fingerprint(), first.shingles()));
            assertThat(policy.repeated(second, prior))
                    .as("near duplicate, key %s", index)
                    .isTrue();
            var different = policy.prepare(
                    "Baking fragrant bread requires patience and careful attention to the oven temperature.",
                    assistant,
                    variedKey);
            assertThat(policy.repeated(different, prior))
                    .as("different topic, key %s", index)
                    .isFalse();
        }
    }

    @Test
    void fingerprintsAreKeyedAndLongInputsHaveBoundedDerivedStorage() {
        byte[] other = new byte[32];
        other[0] = 1;
        var value = "The northern coastline shelters remarkable wildflowers beneath enormous cliffs.";
        assertThat(policy.prepare(value, assistant, other).fingerprint())
                .isNotEqualTo(facts(value).fingerprint());
        var longText = facts(value.repeat(200));
        assertThat(longText.shingles()).hasSizeLessThanOrEqualTo(64);
        assertThat(facts(value.repeat(200) + "a superficial suffix").fingerprint())
                .isEqualTo(longText.fingerprint());
    }

    @Test
    void scoringUsesEarlyTrustThenPairsAndExactCooldownBoundary() {
        var f = facts("Painting a colorful landscape brings attention to changing shadows.");
        assertThat(policy.decide(f, List.of(), now, null, 0, 0))
                .isEqualTo(new ConversationProgressionPolicy.Decision("CREDITED", true, 1, 1));
        assertThat(policy.decide(f, List.of(), now.plusSeconds(60), now, 1, 1).trust())
                .isEqualTo(1);
        assertThat(policy.decide(f, List.of(), now.plusSeconds(59), now, 1, 1).reason())
                .isEqualTo("COOLDOWN");
        assertThat(policy.decide(f, List.of(), now.minusSeconds(1), now, 1, 1).reason())
                .isEqualTo("CLOCK_ORDER");
    }

    @Test
    void trustGrowsEveryCreditEarlyThenEveryOtherCredit() {
        assertThat(java.util.stream.LongStream.rangeClosed(1, 20).map(ConversationProgressionPolicy::trustFor))
                .containsOnly(1L);
        assertThat(java.util.stream.LongStream.rangeClosed(21, 26).map(ConversationProgressionPolicy::trustFor))
                .containsExactly(0L, 1L, 0L, 1L, 0L, 1L);
        var f = facts("Observing constellations reveals patterns across the dark evening sky.");
        assertThat(policy.decide(f, List.of(), now, null, 0, 20).trust()).isZero();
        assertThat(policy.decide(f, List.of(), now, null, 0, 21).trust()).isEqualTo(1);
    }

    @Test
    void stagePacingMatchesTheDesignedCurve() {
        // Credits needed until both scores reach each stage minimum (see CharacterState.promotionMinimum).
        assertThat(creditsToReach(10, 5)).isEqualTo(10);
        assertThat(creditsToReach(35, 25)).isEqualTo(35);
        assertThat(creditsToReach(70, 60)).isEqualTo(100);
    }

    private static int creditsToReach(int familiarity, int trust) {
        int f = 0, t = 0, credits = 0;
        while (f < familiarity || t < trust) {
            credits++;
            f++;
            t += ConversationProgressionPolicy.trustFor(credits);
        }
        return credits;
    }

    @Test
    void rollingBudgetRejectsWithoutDeferringOrBankingReward() {
        var f = facts("Observing constellations reveals patterns across the dark evening sky.");
        assertThat(policy.decide(f, List.of(), now, null, 20, 20).credited()).isFalse();
        assertThat(policy.decide(f, List.of(), now, null, 20, 20).reason()).isEqualTo("ROLLING_LIMIT");
        assertThat(policy.decide(f, List.of(), now, null, 19, 19).trust()).isEqualTo(1);
        assertThat(policy.decide(f, List.of(), now, null, 0, 0).familiarity()).isEqualTo(1);
    }
}
