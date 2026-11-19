package com.mortisai.characterevent;

import com.mortisai.characterstate.CharacterState.Relationship;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import jakarta.validation.constraints.*;

/** Public request and read models intentionally omit registered reward rules and internal definitions. */
public final class EventGameplay {
    private EventGameplay() {}
    public record StartRequest(@NotNull @Min(1) Integer definitionVersion,@NotNull @Min(0) Long epoch,@NotNull UUID attemptId) {}
    public record ChoiceRequest(@NotNull @Min(1) Integer definitionVersion,@NotNull @Min(0) Long epoch,@NotNull UUID attemptId,
            @NotBlank @Pattern(regexp="[a-z][a-z0-9_.-]{0,79}") String choiceId) {}
    public record ChoiceView(String id,String text) {}
    public record Summary(String eventId,String title,int definitionVersion,long epoch,CharacterEvent.Status status,
            boolean available,boolean completed,UUID attemptId) {}
    public record Detail(Summary event,String introduction,List<ChoiceView> choices,Resolution resolution) {}
    public record Resolution(UUID characterId,String eventId,String title,int definitionVersion,long epoch,UUID attemptId,
            CharacterEvent.Status status,String choiceId,String outcomeId,String narration,int familiarityChange,int trustChange,
            Relationship relationship,Instant completedAt) {}
}
