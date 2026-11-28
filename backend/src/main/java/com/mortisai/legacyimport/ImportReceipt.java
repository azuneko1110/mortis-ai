package com.mortisai.legacyimport;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

public record ImportReceipt(
        String fingerprint,
        Instant importedAt,
        boolean replayed,
        int adjustedTimestamps,
        List<IdMapping> characters,
        List<IdMapping> conversations,
        List<IdMapping> messages) {
    public record IdMapping(String sourceId, UUID id) {}

    public ImportReceipt replay() {
        return new ImportReceipt(
                fingerprint, importedAt, true, adjustedTimestamps, characters, conversations, messages);
    }
}
