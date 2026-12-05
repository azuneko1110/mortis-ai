package com.mortisai.generation;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

import com.mortisai.conversation.ConversationRepository;
import com.mortisai.message.MessageRole;
import com.mortisai.message.ReplyPresentationStream;
import com.mortisai.message.dto.MessageResponse;
import com.mortisai.security.CurrentUser;
import java.time.Instant;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.*;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

/** No Spring context, database, provider or sleeps: cancellation hooks force the race. */
class GenerationTerminalTest {
    @Test
    void terminalEventIsPublishedBeforeCancellationCanCompleteEmitter() throws Exception {
        try (var fixture = new Fixture()) {
            fixture.cancellation.onCancel(() -> {
                try {
                    verify(fixture.emitter).send(any(SseEmitter.SseEventBuilder.class));
                } catch (java.io.IOException e) {
                    throw new AssertionError(e);
                }
                fixture.error("cancelled");
                fixture.emitter.complete(); // Provider worker finally after cancellation.
            });
            fixture.stop("timeout");
            fixture.assertError("timeout", false);
        }
    }

    @Test
    void deadlineWinsBeforeReentrantProviderCancellation() throws Exception {
        try (var fixture = new Fixture()) {
            fixture.cancellation.onCancel(() -> fixture.error("cancelled"));
            fixture.stop("timeout");
            fixture.stop("cancelled");
            fixture.assertError("timeout", false);
        }
    }

    @Test
    void deadlineWinsAgainstConcurrentProviderFailureWithoutHoldingSessionLock() throws Exception {
        try (var fixture = new Fixture();
                var executor = Executors.newSingleThreadExecutor()) {
            fixture.cancellation.onCancel(() -> {
                try {
                    executor.submit(() -> fixture.error("cancelled")).get(2, TimeUnit.SECONDS);
                } catch (Exception e) {
                    throw new AssertionError("Cancellation must not hold the session monitor", e);
                }
            });
            fixture.stop("timeout");
            fixture.assertError("timeout", false);
        }
    }

    @Test
    void explicitStopWinsBeforeDeadlineAndLateCompletionCannotPersist() throws Exception {
        try (var fixture = new Fixture()) {
            fixture.stop("cancelled");
            fixture.stop("timeout");
            fixture.assertError("cancelled", true);
            assertThatThrownBy(() -> ReflectionTestUtils.invokeMethod(
                            fixture.session, "complete", "late", new ReplyPresentationStream(false)))
                    .isInstanceOf(GenerationFailure.class);
            verify(fixture.store, never()).complete(any(), any(), any(), any());
        }
    }

    @Test
    void persistedCompletionWinsOverLateStop() throws Exception {
        try (var fixture = new Fixture()) {
            var stream = new ReplyPresentationStream(false);
            var assistant = new MessageResponse(
                    UUID.randomUUID(), fixture.conversation, MessageRole.ASSISTANT, "reply", Instant.now());
            when(fixture.store.complete(fixture.conversation, fixture.request, "reply", stream))
                    .thenReturn(assistant);
            ReflectionTestUtils.invokeMethod(fixture.session, "complete", "reply", stream);
            fixture.stop("timeout");
            fixture.stop("cancelled");
            verify(fixture.store).complete(fixture.conversation, fixture.request, "reply", stream);
            verify(fixture.store, never()).fail(any(), any(), anyBoolean());
            verify(fixture.emitter).send(any(SseEmitter.SseEventBuilder.class));
        }
    }

    private static class Fixture implements AutoCloseable {
        final UUID conversation = UUID.randomUUID(), request = UUID.randomUUID();
        final GenerationStore store = mock(GenerationStore.class);
        final SseEmitter emitter = mock(SseEmitter.class);
        final ChatGenerationService service;
        final Object session;
        final Cancellation cancellation;

        Fixture() throws Exception {
            var provider = mock(LlmProvider.class);
            when(provider.timeoutSeconds()).thenReturn(60);
            when(store.key(conversation, request)).thenReturn(request);
            service = new ChatGenerationService(
                    provider,
                    store,
                    mock(ConversationRepository.class),
                    mock(com.mortisai.memory.MemoryExtractionWorker.class),
                    mock(com.mortisai.characterstate.StateEvaluationWorker.class),
                    mock(com.mortisai.memory.MemoryRetrievalService.class),
                    mock(com.mortisai.summary.ConversationSummaryContextBuilder.class),
                    mock(com.mortisai.lore.LoreContextBuilder.class),
                    mock(com.mortisai.security.AccountSessions.class),
                    new GenerationLimits(16, 2, 5));
            var constructor = Class.forName(ChatGenerationService.class.getName() + "$Session")
                    .getDeclaredConstructors()[0];
            constructor.setAccessible(true);
            var holder = new Object[1];
            CurrentUser.runAs(new CurrentUser.Identity(UUID.randomUUID(), "MEMBER", 1, "unit-fixture"), () -> {
                try {
                    holder[0] = constructor.newInstance(service, conversation, request);
                } catch (ReflectiveOperationException e) {
                    throw new AssertionError(e);
                }
            });
            session = holder[0];
            ReflectionTestUtils.setField(session, "emitter", emitter);
            ReflectionTestUtils.setField(
                    session,
                    "user",
                    new MessageResponse(UUID.randomUUID(), conversation, MessageRole.USER, "hello", Instant.now()));
            cancellation = (Cancellation) ReflectionTestUtils.getField(session, "cancellation");
        }

        void stop(String reason) {
            ReflectionTestUtils.invokeMethod(session, "stop", reason);
        }

        void error(String reason) {
            ReflectionTestUtils.invokeMethod(session, "error", reason);
        }

        void assertError(String reason, boolean cancelled) throws Exception {
            var event = ArgumentCaptor.forClass(SseEmitter.SseEventBuilder.class);
            verify(emitter).send(event.capture());
            assertThat(event.getValue().build().stream()
                            .map(part -> part.getData())
                            .filter(Map.class::isInstance)
                            .map(Map.class::cast)
                            .map(data -> data.get("code"))
                            .toList())
                    .containsExactly(reason);
            verify(store).fail(conversation, request, cancelled);
        }

        @Override
        public void close() {
            service.close();
        }
    }
}
