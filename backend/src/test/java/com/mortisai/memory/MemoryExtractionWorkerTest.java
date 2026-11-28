package com.mortisai.memory;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

import java.util.UUID;
import java.util.concurrent.*;
import org.junit.jupiter.api.Test;

@org.junit.jupiter.api.extension.ExtendWith(com.mortisai.security.UnitIdentity.class)
class MemoryExtractionWorkerTest {
    @Test
    void backgroundFailureDoesNotEscapeAndFollowingWorkStillRuns() throws Exception {
        var service = mock(MemoryService.class);
        var failed = UUID.randomUUID();
        var next = UUID.randomUUID();
        var done = new CountDownLatch(1);
        doThrow(new IllegalStateException("private data")).when(service).extract(failed);
        doAnswer(call -> {
                    done.countDown();
                    return null;
                })
                .when(service)
                .extract(next);
        var worker = new MemoryExtractionWorker(
                service, org.mockito.Mockito.mock(com.mortisai.security.AccountSessions.class));
        try {
            assertThatCode(() -> worker.submit(failed)).doesNotThrowAnyException();
            worker.submit(next);
            assertThat(done.await(3, TimeUnit.SECONDS)).isTrue();
        } finally {
            worker.close();
        }
    }

    @Test
    void queueSaturationAndShutdownNeverBlockGeneration() throws Exception {
        var service = mock(MemoryService.class);
        var entered = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        doAnswer(call -> {
                    entered.countDown();
                    release.await(3, TimeUnit.SECONDS);
                    return null;
                })
                .when(service)
                .extract(any());
        var worker = new MemoryExtractionWorker(
                service, org.mockito.Mockito.mock(com.mortisai.security.AccountSessions.class));
        try {
            worker.submit(UUID.randomUUID());
            assertThat(entered.await(2, TimeUnit.SECONDS)).isTrue();
            for (int i = 0; i < 20; i++)
                assertThatCode(() -> worker.submit(UUID.randomUUID())).doesNotThrowAnyException();
        } finally {
            release.countDown();
            worker.close();
        }
        assertThatCode(() -> worker.submit(UUID.randomUUID())).doesNotThrowAnyException();
    }
}
