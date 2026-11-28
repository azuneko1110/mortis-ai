package com.mortisai.memory;

import com.mortisai.generation.Cancellation;
import jakarta.annotation.PreDestroy;
import java.util.UUID;
import java.util.concurrent.*;
import org.slf4j.*;
import org.springframework.stereotype.Component;
import org.springframework.transaction.event.*;

@Component
public class MemoryEmbeddingIndexer implements AutoCloseable {
    private final com.mortisai.security.AccountSessions accounts;
    private static final Logger log = LoggerFactory.getLogger(MemoryEmbeddingIndexer.class);
    private final SemanticSettings settings;
    private final EmbeddingProvider provider;
    private final MemoryEmbeddingStore store;
    private final ThreadPoolExecutor worker = new ThreadPoolExecutor(
            1,
            1,
            0,
            TimeUnit.SECONDS,
            new ArrayBlockingQueue<>(32),
            Thread.ofPlatform().name("memory-index-", 0).factory());

    public MemoryEmbeddingIndexer(
            SemanticSettings settings,
            EmbeddingProvider provider,
            MemoryEmbeddingStore store,
            com.mortisai.security.AccountSessions accounts) {
        this.accounts = accounts;
        this.settings = settings;
        this.provider = provider;
        this.store = store;
    }

    @TransactionalEventListener(phase = TransactionPhase.AFTER_COMMIT)
    public void changed(MemoryChanged event) {
        if (settings.enabled) submit(() -> index(event.id()));
    }

    public boolean backfill(UUID character) {
        return settings.enabled
                && submit(() -> {
                    for (UUID id : store.pending(character, provider.model(), provider.dimensions())) index(id);
                });
    }

    private boolean submit(Runnable job) {
        try {
            worker.execute(com.mortisai.security.CurrentUser.task(() -> {
                try {
                    accounts.verify();
                    job.run();
                } catch (RuntimeException e) {
                    log.warn("Optional embedding work failed ({})", e.getClass().getSimpleName());
                }
            }));
            return true;
        } catch (RejectedExecutionException e) {
            return false;
        }
    }

    private void index(UUID id) {
        var snapshot = store.get(id);
        if (snapshot == null || store.matches(id, provider.model(), provider.dimensions(), snapshot.hash())) return;
        var cancellation = new Cancellation();
        try {
            accounts.verify();
            var vector = provider.embed(snapshot.content(), cancellation);
            accounts.verify();
            store.save(snapshot, provider.model(), provider.dimensions(), vector);
        } finally {
            cancellation.cancel();
        }
    }

    @PreDestroy
    public void close() {
        worker.shutdownNow();
    }
}
