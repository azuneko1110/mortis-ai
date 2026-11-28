package com.mortisai.generation;

import java.util.HashMap;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicBoolean;

/** Counts running streams against {@link GenerationLimits}, globally and per user. */
final class GenerationPermits {
    private final GenerationLimits limits;
    private final Map<UUID, Integer> perUser = new HashMap<>();
    private int total;

    GenerationPermits(GenerationLimits limits) {
        this.limits = limits;
    }

    /** Claims one slot for {@code user}, or throws {@link GenerationCapacityExceeded}. */
    synchronized Permit acquire(UUID user) {
        int mine = perUser.getOrDefault(user, 0);
        if (total >= limits.maxConcurrent || mine >= limits.maxPerUser)
            throw new GenerationCapacityExceeded(limits.retryAfterSeconds);
        total++;
        perUser.put(user, mine + 1);
        return new Permit(user);
    }

    synchronized int total() {
        return total;
    }

    synchronized int held(UUID user) {
        return perUser.getOrDefault(user, 0);
    }

    private synchronized void release(UUID user) {
        total--;
        perUser.computeIfPresent(user, (key, count) -> count > 1 ? count - 1 : null);
    }

    /** One claimed slot; releasing it more than once has no further effect. */
    final class Permit implements AutoCloseable {
        private final UUID user;
        private final AtomicBoolean released = new AtomicBoolean();

        private Permit(UUID user) {
            this.user = user;
        }

        @Override
        public void close() {
            if (released.compareAndSet(false, true)) release(user);
        }
    }
}
