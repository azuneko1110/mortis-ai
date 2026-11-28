package com.mortisai.lore;

import com.fasterxml.jackson.annotation.JsonCreator;
import jakarta.validation.constraints.*;
import java.time.Instant;
import java.util.*;

public final class Lore {
    private Lore() {}

    public enum Category {
        CHARACTER,
        LOCATION,
        EVENT,
        ORGANIZATION,
        OTHER;

        @JsonCreator
        public static Category parse(String value) {
            return value == null ? null : valueOf(value);
        }
    }

    public enum Canon {
        CANON,
        HEADCANON,
        ALTERNATE_UNIVERSE;

        @JsonCreator
        public static Canon parse(String value) {
            return value == null ? null : valueOf(value);
        }
    }

    public enum Mode {
        KEYWORD,
        ALWAYS;

        @JsonCreator
        public static Mode parse(String value) {
            return value == null ? null : valueOf(value);
        }
    }

    public record Input(
            @NotBlank @Size(max = 120) String name,
            @NotBlank @Size(max = 8000) String content,
            @Size(max = 20) List<@NotBlank @Size(max = 100) String> keywords,
            Category category,
            Canon canonType,
            Mode activationMode,
            @Min(0) @Max(100) Integer priority,
            Boolean enabled,
            @PositiveOrZero Long version) {}

    public record Entry(
            UUID id,
            UUID characterId,
            String name,
            String content,
            List<String> keywords,
            Category category,
            Canon canonType,
            Mode activationMode,
            int priority,
            boolean enabled,
            Instant createdAt,
            Instant updatedAt,
            long version) {}

    public record PreviewInput(@NotBlank @Size(max = 16000) String message) {}

    public record Activation(UUID id, String name, String reason, int priority, int characters, String exclusion) {}

    public record Selection(String json, int used, int budget, List<Activation> included, List<Activation> excluded) {}
}
