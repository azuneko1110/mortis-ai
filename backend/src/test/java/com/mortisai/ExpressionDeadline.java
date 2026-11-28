package com.mortisai;

import com.mortisai.generation.*;
import java.time.Duration;
import java.util.concurrent.*;
import java.util.function.Consumer;

/** Foreground evaluation waits for one supervised call, including the entire SSE body and observer callbacks. */
final class ExpressionDeadline implements LlmProvider {
    private final LlmProvider delegate;
    private final Duration deadline, cleanup;
    private volatile boolean cleanupComplete = true;

    ExpressionDeadline(LlmProvider delegate, Duration deadline, Duration cleanup) {
        if (deadline.isNegative() || deadline.isZero() || cleanup.isNegative() || cleanup.isZero())
            throw new IllegalArgumentException("Positive deadline and cleanup bounds required");
        this.delegate = delegate;
        this.deadline = deadline;
        this.cleanup = cleanup;
    }

    @Override
    public int timeoutSeconds() {
        return delegate.timeoutSeconds();
    }

    @Override
    public void checkConfiguration() {
        delegate.checkConfiguration();
    }

    boolean cleanupComplete() {
        return cleanupComplete;
    }

    @Override
    public String generate(
            ConversationContextBuilder.Context context, Cancellation cancellation, Consumer<String> delta) {
        if (cancellation.isCancelled() || Thread.currentThread().isInterrupted())
            throw new GenerationFailure("cancelled");
        var stopped = new CountDownLatch(1);
        var task = new FutureTask<>(() -> {
            if (cancellation.isCancelled() || Thread.currentThread().isInterrupted())
                throw new GenerationFailure("cancelled");
            return delegate.generate(context, cancellation, delta);
        });
        var worker = Thread.ofVirtual().name("expression-evaluation-call").unstarted(() -> {
            try {
                task.run();
            } finally {
                stopped.countDown();
            }
        });
        cleanupComplete = true;
        worker.start();
        try {
            return task.get(deadline.toNanos(), TimeUnit.NANOSECONDS);
        } catch (TimeoutException error) {
            cancel(task, worker, stopped, cancellation);
            throw new GenerationFailure("timeout");
        } catch (InterruptedException error) {
            try {
                cancel(task, worker, stopped, cancellation);
            } finally {
                Thread.currentThread().interrupt();
            }
            throw new GenerationFailure("cancelled");
        } catch (ExecutionException error) {
            if (error.getCause() instanceof RuntimeException runtime) throw runtime;
            if (error.getCause() instanceof Error fatal) throw fatal;
            throw new GenerationFailure("unexpected");
        }
    }

    private void cancel(FutureTask<?> task, Thread worker, CountDownLatch stopped, Cancellation cancellation) {
        long end = System.nanoTime() + cleanup.toNanos();
        // Interrupt unblocks the JDK InputStream; cancellation also closes the registered body/future.
        task.cancel(true);
        worker.interrupt();
        var hooksDone = new CountDownLatch(1);
        var hookFailed = new java.util.concurrent.atomic.AtomicBoolean();
        Thread.ofVirtual().name("expression-evaluation-cancel").start(() -> {
            try {
                cancellation.cancel();
            } catch (RuntimeException ignored) {
                hookFailed.set(true); /* Never retain hook exception text. */
            } finally {
                hooksDone.countDown();
            }
        });
        boolean interrupted = false;
        try {
            while (System.nanoTime() < end && (stopped.getCount() != 0 || hooksDone.getCount() != 0)) {
                try {
                    if (stopped.getCount() != 0)
                        stopped.await(Math.max(1, end - System.nanoTime()), TimeUnit.NANOSECONDS);
                    if (hooksDone.getCount() != 0)
                        hooksDone.await(Math.max(1, end - System.nanoTime()), TimeUnit.NANOSECONDS);
                } catch (InterruptedException ignored) {
                    interrupted = true;
                }
            }
            cleanupComplete = stopped.getCount() == 0 && hooksDone.getCount() == 0 && !hookFailed.get();
        } finally {
            if (interrupted) Thread.currentThread().interrupt();
        }
    }
}
