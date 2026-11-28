package com.mortisai.progression;

import static org.mockito.Mockito.*;

import java.util.UUID;
import org.junit.jupiter.api.Test;

class ConversationProgressionWorkerTest {
    @Test
    void pollingIsBoundedAndDefaultSettingsNeverEnableCharacters() {
        var store = mock(ConversationProgressionStore.class);
        var work = new ConversationProgressionStore.Work(
                UUID.randomUUID(), UUID.randomUUID(), UUID.randomUUID(), UUID.randomUUID());
        when(store.claimNext()).thenReturn(work);
        try (var unused = new Scope(new ConversationProgressionWorker(store, false))) {
            unused.worker.start();
            verifyNoInteractions(store);
            unused.worker.tick();
            verify(store, times(ConversationProgressionPolicy.WORKER_BATCH)).process(work);
            verify(store).purgeExpiredFingerprints();
        }
    }

    @Test
    void infrastructureFailuresUseDurableRetryInsteadOfAnImmediateBusyLoop() {
        var store = mock(ConversationProgressionStore.class);
        var work = new ConversationProgressionStore.Work(
                UUID.randomUUID(), UUID.randomUUID(), UUID.randomUUID(), UUID.randomUUID());
        when(store.claimNext()).thenReturn(work, null);
        doThrow(new IllegalStateException("private content must never be logged"))
                .when(store)
                .process(work);
        try (var unused = new Scope(new ConversationProgressionWorker(store, false))) {
            unused.worker.tick();
            verify(store).process(work);
            verify(store).retry(work);
        }
    }

    @Test
    void anUnavailableDatabaseStopsThisPollAndLeavesRecoveryForTheNextTick() {
        var store = mock(ConversationProgressionStore.class);
        when(store.claimNext()).thenThrow(new IllegalStateException());
        try (var unused = new Scope(new ConversationProgressionWorker(store, false))) {
            unused.worker.tick();
            verify(store, times(1)).claimNext();
            verifyNoMoreInteractions(store);
        }
    }

    private record Scope(ConversationProgressionWorker worker) implements AutoCloseable {
        public void close() {
            worker.close();
        }
    }
}
