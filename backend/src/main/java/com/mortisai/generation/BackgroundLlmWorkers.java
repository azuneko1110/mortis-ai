package com.mortisai.generation;

import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;

/**
 * Threads for optional model work that follows a reply. Each kind of work has its own small pool, so one slow provider
 * call does not hold up every other user. A full queue rejects, and the caller records the job as failed.
 */
public final class BackgroundLlmWorkers {
    /** Tasks hold no database connection while they wait for the provider. */
    public static final int THREADS = 3;

    public static final int QUEUE = 32;

    private BackgroundLlmWorkers() {}

    public static ThreadPoolExecutor create(String name) {
        return new ThreadPoolExecutor(
                THREADS,
                THREADS,
                0,
                TimeUnit.SECONDS,
                new ArrayBlockingQueue<>(QUEUE),
                Thread.ofPlatform().name(name + "-", 0).factory());
    }
}
