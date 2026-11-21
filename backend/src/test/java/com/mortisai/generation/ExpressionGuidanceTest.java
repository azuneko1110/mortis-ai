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
        assertThat(guidance).hasSizeLessThan(3200).contains("style="+style,"length="+length,"application constraints, stable personality", "current user requests/boundaries", "relationship/emotion and initiative", "[[mortis-expression:v1]]", "concise or dialogue-only", "No nesting", "No HTML");
        assertThat(guidance).contains("mandatory application constraint for every new character reply", "independent of style or length", "followed by a newline (LF)",
                "[dialogue]text[/dialogue]", "[action]text[/action]", "[narration]text[/narration]", "Close every opened segment", "no prose outside segments",
                "Use dialogue segments even for dialogue-only replies", "Never use plain text, standalone asterisk narration or bare segment labels as alternative output formats",
                "examples as tone/content, not an alternative output syntax", "at most 2048 UTF-16 units", "Put speech in dialogue, physical actions in action, and descriptive scene prose in narration");
        assertThat(guidance).doesNotContain("For structured presentation", "Plain text is also valid", "For plain-text roleplay", "*narration/actions*");
        assertThat(guidance).contains("Response length controls overall detail, not whether narration exists", "Personality takes priority over verbosity", "Simple replies may remain short", "narration is not mandatory in every reply");
        assertThat(enriched.input().stream().filter(t -> t.content().contains("Character expression:"))).hasSize(1);
        if(monologue) assertThat(guidance).contains("monologue=ON","authored fictional character monologue","never private model reasoning","[thought]fictional text[/thought]");
        else assertThat(guidance).contains("monologue=OFF","Omit thought segments").doesNotContain("[thought]");
        switch(style) {
            case DIALOGUE -> assertThat(guidance).contains("Prioritize natural spoken dialogue", "narration only when it adds relevant context").doesNotContain("Mix spoken dialogue", "Favor coherent scene-grounded descriptive narration");
            case ROLEPLAY -> assertThat(guidance).contains("Mix spoken dialogue", "concise, scene-grounded physical actions", "Avoid repetitive gestures", "formulaic action-dialogue-action", "do not control the user's actions").doesNotContain("Favor coherent scene-grounded descriptive narration");
            case LIGHT_NOVEL -> assertThat(guidance).contains("Favor coherent scene-grounded descriptive narration", "environment, atmosphere and interactions", "more narrative reading experience than ROLEPLAY", "do not fabricate major plot developments", "or internal thoughts").doesNotContain("Mix spoken dialogue");
        }
        switch(length) {
            case SHORT -> assertThat(guidance).contains("Keep overall detail brief");
            case MEDIUM -> assertThat(guidance).contains("Use moderate overall detail");
            case DETAILED -> assertThat(guidance).contains("Allow more relevant detail", "without repetitive filler or a rigid word count");
        }
    }
}
