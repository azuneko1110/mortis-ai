package com.mortisai.lore;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

import com.mortisai.character.Character;
import com.mortisai.generation.*;
import com.mortisai.message.*;
import com.mortisai.message.dto.MessageResponse;
import java.time.Instant;
import java.util.*;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

class LoreContextTest {
    final LoreService service = mock(LoreService.class);
    final LlmSettings settings = new LlmSettings("", "test", "https://api.openai.com/v1", 5, 20, 16000, 64);
    final LoreContextBuilder lore =
            new LoreContextBuilder(service, new LoreMatcher(JsonMapper.builder().build()), settings);
    final UUID c = UUID.randomUUID();
    final ConversationContextBuilder builder = new ConversationContextBuilder(settings);

    MessageResponse message(String text) {
        return new MessageResponse(UUID.randomUUID(), UUID.randomUUID(), MessageRole.USER, text, Instant.EPOCH);
    }

    @Test
    void finalInjectionPreservesInstructionsStateMemorySummaryAndCurrentMessage() {
        var persona = new Character("Quiet", "Reserved", null, "Introverted", "Brief answers", Instant.EPOCH);
        var entry = LoreMatcherTest.entry(1, "band", 50, Lore.Mode.KEYWORD, "A fictional band");
        when(service.list(c)).thenReturn(List.of(entry));
        var base = builder.build(persona, List.of(message("band")), "MEMORY", "STATE")
                .withHistoryAndSummary(List.of(new ConversationContextBuilder.Turn("user", "band")), "SUMMARY")
                .withMemory("RETRIEVED");
        var enriched = lore.enrich(c, "band", base, new Cancellation());
        assertThat(enriched.input().getFirst().content())
                .startsWith(base.input().getFirst().content())
                .endsWith(ConversationContextBuilder.LORE_RULES);
        assertThat(enriched.input().get(1)).isEqualTo(base.input().get(1));
        assertThat(enriched.input().get(2).content()).contains("RETRIEVED");
        assertThat(enriched.input().get(3).role()).isEqualTo("user");
        assertThat(enriched.input().get(3).content()).contains("fictional Lorebook", "A fictional band");
        assertThat(enriched.input().get(4).content()).contains("SUMMARY");
        assertThat(enriched.input().getLast().content()).isEqualTo("band");
        assertThat(enriched.historyCharacters()).isEqualTo(4);
    }

    @Test
    void loreUsesOnlyHistoryHeadroomAndDoesNotEvictOrRaiseTheExistingBudget() {
        when(service.list(c)).thenReturn(List.of(LoreMatcherTest.entry(1, "", 50, Lore.Mode.ALWAYS, "Background")));
        var full = builder.build(null, List.of(message("x".repeat(16000))));
        assertThat(lore.enrich(c, "Anything", full, new Cancellation())).isSameAs(full);
        var base = builder.build(null, List.of(message("x".repeat(15000))));
        var enriched = lore.enrich(c, "Anything", base, new Cancellation());
        assertThat(enriched.input().getLast()).isEqualTo(base.input().getLast());
        assertThat(enriched.input().get(2).content().length()
                        + ConversationContextBuilder.LORE_RULES.length()
                        + base.historyCharacters())
                .isLessThanOrEqualTo(settings.contextCharacters);
    }

    @Test
    void noActivationFromSummaryPersonaMemoryOrOtherLore() {
        when(service.list(c))
                .thenReturn(List.of(LoreMatcherTest.entry(1, "band", 50, Lore.Mode.KEYWORD, "Background")));
        var base = builder.build(
                        new Character("band", "band", null, "band", "band", Instant.EPOCH),
                        List.of(message("Other topic")),
                        "band")
                .withSummary("band");
        assertThat(lore.enrich(c, "Other topic", base, new Cancellation())).isSameAs(base);
    }

    @Test
    void missingLoreAndCancellationUseExactFallbackAndGenericDoesNotReadLore() {
        var base = builder.build(null, List.of(message("Current")));
        when(service.list(c)).thenThrow(new IllegalStateException("Private database detail"));
        assertThat(lore.enrich(c, "Current", base, new Cancellation())).isSameAs(base);
        reset(service);
        var cancelled = new Cancellation();
        cancelled.cancel();
        assertThat(lore.enrich(c, "Current", base, cancelled)).isSameAs(base);
        assertThat(lore.enrich(null, "Current", base, new Cancellation())).isSameAs(base);
        verifyNoInteractions(service);
    }
}
