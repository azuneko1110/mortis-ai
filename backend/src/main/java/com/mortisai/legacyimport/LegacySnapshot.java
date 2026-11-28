package com.mortisai.legacyimport;

import com.mortisai.character.ExampleDialogue;
import com.mortisai.message.MessageRole;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.time.Instant;
import java.util.List;

public record LegacySnapshot(
        @NotNull @Min(1) @Max(1) Integer version,
        @NotNull @Size(max = 100) List<@NotNull @Valid LegacyCharacter> characters,
        @NotNull @Size(max = 500) List<@NotNull @Valid LegacyConversation> conversations,
        @NotNull @Size(max = 5000) List<@NotNull @Valid LegacyMessage> messages) {
    public record LegacyCharacter(
            @NotBlank @Size(max = 128) String id,
            @NotBlank @Size(max = 80) String name,
            @NotNull @Size(max = 500) String description,
            @Pattern(regexp = "sparkles|moon|flower|leaf") String avatar,
            @NotNull @Size(max = 2000) String personality,
            @NotNull @Size(max = 4000) String systemPrompt,
            @NotNull Instant createdAt,
            @NotNull Instant updatedAt,

            @com.fasterxml.jackson.annotation.JsonInclude(com.fasterxml.jackson.annotation.JsonInclude.Include.NON_NULL)
            @Size(max = 10)
            List<@NotNull @Valid ExampleDialogue> exampleDialogues) {
        public LegacyCharacter(
                String id,
                String name,
                String description,
                String avatar,
                String personality,
                String systemPrompt,
                Instant createdAt,
                Instant updatedAt) {
            this(id, name, description, avatar, personality, systemPrompt, createdAt, updatedAt, null);
        }
    }

    public record LegacyConversation(
            @NotBlank @Size(max = 128) String id,
            @NotBlank @Size(max = 160) String title,
            @Size(max = 128) String characterId,
            @NotNull Instant createdAt,
            @NotNull Instant updatedAt) {}

    public record LegacyMessage(
            @NotBlank @Size(max = 128) String id,
            @NotBlank @Size(max = 128) String conversationId,
            @NotNull MessageRole role,
            @NotBlank @Size(max = 16000) String content,
            @NotNull Instant createdAt) {}
}
