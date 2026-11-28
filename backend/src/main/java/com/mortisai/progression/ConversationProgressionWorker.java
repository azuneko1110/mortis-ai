package com.mortisai.progression;

import static com.mortisai.progression.ConversationProgressionPolicy.*;

import jakarta.annotation.PreDestroy;
import java.util.concurrent.*;
import org.slf4j.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Component;

/** Bounded polling of a durable queue. No provider/evaluator dependency or saved user principal. */
@Component
public class ConversationProgressionWorker {
    private static final Logger log = LoggerFactory.getLogger(ConversationProgressionWorker.class);
    private final ConversationProgressionStore store;
    private final boolean enabled;
    private final ScheduledExecutorService worker = Executors.newSingleThreadScheduledExecutor(
            Thread.ofPlatform().name("basic-progression-", 0).factory());

    public ConversationProgressionWorker(
            ConversationProgressionStore store, @Value("${mortis.progression.worker.enabled:true}") boolean enabled) {
        this.store = store;
        this.enabled = enabled;
    }

    @EventListener(ApplicationReadyEvent.class)
    public void start() {
        if (enabled) worker.scheduleWithFixedDelay(this::tick, POLL.toMillis(), POLL.toMillis(), TimeUnit.MILLISECONDS);
    }

    public void tick() {
        try {
            for (int i = 0; i < WORKER_BATCH; i++) {
                var work = store.claimNext();
                if (work == null) break;
                try {
                    store.process(work);
                } catch (RuntimeException error) {
                    log.warn(
                            "Basic progression processing failed ({})",
                            error.getClass().getSimpleName());
                    try {
                        store.retry(work);
                    } catch (RuntimeException unavailable) {
                        log.warn(
                                "Basic progression retry deferred to lease recovery ({})",
                                unavailable.getClass().getSimpleName());
                    }
                }
            }
            store.purgeExpiredFingerprints();
        } catch (RuntimeException unavailable) {
            log.warn(
                    "Basic progression polling unavailable ({})",
                    unavailable.getClass().getSimpleName());
        }
    }

    @PreDestroy
    public void close() {
        worker.shutdownNow();
    }
}
