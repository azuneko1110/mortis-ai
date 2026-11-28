package com.mortisai.message.dto;

import com.mortisai.message.MessageRole;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;

public record MessageRequest(
        @NotNull MessageRole role,
        @NotBlank @Size(max = 16000) String content) {
    public MessageRequest {
        content = content == null ? null : content.strip();
    }
}
