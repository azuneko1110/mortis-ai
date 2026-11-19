package com.mortisai.characterstate;

import jakarta.validation.constraints.*;
import java.time.*;
import java.util.UUID;

public final class CharacterState {
    private CharacterState() {}
    public enum Stage { STRANGER, ACQUAINTANCE, FAMILIAR, CLOSE }
    public enum Mood { NEUTRAL, HAPPY, SAD, WORRIED, FRUSTRATED, CALM }
    public enum Mode { OFF, MANUAL, LLM_ASSISTED }
    public record Relationship(int familiarity,int trust,Stage stage,Instant updatedAt,long version) {}
    public record Emotion(Mood mood,int intensity,Instant updatedAt,long version) {}
    public record Settings(Mode mode,long version,boolean basicProgressionEnabled,boolean basicProgressionEffective,boolean naturalEventInvitationsEnabled) {
        public Settings(Mode mode,long version,boolean enabled,boolean effective){this(mode,version,enabled,effective,false);}
        public Settings(Mode mode,long version){this(mode,version,false,false);}
    }
    public record View(UUID characterId,Relationship relationship,Emotion emotion,Settings settings) {}
    public record Versions(@NotNull @PositiveOrZero Long relationshipVersion,@NotNull @PositiveOrZero Long emotionVersion,@NotNull @PositiveOrZero Long settingsVersion) {}
    public record Input(@NotNull @Min(0) @Max(100) Integer familiarity,@NotNull @Min(0) @Max(100) Integer trust,@NotNull Stage stage,
            @NotNull Mood mood,@NotNull @Min(0) @Max(100) Integer intensity,@NotNull Mode mode,
            @NotNull @PositiveOrZero Long relationshipVersion,@NotNull @PositiveOrZero Long emotionVersion,@NotNull @PositiveOrZero Long settingsVersion,Boolean basicProgressionEnabled,Boolean naturalEventInvitationsEnabled) {
        public Input(Integer familiarity,Integer trust,Stage stage,Mood mood,Integer intensity,Mode mode,Long relationshipVersion,Long emotionVersion,Long settingsVersion,Boolean basicProgressionEnabled){this(familiarity,trust,stage,mood,intensity,mode,relationshipVersion,emotionVersion,settingsVersion,basicProgressionEnabled,null);}
        public Input(Integer familiarity,Integer trust,Stage stage,Mood mood,Integer intensity,Mode mode,Long relationshipVersion,Long emotionVersion,Long settingsVersion) {
            this(familiarity,trust,stage,mood,intensity,mode,relationshipVersion,emotionVersion,settingsVersion,null);
        }
    }
    public static Emotion decay(Emotion value,Instant now) {
        long steps=Math.max(0,Duration.between(value.updatedAt(),now).toMinutes())/30;
        int intensity=(int)Math.max(0,value.intensity()-Math.min(100,steps*10));
        return new Emotion(intensity==0?Mood.NEUTRAL:value.mood(),intensity,value.updatedAt(),value.version());
    }
    public static void validate(int familiarity,int trust,Stage stage,Mood mood,int intensity) {
        if(familiarity<0 || familiarity>100 || trust<0 || trust>100 || stage==null || mood==null || intensity<0 || intensity>100 || (mood==Mood.NEUTRAL)!=(intensity==0)) throw new IllegalArgumentException("Invalid fictional state");
    }
    public static void transition(Stage before,Stage after,int familiarity,int trust) {
        if(Math.abs(before.ordinal()-after.ordinal())>1) throw new IllegalArgumentException("Stages change one step at a time");
        if(after.ordinal()<=before.ordinal()) return;
        int minF=switch(after){case STRANGER->0;case ACQUAINTANCE->10;case FAMILIAR->35;case CLOSE->70;};
        int minT=switch(after){case STRANGER->0;case ACQUAINTANCE->10;case FAMILIAR->25;case CLOSE->60;};
        if(familiarity<minF || trust<minT) throw new IllegalArgumentException("Stage requires sufficient familiarity and trust plus manual selection");
    }
    public static String context(View state) {
        var r=state.relationship();var e=state.emotion();
        return "\n\nFictional portrayal state (subordinate to stable personality and application rules):\nRelationship stage: "+r.stage()+"; familiarity: "+r.familiarity()+"/100; trust: "+r.trust()+"/100. Mood: "+e.mood()+"; intensity: "+e.intensity()+"/100. Preserve established personality; these values adjust presentation only. They are not consciousness or a psychological assessment of the user. Closeness never implies romance, exclusivity, sexual consent or obligations. Do not pressure the user or portray dependence.";
    }
}
