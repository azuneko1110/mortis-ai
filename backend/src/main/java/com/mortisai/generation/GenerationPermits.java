package com.mortisai.generation;

import java.util.HashMap;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicBoolean;

/** Counts running streams against {@link GenerationLimits}, globally, per user and for all guests. */
final class GenerationPermits {
    private final GenerationLimits limits;
    private final Map<UUID, Integer> perUser = new HashMap<>();
    private int total;
    private int guests;

    GenerationPermits(GenerationLimits limits) {
        this.limits = limits;
    }

    /** Claims one slot for {@code user}, or throws {@link GenerationCapacityExceeded}. */
    Permit acquire(UUID user) {
        return acquire(user, false);
    }

    /** As above; a guest runs one stream at a time and shares a smaller pool with all other guests. */
    synchronized Permit acquire(UUID user, boolean guest) {
        int mine = perUser.getOrDefault(user, 0);
        if (total >= limits.maxConcurrent
                || mine >= (guest ? 1 : limits.maxPerUser)
                || (guest && guests >= limits.maxGuests))
            throw new GenerationCapacityExceeded(limits.retryAfterSeconds);
        total++;
        if (guest) guests++;
        perUser.put(user, mine + 1);
        return new Permit(user, guest);
    }

    synchronized int total() {
        return total;
    }

    synchronized int held(UUID user) {
        return perUser.getOrDefault(user, 0);
    }

    private synchronized void release(UUID user, boolean guest) {
        total--;
        if (guest) guests--;
        perUser.computeIfPresent(user, (key, count) -> count > 1 ? count - 1 : null);
    }

    /** One claimed slot; releasing it more than once has no further effect. */
    final class Permit implements AutoCloseable {
        private final UUID user;
        private final boolean guest;
        private final AtomicBoolean released = new AtomicBoolean();

        private Permit(UUID user, boolean guest) {
            this.user = user;
            this.guest = guest;
        }

        @Override
        public void close() {
            if (released.compareAndSet(false, true)) release(user, guest);
        }
    }
}
