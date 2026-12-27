package com.mortisai.character.dto;

import com.mortisai.character.ExampleDialogue;
import com.mortisai.character.ExpressionStyle;
import com.mortisai.character.InitiativeLevel;
import com.mortisai.character.ResponseLength;
import com.mortisai.characterstate.CharacterState;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;

public record CharacterRequest(
        @NotBlank @Size(max = 80) String name,
        @Size(max = 500) String description,

        @Pattern(regexp = "sparkles|moon|flower|leaf", message = "must be a supported avatar preset")
        String avatar,

        @Size(max = 2000) String personality,
        @Size(max = 4000) String systemPrompt,
        InitiativeLevel initiative,
        ExpressionStyle expressionStyle,
        ResponseLength responseLength,
        Boolean internalMonologueEnabled,

        @Size(max = 10)
        java.util.List<@jakarta.validation.constraints.NotNull @jakarta.validation.Valid ExampleDialogue>
                exampleDialogues,

        java.time.Instant expectedUpdatedAt,
        // Accepted only on creation; an existing character's relationship changes through its state endpoints.
        @jakarta.validation.Valid CharacterState.InitialRelationship initialRelationship) {
    public CharacterRequest(
            String name,
            String description,
            String avatar,
            String personality,
            String systemPrompt,
            InitiativeLevel initiative,
            ExpressionStyle expressionStyle,
            ResponseLength responseLength,
            Boolean internalMonologueEnabled,
            java.util.List<ExampleDialogue> exampleDialogues) {
        this(
                name,
                description,
                avatar,
                personality,
                systemPrompt,
                initiative,
                expressionStyle,
                responseLength,
                internalMonologueEnabled,
                exampleDialogues,
                null,
                null);
    }

    public CharacterRequest(
            String name,
            String description,
            String avatar,
            String personality,
            String systemPrompt,
            InitiativeLevel initiative,
            ExpressionStyle expressionStyle,
            ResponseLength responseLength,
            Boolean internalMonologueEnabled) {
        this(
                name,
                description,
                avatar,
                personality,
                systemPrompt,
                initiative,
                expressionStyle,
                responseLength,
                internalMonologueEnabled,
                null);
    }

    public CharacterRequest(
            String name,
            String description,
            String avatar,
            String personality,
            String systemPrompt,
            InitiativeLevel initiative) {
        this(name, description, avatar, personality, systemPrompt, initiative, null, null, null);
    }

    public CharacterRequest(String name, String description, String avatar, String personality, String systemPrompt) {
        this(name, description, avatar, personality, systemPrompt, null);
    }

    public CharacterRequest {
        name = name == null ? null : name.strip();
        description = description == null ? "" : description.strip();
        avatar = avatar == null || avatar.isBlank() ? null : avatar.strip();
        personality = personality == null ? "" : personality.strip();
        systemPrompt = systemPrompt == null ? "" : systemPrompt.strip();
    }
}
