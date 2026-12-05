package com.mortisai.summary;

import com.mortisai.generation.*;
import com.mortisai.message.CharacterHistoryText;
import com.mortisai.message.dto.MessageResponse;
import java.util.*;
import org.slf4j.*;
import org.springframework.stereotype.Component;

@Component
public class ConversationSummaryContextBuilder {
    private static final Logger log = LoggerFactory.getLogger(ConversationSummaryContextBuilder.class);
    private final ConversationSummaryStore store;
    private final SummarySettings settings;
    private final LlmSettings llm;

    public ConversationSummaryContextBuilder(
            ConversationSummaryStore store, SummarySettings settings, LlmSettings llm) {
        this.store = store;
        this.settings = settings;
        this.llm = llm;
    }

    public ConversationContextBuilder.Context enrich(
            UUID conversation,
            MessageResponse current,
            ConversationContextBuilder.Context fallback,
            boolean characterChat) {
        store.require(conversation, false);
        try {
            var summary = store.get(conversation);
            if (summary.mode() == ConversationSummaryStore.Mode.OFF
                    || summary.text().isBlank()) return fallback;
            String text = summary.text().substring(0, Math.min(summary.text().length(), settings.maxCharacters));
            if (Character.isHighSurrogate(text.charAt(text.length() - 1))) text = text.substring(0, text.length() - 1);
            var turns = store.turns(conversation, summary.coveredThrough(), Long.MAX_VALUE, settings.recentTurns, true);
            var recent = new ArrayList<ConversationContextBuilder.Turn>();
            int remaining = llm.contextCharacters - current.content().length(), slots = llm.historyLimit - 1;
            for (var turn : turns) {
                if (slots < 2) break;
                String assistant = CharacterHistoryText.forTurn(turn.assistant(), characterChat);
                String user = ConversationContextBuilder.userText(
                        turn.user().content(), turn.user().images().size());
                int length = user.length() + assistant.length();
                if (length > remaining) break;
                remaining -= length;
                slots -= 2;
                recent.addFirst(new ConversationContextBuilder.Turn("assistant", assistant));
                recent.addFirst(new ConversationContextBuilder.Turn("user", user));
            }
            recent.add(new ConversationContextBuilder.Turn("user", current.content()));
            return fallback.withHistoryAndSummary(recent, text);
        } catch (RuntimeException e) {
            log.warn(
                    "Summary context unavailable; retained recent context ({})",
                    e.getClass().getSimpleName());
            return fallback;
        }
    }
}
