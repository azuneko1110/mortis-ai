package com.mortisai.characterstate;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

import com.mortisai.generation.LlmProvider;
import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.Test;

@org.junit.jupiter.api.extension.ExtendWith(com.mortisai.security.UnitIdentity.class)
class StateEvaluationWorkerTest {
    @Test
    void providerFailureIsRecordedWithoutEscapingToChat() throws Exception {
        var store = mock(StateEvaluationStore.class);
        var evaluator = mock(CharacterStateEvaluator.class);
        var provider = mock(LlmProvider.class);
        UUID character = UUID.randomUUID(), id = UUID.randomUUID();
        var failed = new CountDownLatch(1);
        when(provider.timeoutSeconds()).thenReturn(5);
        when(store.prepare(character, id)).thenReturn(new StateEvaluationStore.Job(id, "queued"));
        when(store.get(character, id)).thenReturn(new StateEvaluationStore.Job(id, "queued"));
        when(store.start(character, id)).thenReturn(new StateEvaluationStore.Batch(null, "persona", List.of()));
        when(evaluator.evaluate(any(), anyString(), anyList(), any()))
                .thenThrow(new IllegalStateException("private content"));
        doAnswer(call -> {
                    failed.countDown();
                    return null;
                })
                .when(store)
                .fail(id);
        var worker = new StateEvaluationWorker(
                store, evaluator, provider, org.mockito.Mockito.mock(com.mortisai.security.AccountSessions.class));
        try {
            assertThatCode(() -> worker.submit(character, id)).doesNotThrowAnyException();
            assertThat(failed.await(3, TimeUnit.SECONDS)).isTrue();
            verify(store, never()).complete(any(), any(), any());
        } finally {
            worker.close();
        }
    }

    @Test
    void staleOrPreviouslyClaimedWorkDoesNotInvokeTheProvider() throws Exception {
        var store = mock(StateEvaluationStore.class);
        var evaluator = mock(CharacterStateEvaluator.class);
        var provider = mock(LlmProvider.class);
        UUID character = UUID.randomUUID(), id = UUID.randomUUID();
        var started = new CountDownLatch(1);
        when(store.prepare(character, id)).thenReturn(new StateEvaluationStore.Job(id, "queued"));
        when(store.get(character, id)).thenReturn(new StateEvaluationStore.Job(id, "queued"));
        when(store.start(character, id)).thenAnswer(call -> {
            started.countDown();
            return null;
        });
        var worker = new StateEvaluationWorker(
                store, evaluator, provider, org.mockito.Mockito.mock(com.mortisai.security.AccountSessions.class));
        try {
            worker.submit(character, id);
            assertThat(started.await(3, TimeUnit.SECONDS)).isTrue();
            verifyNoInteractions(evaluator);
            verify(store, never()).fail(id);
        } finally {
            worker.close();
        }
    }

    @Test
    void oneSlowEvaluationDoesNotHoldUpAnotherCharacter() throws Exception {
        var store = mock(StateEvaluationStore.class);
        var evaluator = mock(CharacterStateEvaluator.class);
        var provider = mock(LlmProvider.class);
        UUID slow = UUID.randomUUID(), quick = UUID.randomUUID();
        var entered = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        var completed = new CountDownLatch(1);
        when(provider.timeoutSeconds()).thenReturn(5);
        when(store.prepare(any(), any()))
                .thenAnswer(call -> new StateEvaluationStore.Job(call.getArgument(1), "queued"));
        when(store.start(eq(slow), any())).thenReturn(new StateEvaluationStore.Batch(null, "slow", List.of()));
        when(store.start(eq(quick), any())).thenReturn(new StateEvaluationStore.Batch(null, "quick", List.of()));
        when(evaluator.evaluate(any(), eq("slow"), anyList(), any())).thenAnswer(call -> {
            entered.countDown();
            release.await(5, TimeUnit.SECONDS);
            return null;
        });
        doAnswer(call -> {
                    completed.countDown();
                    return null;
                })
                .when(store)
                .complete(eq(quick), any(), any());
        var worker = new StateEvaluationWorker(
                store, evaluator, provider, org.mockito.Mockito.mock(com.mortisai.security.AccountSessions.class));
        try {
            worker.submit(slow, UUID.randomUUID());
            assertThat(entered.await(3, TimeUnit.SECONDS)).isTrue();
            worker.submit(quick, UUID.randomUUID());
            assertThat(completed.await(3, TimeUnit.SECONDS)).isTrue();
        } finally {
            release.countDown();
            worker.close();
        }
    }
}
