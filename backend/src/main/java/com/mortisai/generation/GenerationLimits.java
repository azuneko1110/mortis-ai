package com.mortisai.generation;

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/**
 * Concurrency limits for streamed chat generation.
 *
 * <p>Streams wait on the provider without holding a database connection, so these bound provider
 * cost and fairness rather than threads: each stream runs on a virtual thread.
 */
@Component
public class GenerationLimits {
    /** Streams allowed at once across all users. */
    public final int maxConcurrent;
    /** Streams one user may run at once (across their conversations). */
    public final int maxPerUser;
    /** Streams all guests together may run at once, so they never take every slot from members. */
    public final int maxGuests;
    /** Hint returned in {@code Retry-After} when a limit rejects a new stream. */
    public final int retryAfterSeconds;

    public GenerationLimits(int maxConcurrent, int maxPerUser, int retryAfterSeconds) {
        this(maxConcurrent, maxPerUser, retryAfterSeconds, 8);
    }

    @Autowired
    public GenerationLimits(
            @Value("${mortis.generation.max-concurrent:16}") int maxConcurrent,
            @Value("${mortis.generation.max-per-user:2}") int maxPerUser,
            @Value("${mortis.generation.retry-after-seconds:5}") int retryAfterSeconds,
            @Value("${mortis.guest.max-concurrent:8}") int maxGuests) {
        this.maxConcurrent = Math.clamp(maxConcurrent, 1, 256);
        this.maxPerUser = Math.clamp(maxPerUser, 1, this.maxConcurrent);
        this.maxGuests = Math.clamp(maxGuests, 1, this.maxConcurrent);
        this.retryAfterSeconds = Math.clamp(retryAfterSeconds, 1, 60);
    }
}
