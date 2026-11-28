package com.mortisai.lore;

import com.mortisai.generation.*;
import java.util.UUID;
import org.slf4j.*;
import org.springframework.stereotype.Component;

@Component
public class LoreContextBuilder {
    private static final Logger log = LoggerFactory.getLogger(LoreContextBuilder.class);
    private final LoreService service;
    private final LoreMatcher matcher;
    private final LlmSettings settings;

    public LoreContextBuilder(LoreService service, LoreMatcher matcher, LlmSettings settings) {
        this.service = service;
        this.matcher = matcher;
        this.settings = settings;
    }

    public Lore.Selection preview(UUID character, String message) {
        return matcher.select(service.list(character), message, settings.contextCharacters - message.length());
    }

    public ConversationContextBuilder.Context enrich(
            UUID character, String message, ConversationContextBuilder.Context fallback, Cancellation cancellation) {
        if (character == null || cancellation.isCancelled()) return fallback;
        service.authorize(character);
        try {
            var selection = matcher.select(
                    service.list(character), message, settings.contextCharacters - fallback.historyCharacters());
            log.debug(
                    "Lore context: included={}, excluded={}, characters={}, budget={}",
                    selection.included().size(),
                    selection.excluded().size(),
                    selection.used(),
                    selection.budget());
            return selection.json() == null ? fallback : fallback.withLore(LoreMatcher.PREFIX + selection.json());
        } catch (RuntimeException error) {
            log.warn(
                    "Lore context unavailable; retained normal context ({})",
                    error.getClass().getSimpleName());
            return fallback;
        }
    }
}
