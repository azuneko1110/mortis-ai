package com.mortisai.conversation.dto;

import com.mortisai.conversation.Conversation;
import java.time.Instant;
import java.util.UUID;

public record ConversationResponse(UUID id, String title, UUID characterId, Instant createdAt, Instant updatedAt) {
    public static ConversationResponse from(Conversation conversation) {
        return new ConversationResponse(
                conversation.getId(),
                conversation.getTitle(),
                conversation.getCharacterId(),
                conversation.getCreatedAt(),
                conversation.getUpdatedAt());
    }
}
