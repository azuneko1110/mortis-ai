package com.mortisai.generation;

import static org.assertj.core.api.Assertions.*;

import java.util.ArrayList;
import java.util.UUID;
import java.util.concurrent.*;
import org.junit.jupiter.api.Test;

class GenerationPermitsTest {
    final UUID alice = UUID.randomUUID(), bob = UUID.randomUUID();

    @Test
    void perUserLimitRejectsOnlyThatUserAndCarriesRetryAfter() {
        var permits = new GenerationPermits(new GenerationLimits(16, 2, 7));
        permits.acquire(alice);
        permits.acquire(alice);
        assertThatThrownBy(() -> permits.acquire(alice)).isInstanceOfSatisfying(GenerationCapacityExceeded.class, e -> {
            assertThat(e.code()).isEqualTo("busy");
            assertThat(e.retryAfterSeconds()).isEqualTo(7);
        });
        assertThatCode(() -> permits.acquire(bob)).doesNotThrowAnyException();
        assertThat(permits.total()).isEqualTo(3);
    }

    @Test
    void globalLimitRejectsEveryUserUntilASlotIsReleased() {
        var permits = new GenerationPermits(new GenerationLimits(2, 2, 5));
        var first = permits.acquire(alice);
        permits.acquire(bob);
        assertThatThrownBy(() -> permits.acquire(UUID.randomUUID())).isInstanceOf(GenerationCapacityExceeded.class);
        first.close();
        assertThatCode(() -> permits.acquire(UUID.randomUUID())).doesNotThrowAnyException();
    }

    @Test
    void releasingTwiceFreesOnlyOneSlot() {
        var permits = new GenerationPermits(new GenerationLimits(16, 1, 5));
        var permit = permits.acquire(alice);
        permit.close();
        permit.close();
        assertThat(permits.total()).isZero();
        assertThat(permits.held(alice)).isZero();
        permits.acquire(alice);
        assertThatThrownBy(() -> permits.acquire(alice)).isInstanceOf(GenerationCapacityExceeded.class);
    }

    @Test
    void limitsAreClampedToSafeRanges() {
        var limits = new GenerationLimits(0, 99, 0);
        assertThat(limits.maxConcurrent).isEqualTo(1);
        assertThat(limits.maxPerUser).isEqualTo(1);
        assertThat(limits.retryAfterSeconds).isEqualTo(1);
    }

    @Test
    void concurrentAcquiresNeverExceedTheGlobalLimit() throws Exception {
        var permits = new GenerationPermits(new GenerationLimits(8, 1, 5));
        var granted = new ConcurrentLinkedQueue<GenerationPermits.Permit>();
        var start = new CountDownLatch(1);
        try (var pool = Executors.newVirtualThreadPerTaskExecutor()) {
            var tasks = new ArrayList<Future<?>>();
            for (int i = 0; i < 200; i++)
                tasks.add(pool.submit(() -> {
                    start.await();
                    try {
                        granted.add(permits.acquire(UUID.randomUUID()));
                    } catch (GenerationCapacityExceeded ignored) {
                    }
                    return null;
                }));
            start.countDown();
            for (var task : tasks) task.get(5, TimeUnit.SECONDS);
        }
        assertThat(granted).hasSize(8);
        assertThat(permits.total()).isEqualTo(8);
        granted.forEach(GenerationPermits.Permit::close);
        assertThat(permits.total()).isZero();
    }

    @Test
    void guestsRunOneStreamEachAndNeverTakeEverySlot() {
        var permits = new GenerationPermits(new GenerationLimits(4, 2, 5, 2));
        var guest = UUID.randomUUID();
        var held = permits.acquire(guest, true);
        assertThatThrownBy(() -> permits.acquire(guest, true)).isInstanceOf(GenerationCapacityExceeded.class);
        permits.acquire(UUID.randomUUID(), true);
        assertThatThrownBy(() -> permits.acquire(UUID.randomUUID(), true))
                .isInstanceOf(GenerationCapacityExceeded.class);
        assertThatCode(() -> permits.acquire(alice)).doesNotThrowAnyException();
        held.close();
        assertThatCode(() -> permits.acquire(UUID.randomUUID(), true)).doesNotThrowAnyException();
    }
}
