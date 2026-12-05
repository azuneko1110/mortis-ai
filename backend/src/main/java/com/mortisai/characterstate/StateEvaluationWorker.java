package com.mortisai.characterstate;

import com.mortisai.generation.*;
import jakarta.annotation.PreDestroy;
import java.util.UUID;
import java.util.concurrent.*;
import org.slf4j.*;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Service;

@Service
public class StateEvaluationWorker {
    private final com.mortisai.security.AccountSessions accounts;
    private static final Logger log = LoggerFactory.getLogger(StateEvaluationWorker.class);
    private final StateEvaluationStore store;
    private final CharacterStateEvaluator evaluator;
    private final LlmProvider provider;
    private final ThreadPoolExecutor worker = new ThreadPoolExecutor(
            1,
            1,
            0,
            TimeUnit.SECONDS,
            new ArrayBlockingQueue<>(8),
            Thread.ofPlatform().name("character-state-", 0).factory());
    private final ScheduledThreadPoolExecutor deadlines = new ScheduledThreadPoolExecutor(
            1, Thread.ofPlatform().name("character-state-deadline-", 0).factory());

    public StateEvaluationWorker(
            StateEvaluationStore store,
            CharacterStateEvaluator evaluator,
            LlmProvider provider,
            com.mortisai.security.AccountSessions accounts) {
        this.accounts = accounts;
        this.store = store;
        this.evaluator = evaluator;
        this.provider = provider;
        deadlines.setRemoveOnCancelPolicy(true);
    }

    @EventListener(ApplicationReadyEvent.class)
    public void recover() {
        store.recover();
    }

    public StateEvaluationStore.Job submit(UUID character, UUID id) {
        var job = store.prepare(character, id);
        if ("queued".equals(job.status()))
            try {
                worker.execute(com.mortisai.security.CurrentUser.task(() -> run(character, id)));
            } catch (RejectedExecutionException e) {
                store.fail(id);
            }
        return store.get(character, id);
    }

    /**
     * Starts an evaluation after a completed turn once the conversation's character has three new turns in saved
     * LLM_ASSISTED mode. Best effort: it never affects the reply.
     */
    public void afterTurn(UUID conversation) {
        try {
            store.autoCandidate(conversation).ifPresent(character -> submit(character, UUID.randomUUID()));
        } catch (RuntimeException e) {
            log.debug(
                    "Automatic character state evaluation skipped ({})",
                    e.getClass().getSimpleName());
        }
    }

    private void run(UUID character, UUID id) {
        var cancellation = new Cancellation();
        ScheduledFuture<?> deadline = null;
        try {
            accounts.verify();
            var batch = store.start(character, id);
            if (batch == null) return;
            deadline =
                    deadlines.schedule(cancellation::cancel, Math.min(30, provider.timeoutSeconds()), TimeUnit.SECONDS);
            var proposal = evaluator.evaluate(batch.state(), batch.personality(), batch.turns(), cancellation);
            if (cancellation.isCancelled()) throw new IllegalStateException("State evaluation interrupted");
            accounts.verify();
            store.complete(character, id, proposal);
        } catch (RuntimeException e) {
            log.warn(
                    "Optional character state evaluation failed ({})",
                    e.getClass().getSimpleName());
            try {
                store.fail(id);
            } catch (RuntimeException ignored) {
                log.warn("State evaluation status unavailable");
            }
        } finally {
            if (deadline != null) deadline.cancel(false);
            cancellation.cancel();
        }
    }

    @PreDestroy
    public void close() {
        worker.shutdownNow();
        deadlines.shutdownNow();
    }
}
