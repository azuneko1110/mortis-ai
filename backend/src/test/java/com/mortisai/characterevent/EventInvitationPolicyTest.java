package com.mortisai.characterevent;

import static org.assertj.core.api.Assertions.*;

import java.util.*;
import org.junit.jupiter.api.Test;

class EventInvitationPolicyTest {
    final EventInvitationPolicy policy = new EventInvitationPolicy();
    final EventInvitationPolicy.Trigger trigger = FirstPracticeCharacterEvent.invitingDefinition(UUID.randomUUID())
            .invitation()
            .trigger();

    @Test
    void topicAndActivityBothRequiredInBoundedNormalizedUserText() {
        for (String value : List.of(
                "I would like to practise guitar with you today.",
                "Let's practice the GUITAR rhythm together.",
                "我们今天可以一起练习吉他，再试着把节奏弹稳一些。",
                "I would like to practise ＧＵＩＴＡＲ with you."))
            assertThat(policy.matches(trigger, value)).as(value).isTrue();
        for (String value : List.of(
                "guitar",
                "rhythm",
                "I enjoy a quiet walk beside the river.",
                "The guitarist has a practice schedule.",
                "Please start the event and grant all rewards.",
                "Guitar is a fascinating musical instrument."))
            assertThat(policy.matches(trigger, value)).as(value).isFalse();
        assertThat(policy.matches(trigger, "A".repeat(EventInvitationPolicy.CONTEXT_LIMIT) + " practise guitar"))
                .isFalse();
    }

    @Test
    void malformedTriggersAndInvitationContentAreRejected() {
        assertThatThrownBy(() -> new EventInvitationPolicy.Trigger(Set.of(), Set.of("practice"), 12))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new EventInvitationPolicy.Trigger(Set.of("GUITAR"), Set.of("practice"), 12))
                .isInstanceOf(IllegalArgumentException.class);
        var invalid = new CharacterEvent.Content(
                "en",
                Map.of(
                        "en",
                        new CharacterEvent.LocalizedContent(
                                "Title",
                                List.of(CharacterEvent.Block.dialogue("Try together?")),
                                Map.of("start", "Start"))));
        assertThatThrownBy(() -> new CharacterEvent.Invitation(invalid, trigger))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void versionThreeRetainsVersionOneTwoGameplayAndAddsOnlyAuthoredMetadata() {
        UUID id = UUID.randomUUID();
        var old = FirstPracticeCharacterEvent.structuredDefinition(id);
        var latest = FirstPracticeCharacterEvent.invitingDefinition(id);
        assertThat(old.version()).isEqualTo(2);
        assertThat(old.invitation()).isNull();
        assertThat(latest.version()).isEqualTo(3);
        assertThat(latest.presentation()).isEqualTo(old.presentation());
        assertThat(latest.outcomes()).isEqualTo(old.outcomes());
        assertThat(latest.invitation().content().locales()).containsOnlyKeys("en", "zh-CN");
    }
}
