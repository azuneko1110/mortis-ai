package com.mortisai.characterstate;

import static com.mortisai.characterstate.CharacterState.*;
import java.time.*;
import java.util.*;
import org.junit.jupiter.api.Test;
import static org.assertj.core.api.Assertions.*;

class CharacterStateTest {
    @Test void valuesAndNeutralIntensityAreStrictlyBounded(){
        assertThatCode(()->validate(100,0,Stage.CLOSE,Mood.CALM,100)).doesNotThrowAnyException();
        for(Runnable invalid:List.<Runnable>of(()->validate(-1,0,Stage.STRANGER,Mood.NEUTRAL,0),()->validate(0,101,Stage.STRANGER,Mood.NEUTRAL,0),()->validate(0,0,Stage.STRANGER,Mood.NEUTRAL,1),()->validate(0,0,Stage.STRANGER,Mood.HAPPY,0),()->validate(0,0,null,Mood.NEUTRAL,0)))assertThatThrownBy(invalid::run).isInstanceOf(IllegalArgumentException.class);
    }
    @Test void stagesRequireExplicitAdjacentPromotionAndThresholdsButCanBeReversed(){
        assertThatCode(()->transition(Stage.STRANGER,Stage.STRANGER,100,100)).doesNotThrowAnyException();
        assertThatThrownBy(()->transition(Stage.STRANGER,Stage.CLOSE,100,100)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(()->transition(Stage.STRANGER,Stage.ACQUAINTANCE,9,10)).isInstanceOf(IllegalArgumentException.class);
        assertThatCode(()->transition(Stage.STRANGER,Stage.ACQUAINTANCE,10,10)).doesNotThrowAnyException();
        assertThatCode(()->transition(Stage.CLOSE,Stage.FAMILIAR,0,0)).doesNotThrowAnyException();
    }
    @Test void moodDecaysOnReadsWithoutMutationAndHandlesFutureTimestamps(){
        var at=Instant.parse("2026-11-14T00:00:00Z");var emotion=new Emotion(Mood.HAPPY,25,at,7);
        assertThat(decay(emotion,at.plusSeconds(1799)).intensity()).isEqualTo(25);assertThat(decay(emotion,at.plusSeconds(1800)).intensity()).isEqualTo(15);
        assertThat(decay(emotion,at.plusSeconds(5400))).isEqualTo(new Emotion(Mood.NEUTRAL,0,at,7));assertThat(emotion.intensity()).isEqualTo(25);assertThat(decay(emotion,at.minusSeconds(600))).isEqualTo(emotion);
    }
    @Test void contextIsBoundedTypedAndSubordinateToPersonality(){
        var view=new View(UUID.randomUUID(),new Relationship(100,100,Stage.CLOSE,Instant.EPOCH,1),new Emotion(Mood.HAPPY,100,Instant.EPOCH,1),new Settings(Mode.MANUAL,1));
        String context=CharacterState.context(view);assertThat(context.length()).isLessThan(900);assertThat(context).contains("CLOSE","HAPPY","subordinate to stable personality","never implies romance","not consciousness");
        var character=new com.mortisai.character.Character("Stable persona","Quiet","moon","Reserved","Use Chinese",Instant.now());
        var builder=new com.mortisai.generation.ConversationContextBuilder(new com.mortisai.generation.LlmSettings("","test","https://api.openai.com/v1",5,20,32000,1024));
        var built=builder.build(character,List.of(),"[]",context);assertThat(built.input().get(1).content()).contains("Reserved","Use Chinese","Fictional portrayal state");assertThat(built.memoryIndex()).isEqualTo(2);assertThat(built.withMemory("[{\"content\":\"memory\"}]").input().get(1)).isEqualTo(built.input().get(1));
        assertThat(builder.build(null,List.of(),null,context).input().get(1).content()).doesNotContain("Fictional portrayal state");
    }
}
