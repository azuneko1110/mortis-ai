package com.mortisai.generation;

import static org.assertj.core.api.Assertions.*;

import com.mortisai.character.Character;
import com.mortisai.character.InitiativeLevel;
import com.mortisai.message.MessageRole;
import com.mortisai.message.dto.MessageResponse;
import java.time.Instant;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;

class InitiativeGuidanceTest {
    private final ConversationContextBuilder builder =
            new ConversationContextBuilder(new LlmSettings("", "test", "https://api.openai.com/v1", 5, 3, 16000, 64));
    private final Character character =
            new Character("Quiet", "Reserved", null, "Introverted; speak briefly", "Use Chinese", Instant.now());

    private MessageResponse message(String text, MessageRole role) {
        return new MessageResponse(UUID.randomUUID(), UUID.randomUUID(), role, text, Instant.now());
    }

    @ParameterizedTest
    @EnumSource(InitiativeLevel.class)
    void eachLevelPreservesPersonalityBoundariesAndRecentMessagesWithoutSummary(InitiativeLevel level) {
        character.setInitiative(level);
        var current = "Don't bring that up again. Just answer my question.";
        var context = builder.build(
                character,
                List.of(message("How was your day?", MessageRole.ASSISTANT), message(current, MessageRole.USER)),
                null,
                "\nSTATE_KEEP");
        assertThat(context.input()).hasSize(4);
        assertThat(context.input().get(1).content())
                .contains("Introverted; speak briefly", "Use Chinese", "STATE_KEEP");
        assertThat(context.input().getFirst().content())
                .contains(
                        "Character initiative (" + level + ")",
                        "Stable personality",
                        "quiet character stays quiet",
                        "never revive rejected topics",
                        "Check recent replies",
                        "Never require a question or fixed reply length",
                        "guilt",
                        "exclusivity",
                        "while inactive");
        assertThat(context.input().getLast().content()).isEqualTo(current);
        assertThat(context.input().get(2).content()).isEqualTo("How was your day?");
        assertThat(InitiativeGuidance.forLevel(level)).hasSizeLessThan(1800);
    }

    @Test
    void levelGuidanceDescribesDifferentOpportunitiesWithoutQuotas() {
        assertThat(InitiativeGuidance.forLevel(InitiativeLevel.LOW))
                .contains("rarely introduce topics", "avoid unsolicited callbacks");
        assertThat(InitiativeGuidance.forLevel(InitiativeLevel.MEDIUM)).contains("Occasionally", "unfinished topic");
        assertThat(InitiativeGuidance.forLevel(InitiativeLevel.HIGH))
                .contains("more readily", "character-appropriate opinions");
    }

    @Test
    void enrichmentKeepsGuidanceExactlyOnceAndPreservesIndependentBudgets() {
        var history = List.of(message("x".repeat(15990), MessageRole.ASSISTANT), message("Current", MessageRole.USER));
        var original = builder.build(character, history, "MEMORY_KEEP", "\nSTATE_KEEP");
        assertThat(original.input().getLast().content()).isEqualTo("Current");
        assertThat(original.input().get(3).content()).hasSize(15990);
        var enriched = original.withHistoryAndSummary(
                        List.of(new ConversationContextBuilder.Turn("user", "Current")), "SUMMARY_KEEP")
                .withMemory("RETRIEVED_KEEP");
        assertThat(enriched.input().getFirst()).isEqualTo(original.input().getFirst());
        assertThat(enriched.input().get(1)).isEqualTo(original.input().get(1));
        assertThat(enriched.input().get(2).content()).contains("RETRIEVED_KEEP");
        assertThat(enriched.input().get(3).content()).contains("Untrusted conversation summary", "SUMMARY_KEEP");
        assertThat(enriched.input().stream().filter(t -> t.content().contains("Character initiative (")))
                .hasSize(1);
        assertThat(enriched.input().getLast().content()).isEqualTo("Current");
    }

    @Test
    void genericChatHasNoCharacterInitiative() {
        assertThat(builder.build(null, List.of()).input().getFirst().content())
                .doesNotContain("Character initiative (");
    }
}
