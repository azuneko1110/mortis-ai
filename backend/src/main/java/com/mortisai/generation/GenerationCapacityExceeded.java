package com.mortisai.generation;

/**
 * A new stream was refused because a global or per-user concurrency limit is full.
 *
 * <p>Keeps the client-facing {@code busy} code but is answered with 429 and {@code Retry-After},
 * unlike a conversation that is already generating (409).
 */
public class GenerationCapacityExceeded extends GenerationFailure {
    private final int retryAfterSeconds;

    public GenerationCapacityExceeded(int retryAfterSeconds) {
        super("busy");
        this.retryAfterSeconds = retryAfterSeconds;
    }

    public int retryAfterSeconds() {
        return retryAfterSeconds;
    }
}
