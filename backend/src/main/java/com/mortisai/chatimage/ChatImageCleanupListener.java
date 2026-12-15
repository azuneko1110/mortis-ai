package com.mortisai.chatimage;

import org.slf4j.*;
import org.springframework.stereotype.Component;
import org.springframework.transaction.event.*;

/** A separate bean so cleanup runs through its transactional proxy. */
@Component
@org.springframework.scheduling.annotation.EnableScheduling
public class ChatImageCleanupListener {
    private static final Logger log = LoggerFactory.getLogger(ChatImageCleanupListener.class);
    private final ChatImageCleanup cleanup;

    public ChatImageCleanupListener(ChatImageCleanup cleanup) {
        this.cleanup = cleanup;
    }

    // A bounded pass also expires abandoned uploads when no further requests arrive.
    @org.springframework.scheduling.annotation.Scheduled(initialDelayString = "PT1M", fixedDelayString = "PT1M")
    public void sweep() {
        for (int batch = 0; batch < 10; batch++) {
            var result = cleanup.run();
            if (result.removed() < 50) return;
        }
    }

    @TransactionalEventListener(phase = TransactionPhase.AFTER_COMMIT)
    public void changed(ChatImageStore.Changed event) {
        try {
            cleanup.run();
        } catch (RuntimeException error) {
            log.warn("Chat image cleanup remains queued ({})", error.getClass().getSimpleName());
        }
    }
}
