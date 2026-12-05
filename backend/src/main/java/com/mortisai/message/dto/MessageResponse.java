package com.mortisai.message.dto;

import com.mortisai.message.Message;
import com.mortisai.message.MessageRole;
import com.mortisai.message.ReplyPresentation;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

public record MessageResponse(
        UUID id,
        UUID conversationId,
        MessageRole role,
        String content,
        Instant createdAt,
        ReplyPresentation presentation,
        List<MessageImage> images) {
    public MessageResponse {
        images = images == null ? List.of() : List.copyOf(images);
    }

    public MessageResponse(
            UUID id,
            UUID conversationId,
            MessageRole role,
            String content,
            Instant createdAt,
            ReplyPresentation presentation) {
        this(id, conversationId, role, content, createdAt, presentation, List.of());
    }

    public MessageResponse(UUID id, UUID conversationId, MessageRole role, String content, Instant createdAt) {
        this(id, conversationId, role, content, createdAt, null);
    }

    public static MessageResponse from(Message message) {
        return new MessageResponse(
                message.getId(),
                message.getConversationId(),
                message.getRole(),
                message.getContent(),
                message.getCreatedAt());
    }

    public MessageResponse present(boolean character, boolean knownGeneric) {
        return role == MessageRole.ASSISTANT
                ? withPresentation(ReplyPresentation.read(content, character, knownGeneric))
                : this;
    }

    public MessageResponse withPresentation(ReplyPresentation view) {
        return new MessageResponse(id, conversationId, role, content, createdAt, view, images);
    }

    public MessageResponse withImages(List<MessageImage> attached) {
        return new MessageResponse(id, conversationId, role, content, createdAt, presentation, attached);
    }
}
