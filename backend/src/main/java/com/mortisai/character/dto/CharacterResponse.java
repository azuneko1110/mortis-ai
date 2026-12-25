package com.mortisai.character.dto;

import com.mortisai.character.Character;
import java.time.Instant;
import java.util.UUID;

public record CharacterResponse(
        UUID id,
        String name,
        String description,
        String avatar,
        String personality,
        String systemPrompt,
        com.mortisai.character.InitiativeLevel initiative,
        Instant createdAt,
        Instant updatedAt,
        com.mortisai.character.ExpressionStyle expressionStyle,
        com.mortisai.character.ResponseLength responseLength,
        boolean internalMonologueEnabled,
        java.util.List<com.mortisai.character.ExampleDialogue> exampleDialogues,
        Instant publishedAt,
        String copiedFromAuthor) {
    public CharacterResponse(
            UUID id,
            String name,
            String description,
            String avatar,
            String personality,
            String systemPrompt,
            com.mortisai.character.InitiativeLevel initiative,
            Instant createdAt,
            Instant updatedAt) {
        this(
                id,
                name,
                description,
                avatar,
                personality,
                systemPrompt,
                initiative,
                createdAt,
                updatedAt,
                com.mortisai.character.ExpressionStyle.DIALOGUE,
                com.mortisai.character.ResponseLength.MEDIUM,
                false,
                java.util.List.of(),
                null,
                null);
    }

    public static CharacterResponse from(Character character) {
        return new CharacterResponse(
                character.getId(),
                character.getName(),
                character.getDescription(),
                character.getAvatar(),
                character.getPersonality(),
                character.getSystemPrompt(),
                character.getInitiative(),
                character.getCreatedAt(),
                character.getUpdatedAt(),
                character.getExpressionStyle(),
                character.getResponseLength(),
                character.isInternalMonologueEnabled(),
                character.getExampleDialogues(),
                character.getPublishedAt(),
                character.getCopiedFromAuthor());
    }
}
