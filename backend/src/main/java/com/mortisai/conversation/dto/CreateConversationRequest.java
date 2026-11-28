package com.mortisai.conversation.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import java.util.UUID;

public record CreateConversationRequest(
        @NotBlank @Size(max = 160) String title, UUID characterId) {
    public CreateConversationRequest {
        title = title == null ? null : title.strip();
    }
}
