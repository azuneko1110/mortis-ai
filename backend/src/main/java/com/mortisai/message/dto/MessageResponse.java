package com.mortisai.message.dto;

import com.mortisai.message.Message;
import com.mortisai.message.MessageRole;
import java.time.Instant;
import java.util.UUID;

public record MessageResponse(UUID id, UUID conversationId, MessageRole role, String content, Instant createdAt) {
    public static MessageResponse from(Message message) {
        return new MessageResponse(message.getId(), message.getConversationId(), message.getRole(),
                message.getContent(), message.getCreatedAt());
    }
}
