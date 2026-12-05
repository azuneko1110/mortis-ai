package com.mortisai.generation;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

import com.mortisai.conversation.ConversationRepository;
import com.mortisai.lore.LoreContextBuilder;
import com.mortisai.memory.MemoryExtractionWorker;
import com.mortisai.memory.MemoryRetrievalService;
import com.mortisai.message.MessageRole;
import com.mortisai.message.dto.MessageResponse;
import com.mortisai.security.AccountSessions;
import com.mortisai.security.CurrentUser;
import com.mortisai.summary.ConversationSummaryContextBuilder;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

/** The shared heartbeat, driven directly: no Spring context, database or provider. */
class GenerationHeartbeatTest {
    @Test
    void revokedSessionIsCancelledWhileValidSessionGetsAKeepalive() throws Exception {
        try (var fixture = new Fixture()) {
            var valid = fixture.stream();
            var revoked = fixture.stream();
            when(fixture.accounts.stillValid(any())).thenReturn(Set.of(valid.identity));

            fixture.service.heartbeat();

            verify(fixture.store, timeout(2000)).fail(revoked.conversation, revoked.request, true);
            verify(revoked.emitter, timeout(2000)).complete(); // after the error event is sent
            assertThat(revoked.errorCode()).isEqualTo("cancelled");
            verify(valid.emitter, timeout(2000).atLeastOnce()).send(any(SseEmitter.SseEventBuilder.class));
            verify(fixture.store, never()).fail(eq(valid.conversation), any(), anyBoolean());
        }
    }

    @Test
    void oneBatchedCheckCoversEveryStreamingSession() throws Exception {
        try (var fixture = new Fixture()) {
            var streams = List.of(fixture.stream(), fixture.stream(), fixture.stream());
            when(fixture.accounts.stillValid(any()))
                    .thenReturn(Set.of(streams.get(0).identity, streams.get(1).identity, streams.get(2).identity));

            fixture.service.heartbeat();

            @SuppressWarnings("unchecked")
            ArgumentCaptor<Collection<CurrentUser.Identity>> checked = ArgumentCaptor.forClass(Collection.class);
            verify(fixture.accounts, atLeastOnce()).stillValid(checked.capture());
            assertThat(checked.getValue())
                    .containsExactlyInAnyOrder(
                            streams.get(0).identity, streams.get(1).identity, streams.get(2).identity);
            verify(fixture.accounts, never()).verify(any(CurrentUser.Identity.class));
        }
    }

    @Test
    void aClientStuckOnAKeepaliveDoesNotDelayOtherStreams() throws Exception {
        try (var fixture = new Fixture()) {
            var stuck = fixture.stream();
            var healthy = fixture.stream();
            when(fixture.accounts.stillValid(any())).thenReturn(Set.of(stuck.identity, healthy.identity));
            var unblock = new CountDownLatch(1);
            var stuckSends = new java.util.concurrent.atomic.AtomicInteger();
            doAnswer(call -> {
                        stuckSends.incrementAndGet();
                        unblock.await(5, TimeUnit.SECONDS);
                        return null;
                    })
                    .when(stuck.emitter)
                    .send(any(SseEmitter.SseEventBuilder.class));
            try {
                for (int i = 0; i < 3; i++) {
                    fixture.service.heartbeat();
                    verify(healthy.emitter, timeout(2000).atLeast(i + 1)).send(any(SseEmitter.SseEventBuilder.class));
                }
                // The stuck client still has only its first keepalive in flight: no pile-up.
                assertThat(stuckSends).hasValue(1);
                verify(fixture.store, never()).fail(any(), any(), anyBoolean());
            } finally {
                unblock.countDown();
            }
        }
    }

    @Test
    void anUnavailableAuthorizationCheckCancelsStreamsAsVerifyWould() throws Exception {
        try (var fixture = new Fixture()) {
            var stream = fixture.stream();
            when(fixture.accounts.stillValid(any())).thenThrow(new IllegalStateException("database down"));

            fixture.service.heartbeat();

            verify(fixture.store, timeout(2000)).fail(stream.conversation, stream.request, true);
            verify(stream.emitter, timeout(2000)).complete(); // after the error event is sent
            assertThat(stream.errorCode()).isEqualTo("cancelled");
        }
    }

    @Test
    void sessionsOutsideTheProviderPhaseAreNotChecked() throws Exception {
        try (var fixture = new Fixture()) {
            var stream = fixture.stream();
            ReflectionTestUtils.setField(stream.session, "monitored", false);

            fixture.service.heartbeat();

            verify(fixture.accounts, never()).stillValid(any());
            verify(stream.emitter, never()).send(any(SseEmitter.SseEventBuilder.class));
        }
    }

    private static final class Fixture implements AutoCloseable {
        final GenerationStore store = mock(GenerationStore.class);
        final AccountSessions accounts = mock(AccountSessions.class);
        final ChatGenerationService service;

        Fixture() {
            var provider = mock(LlmProvider.class);
            when(provider.timeoutSeconds()).thenReturn(60);
            when(store.key(any(), any())).thenAnswer(call -> call.getArgument(1));
            service = new ChatGenerationService(
                    provider,
                    store,
                    mock(ConversationRepository.class),
                    mock(MemoryExtractionWorker.class),
                    mock(com.mortisai.characterstate.StateEvaluationWorker.class),
                    mock(MemoryRetrievalService.class),
                    mock(ConversationSummaryContextBuilder.class),
                    mock(LoreContextBuilder.class),
                    accounts,
                    new GenerationLimits(16, 2, 5));
        }

        /** Registers a session in the provider phase, as {@code run} would. */
        @SuppressWarnings("unchecked")
        Stream stream() throws Exception {
            var stream = new Stream();
            var constructor = Class.forName(ChatGenerationService.class.getName() + "$Session")
                    .getDeclaredConstructors()[0];
            constructor.setAccessible(true);
            var holder = new Object[1];
            CurrentUser.runAs(stream.identity, () -> {
                try {
                    holder[0] = constructor.newInstance(service, stream.conversation, stream.request);
                } catch (ReflectiveOperationException e) {
                    throw new AssertionError(e);
                }
            });
            stream.session = holder[0];
            ReflectionTestUtils.setField(stream.session, "emitter", stream.emitter);
            ReflectionTestUtils.setField(
                    stream.session,
                    "user",
                    new MessageResponse(
                            UUID.randomUUID(), stream.conversation, MessageRole.USER, "hello", Instant.now()));
            ReflectionTestUtils.setField(stream.session, "monitored", true);
            ((Map<UUID, Object>) ReflectionTestUtils.getField(service, "active"))
                    .put(stream.conversation, stream.session);
            return stream;
        }

        @Override
        public void close() {
            service.close();
        }
    }

    private static final class Stream {
        final UUID conversation = UUID.randomUUID(), request = UUID.randomUUID();
        final CurrentUser.Identity identity =
                new CurrentUser.Identity(UUID.randomUUID(), "MEMBER", 1, "session-" + UUID.randomUUID());
        final SseEmitter emitter = mock(SseEmitter.class);
        Object session;

        /** The {@code code} of the error event this stream received. */
        Object errorCode() throws Exception {
            var events = ArgumentCaptor.forClass(SseEmitter.SseEventBuilder.class);
            verify(emitter, atLeastOnce()).send(events.capture());
            return events.getAllValues().stream()
                    .flatMap(event -> event.build().stream())
                    .map(part -> part.getData())
                    .filter(Map.class::isInstance)
                    .map(data -> ((Map<?, ?>) data).get("code"))
                    .filter(Objects::nonNull)
                    .findFirst()
                    .orElse(null);
        }
    }
}
