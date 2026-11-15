package com.mortisai.character.dto;

import com.mortisai.character.InitiativeLevel;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;

public record CharacterRequest(
        @NotBlank @Size(max = 80) String name,
        @Size(max = 500) String description,
        @Pattern(regexp = "sparkles|moon|flower|leaf", message = "must be a supported avatar preset") String avatar,
        @Size(max = 2000) String personality,
        @Size(max = 4000) String systemPrompt, InitiativeLevel initiative) {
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
