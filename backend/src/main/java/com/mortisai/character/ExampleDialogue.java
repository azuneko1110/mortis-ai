package com.mortisai.character;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;

/** Untrusted character configuration, never persisted conversation messages. */
public record ExampleDialogue(
        @NotBlank @Size(max = 1000) @Pattern(regexp = "[^\\x00]*")
        String user,

        @NotBlank @Size(max = 1000) @Pattern(regexp = "[^\\x00]*")
        String assistant) {
    public ExampleDialogue {
        user = user == null ? null : user.strip();
        assistant = assistant == null ? null : assistant.strip();
    }
}
