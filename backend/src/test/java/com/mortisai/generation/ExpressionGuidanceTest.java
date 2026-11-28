package com.mortisai.generation;

import static org.assertj.core.api.Assertions.*;

import com.mortisai.character.*;
import com.mortisai.character.Character;
import com.mortisai.message.MessageRole;
import com.mortisai.message.dto.MessageResponse;
import java.time.Instant;
import java.util.*;
import java.util.stream.Stream;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.*;

class ExpressionGuidanceTest {
    static Stream<Arguments> preferences() {
        return Arrays.stream(ExpressionStyle.values())
                .flatMap(style -> Arrays.stream(ResponseLength.values())
                        .flatMap(length ->
                                Stream.of(false, true).map(monologue -> Arguments.of(style, length, monologue))));
    }

    @ParameterizedTest
    @MethodSource("preferences")
    void preferencesAreBoundedSubordinateAndSurviveContextEnrichment(
            ExpressionStyle style, ResponseLength length, boolean monologue) {
        var character = new Character("Quiet", "Reserved", null, "Introverted", "Brief dialogue", Instant.EPOCH);
        character.setExpressionStyle(style);
        character.setResponseLength(length);
        character.setInternalMonologueEnabled(monologue);
        var current = new MessageResponse(
                UUID.randomUUID(), UUID.randomUUID(), MessageRole.USER, "Just dialogue, please.", Instant.EPOCH);
        var builder = new ConversationContextBuilder(
                new LlmSettings("", "test", "https://api.openai.com/v1", 5, 3, 16000, 64));
        var context = builder.build(character, List.of(current), "MEMORY_KEEP", "STATE_KEEP");
        var enriched = context.withHistoryAndSummary(
                        List.of(new ConversationContextBuilder.Turn("user", current.content())), "SUMMARY_KEEP")
                .withMemory("RETRIEVED_KEEP");
        assertThat(enriched.input().getFirst()).isEqualTo(context.input().getFirst());
        assertThat(enriched.input().get(1).content()).contains("Introverted", "Brief dialogue", "STATE_KEEP");
        assertThat(enriched.input().get(2).content()).contains("RETRIEVED_KEEP");
        assertThat(enriched.input().get(3).content()).contains("Untrusted conversation summary", "SUMMARY_KEEP");
        assertThat(enriched.input().getLast().content()).isEqualTo(current.content());
        String guidance = ExpressionGuidance.forCharacter(character);
        assertThat(guidance)
                .contains(
                        "style=" + style,
                        "length=" + length,
                        "character's own voice",
                        "user's request and boundaries",
                        "relationship, mood and initiative",
                        "single word",
                        "Dialogue, action or narration can each stand alone",
                        "Character examples guide voice and content");
        assertThat(guidance)
                .containsOnlyOnce("[[mortis-expression:v1]]")
                .contains(
                        "on its own line",
                        "all prose inside flat, matching tag pairs",
                        "[dialogue]spoken words[/dialogue]",
                        "[action]physical action[/action]",
                        "[narration]scene description[/narration]",
                        "only the segments the reply needs");
        assertThat(guidance).doesNotContain("UTF-16", "hallway", "puts down a book");
        assertThat(enriched.input().stream().filter(t -> t.content().contains("Character expression:")))
                .hasSize(1);
        assertThat(guidance).contains("Never include private model reasoning");
        if (monologue)
            assertThat(guidance).contains("monologue=ON", "[thought]fictional thought[/thought]", "optional");
        else
            assertThat(guidance)
                    .contains("monologue=OFF", "Omit fictional thoughts")
                    .doesNotContain("[thought]");
        switch (style) {
            case DIALOGUE -> assertThat(guidance).contains("Favor natural speech");
            case ROLEPLAY -> assertThat(guidance).contains("concise physical action and scene detail");
            case LIGHT_NOVEL -> assertThat(guidance).contains("atmosphere, surroundings and interactions");
        }
        switch (length) {
            case SHORT -> assertThat(guidance).contains("Keep it brief");
            case MEDIUM -> assertThat(guidance).contains("moderate detail");
            case DETAILED -> assertThat(guidance).contains("relevant detail without filler");
        }
    }
}
