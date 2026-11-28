package com.mortisai.summary;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

import com.mortisai.generation.*;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.Test;

@org.junit.jupiter.api.extension.ExtendWith(com.mortisai.security.UnitIdentity.class)
class SummaryServiceTest {
    @Test
    void providerFailureLeavesThePreviousSummaryUntouched() throws Exception {
        var store = mock(ConversationSummaryStore.class);
        var provider = mock(LlmProvider.class);
        UUID conversation = UUID.randomUUID(), id = UUID.randomUUID();
        var failed = new CountDownLatch(1);
        when(store.prepare(conversation, id)).thenReturn(new ConversationSummaryStore.Job(id, "queued"));
        when(store.job(conversation, id)).thenReturn(new ConversationSummaryStore.Job(id, "queued"));
        var view = new ConversationSummaryStore.View(
                conversation,
                "valid old",
                2,
                4,
                1,
                ConversationSummaryStore.Mode.MANUAL,
                "AI",
                Instant.EPOCH,
                4,
                9,
                4,
                2500);
        when(store.start(conversation, id)).thenReturn(new ConversationSummaryStore.Batch(view, List.of()));
        when(store.input(any(), anyList())).thenReturn("{}");
        when(provider.timeoutSeconds()).thenReturn(5);
        when(provider.extract(any(), any(), anyMap())).thenThrow(new GenerationFailure("rateLimited"));
        doAnswer(call -> {
                    failed.countDown();
                    return null;
                })
                .when(store)
                .fail(id);
        var service = new ConversationSummaryService(
                store,
                provider,
                new SummarySettings(
                        new LlmSettings("", "test", "https://api.openai.com/v1", 5, 20, 16000, 1024), 9, 4, 2500),
                org.mockito.Mockito.mock(com.mortisai.security.AccountSessions.class));
        try {
            assertThatCode(() -> service.submit(conversation, id)).doesNotThrowAnyException();
            assertThat(failed.await(3, TimeUnit.SECONDS)).isTrue();
            verify(store, never()).complete(any(), any(), anyString());
        } finally {
            service.close();
        }
    }

    @Test
    void duplicateOrStaleWorkNeverCallsTheProvider() throws Exception {
        var store = mock(ConversationSummaryStore.class);
        var provider = mock(LlmProvider.class);
        UUID conversation = UUID.randomUUID(), id = UUID.randomUUID();
        var started = new CountDownLatch(1);
        when(store.prepare(conversation, id)).thenReturn(new ConversationSummaryStore.Job(id, "queued"));
        when(store.job(conversation, id)).thenReturn(new ConversationSummaryStore.Job(id, "queued"));
        when(store.start(conversation, id)).thenAnswer(call -> {
            started.countDown();
            return null;
        });
        var service = new ConversationSummaryService(
                store,
                provider,
                new SummarySettings(
                        new LlmSettings("", "test", "https://api.openai.com/v1", 5, 20, 16000, 1024), 9, 4, 2500),
                org.mockito.Mockito.mock(com.mortisai.security.AccountSessions.class));
        try {
            service.submit(conversation, id);
            assertThat(started.await(3, TimeUnit.SECONDS)).isTrue();
            verifyNoInteractions(provider);
            verify(store, never()).fail(id);
        } finally {
            service.close();
        }
    }
}
