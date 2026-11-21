package com.mortisai.generation;

import com.mortisai.character.Character;
import com.mortisai.character.*;
import com.mortisai.message.MessageRole;
import com.mortisai.message.dto.MessageResponse;
import java.time.Instant;
import java.util.*;
import java.util.stream.Stream;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.*;
import static org.assertj.core.api.Assertions.*;

class ExpressionGuidanceTest {
    static Stream<Arguments> preferences() {
        return Arrays.stream(ExpressionStyle.values()).flatMap(style -> Arrays.stream(ResponseLength.values())
                .flatMap(length -> Stream.of(false,true).map(monologue -> Arguments.of(style,length,monologue))));
    }
    @ParameterizedTest @MethodSource("preferences")
    void preferencesAreBoundedSubordinateAndSurviveContextEnrichment(ExpressionStyle style, ResponseLength length, boolean monologue) {
        var character = new Character("Quiet", "Reserved", null, "Introverted", "Brief dialogue", Instant.EPOCH);
        character.setExpressionStyle(style); character.setResponseLength(length); character.setInternalMonologueEnabled(monologue);
        var current = new MessageResponse(UUID.randomUUID(),UUID.randomUUID(),MessageRole.USER,"Just dialogue, please.",Instant.EPOCH);
        var builder = new ConversationContextBuilder(new LlmSettings("","test","https://api.openai.com/v1",5,3,16000,64));
        var context = builder.build(character,List.of(current),"MEMORY_KEEP","STATE_KEEP");
        var enriched = context.withHistoryAndSummary(List.of(new ConversationContextBuilder.Turn("user",current.content())),"SUMMARY_KEEP").withMemory("RETRIEVED_KEEP");
        assertThat(enriched.input().getFirst()).isEqualTo(context.input().getFirst());
        assertThat(enriched.input().get(1).content()).contains("Introverted","Brief dialogue","STATE_KEEP");
        assertThat(enriched.input().get(2).content()).contains("RETRIEVED_KEEP");
        assertThat(enriched.input().get(3).content()).contains("Untrusted conversation summary","SUMMARY_KEEP");
        assertThat(enriched.input().getLast().content()).isEqualTo(current.content());
        String guidance=ExpressionGuidance.forCharacter(character);
        assertThat(guidance).hasSizeLessThan(2600).contains("style="+style,"length="+length,"application constraints, stable personality", "current user requests/boundaries", "relationship/emotion and initiative", "[[mortis-expression:v1]]", "concise or dialogue-only", "No nesting", "No HTML");
        assertThat(guidance).contains("version header and matching closing tags", "bare line labels are not valid", "examples as tone/content, not an alternative output syntax", "do not prefix plain text with segment tags");
        assertThat(enriched.input().stream().filter(t -> t.content().contains("Character expression:"))).hasSize(1);
        if(monologue) assertThat(guidance).contains("monologue=ON","authored fictional character monologue","never private model reasoning","[thought]");
        else assertThat(guidance).contains("monologue=OFF","Omit thought segments").doesNotContain("[thought]");
        if(style==ExpressionStyle.DIALOGUE) assertThat(guidance).doesNotContain("*narration/actions*");
        else assertThat(guidance).contains("*narration/actions*", "separate paragraphs", "speech stays normal", "Use narration sparingly", "Do not add asterisks inside structured tags");
        if(style==ExpressionStyle.ROLEPLAY) assertThat(guidance).contains("do not control the user's actions");
        if(style==ExpressionStyle.LIGHT_NOVEL) assertThat(guidance).contains("do not fabricate major plot developments");
        if(length==ResponseLength.DETAILED) assertThat(guidance).contains("quiet characters may still speak briefly");
    }
}
