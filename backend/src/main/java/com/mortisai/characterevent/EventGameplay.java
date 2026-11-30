package com.mortisai.characterevent;

import com.mortisai.characterevent.CharacterEvent.Content;
import com.mortisai.characterstate.CharacterState.Relationship;
import jakarta.validation.constraints.*;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/** Public request and read models intentionally omit registered reward rules and internal definitions. */
public final class EventGameplay {
    private EventGameplay() {}

    public record StartRequest(
            @NotNull @Min(1) Integer definitionVersion,
            @NotNull @Min(0) Long epoch,
            @NotNull UUID attemptId,

            /** UI language for a newly stored scene; ignored when the attempt already has one. */
            @Pattern(regexp = "en|zh-CN") String language) {
        public StartRequest(Integer definitionVersion, Long epoch, UUID attemptId) {
            this(definitionVersion, epoch, attemptId, null);
        }
    }

    public record ChoiceRequest(
            @NotNull @Min(1) Integer definitionVersion,
            @NotNull @Min(0) Long epoch,
            @NotNull UUID attemptId,

            @NotBlank @Pattern(regexp = "[a-z][a-z0-9_.-]{0,79}")
            String choiceId) {}

    public record ChoiceView(String id, String text) {}

    public record Summary(
            String eventId,
            String title,
            int definitionVersion,
            long epoch,
            CharacterEvent.Status status,
            boolean available,
            boolean completed,
            UUID attemptId,

            @com.fasterxml.jackson.annotation.JsonInclude(
                    com.fasterxml.jackson.annotation.JsonInclude.Include.NON_EMPTY)
            Map<String, String> titles) {
        public Summary(
                String eventId,
                String title,
                int definitionVersion,
                long epoch,
                CharacterEvent.Status status,
                boolean available,
                boolean completed,
                UUID attemptId) {
            this(eventId, title, definitionVersion, epoch, status, available, completed, attemptId, Map.of());
        }
    }

    public record Detail(
            Summary event,
            String introduction,
            List<ChoiceView> choices,
            Resolution resolution,

            @com.fasterxml.jackson.annotation.JsonInclude(com.fasterxml.jackson.annotation.JsonInclude.Include.NON_NULL)
            Content content) {
        public Detail(Summary event, String introduction, List<ChoiceView> choices, Resolution resolution) {
            this(event, introduction, choices, resolution, null);
        }
    }

    public record Resolution(
            UUID characterId,
            String eventId,
            String title,
            int definitionVersion,
            long epoch,
            UUID attemptId,
            CharacterEvent.Status status,
            String choiceId,
            String outcomeId,
            String narration,
            int familiarityChange,
            int trustChange,
            Relationship relationship,
            Instant completedAt,

            @com.fasterxml.jackson.annotation.JsonInclude(com.fasterxml.jackson.annotation.JsonInclude.Include.NON_NULL)
            Content content) {
        public Resolution(
                UUID characterId,
                String eventId,
                String title,
                int definitionVersion,
                long epoch,
                UUID attemptId,
                CharacterEvent.Status status,
                String choiceId,
                String outcomeId,
                String narration,
                int familiarityChange,
                int trustChange,
                Relationship relationship,
                Instant completedAt) {
            this(
                    characterId,
                    eventId,
                    title,
                    definitionVersion,
                    epoch,
                    attemptId,
                    status,
                    choiceId,
                    outcomeId,
                    narration,
                    familiarityChange,
                    trustChange,
                    relationship,
                    completedAt,
                    null);
        }
    }
}
