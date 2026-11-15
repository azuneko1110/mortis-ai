package com.mortisai.character.dto;

import com.mortisai.character.InitiativeLevel;
import com.mortisai.character.ExpressionStyle;
import com.mortisai.character.ResponseLength;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;

public record CharacterRequest(
        @NotBlank @Size(max = 80) String name,
        @Size(max = 500) String description,
        @Pattern(regexp = "sparkles|moon|flower|leaf", message = "must be a supported avatar preset") String avatar,
        @Size(max = 2000) String personality,
        @Size(max = 4000) String systemPrompt, InitiativeLevel initiative,
        ExpressionStyle expressionStyle, ResponseLength responseLength, Boolean internalMonologueEnabled) {
    public CharacterRequest(String name, String description, String avatar, String personality, String systemPrompt, InitiativeLevel initiative) {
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
