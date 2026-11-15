package com.mortisai.character.dto;

import com.mortisai.character.Character;
import java.time.Instant;
import java.util.UUID;

public record CharacterResponse(UUID id, String name, String description, String avatar, String personality,
                                String systemPrompt, com.mortisai.character.InitiativeLevel initiative, Instant createdAt, Instant updatedAt) {
    public static CharacterResponse from(Character character) {
        return new CharacterResponse(character.getId(), character.getName(), character.getDescription(),
                character.getAvatar(), character.getPersonality(), character.getSystemPrompt(),
                character.getInitiative(), character.getCreatedAt(), character.getUpdatedAt());
    }
}
