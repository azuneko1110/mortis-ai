package com.mortisai.portrait;

import com.mortisai.characterstate.CharacterState.Mood;
import com.mortisai.common.exception.InvalidReferenceException;
import jakarta.validation.constraints.NotNull;
import java.time.Instant;
import java.util.*;
import java.util.stream.Stream;

public final class Portraits {
    private Portraits() {}

    public static final int MAX_UPLOAD = 5 * 1024 * 1024, MAX_STORED = 16 * 1024 * 1024, MAX_DIMENSION = 4096;

    public static List<String> slots() {
        return Stream.concat(Stream.of("DEFAULT"), Arrays.stream(Mood.values()).map(Enum::name))
                .toList();
    }

    public static String slot(String value) {
        if (!slots().contains(value)) throw new InvalidReferenceException("Unsupported portrait expression.");
        return value;
    }

    public record Settings(@NotNull Boolean expressionVariantsEnabled) {}

    public record Metadata(
            UUID id,
            UUID characterId,
            String expression,
            String originalFilename,
            String contentType,
            int fileSize,
            int width,
            int height,
            Instant createdAt,
            Instant updatedAt) {}

    public record ObjectRow(Metadata metadata, String storageKey) {}

    public record View(boolean expressionVariantsEnabled, List<Metadata> portraits, String selectedExpression) {}

    public record Image(byte[] bytes, int width, int height, byte[] avatar) {}

    public record Changed() {}

    public record CleanupResult(int removed, int pending) {}
}
