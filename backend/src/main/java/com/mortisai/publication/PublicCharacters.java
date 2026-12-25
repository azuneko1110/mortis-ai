package com.mortisai.publication;

import com.mortisai.character.*;
import com.mortisai.lore.Lore;
import java.time.Instant;
import java.util.*;

/** What everyone sees of a published character. Never add owner ids, emails, filenames or relationship data. */
public final class PublicCharacters {
    private PublicCharacters() {}

    /** {@code portraitId} is the version of the default portrait, if there is one. */
    public record Card(
            UUID id,
            String name,
            String description,
            String avatar,
            String author,
            boolean mine,
            Instant publishedAt,
            UUID portraitId) {}

    public record Page(List<Card> items, String nextCursor) {}

    /** The caller's conversation with their own copy of a public character. */
    public record Chat(UUID characterId, UUID conversationId) {}

    public record Portrait(UUID id, String expression) {}

    public record LoreEntry(
            UUID id,
            String name,
            String content,
            List<String> keywords,
            Lore.Category category,
            Lore.Canon canonType,
            Lore.Mode activationMode,
            int priority) {}

    public record Detail(
            UUID id,
            String name,
            String description,
            String avatar,
            String personality,
            String systemPrompt,
            List<ExampleDialogue> exampleDialogues,
            InitiativeLevel initiative,
            ExpressionStyle expressionStyle,
            ResponseLength responseLength,
            boolean internalMonologueEnabled,
            String author,
            boolean mine,
            Instant publishedAt,
            List<Portrait> portraits,
            List<LoreEntry> lore) {}
}
