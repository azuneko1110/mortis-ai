package com.mortisai.conversation.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

public record UpdateConversationRequest(
        @NotBlank @Size(max = 160) String title) {
    public UpdateConversationRequest {
        title = title == null ? null : title.strip();
    }
}
