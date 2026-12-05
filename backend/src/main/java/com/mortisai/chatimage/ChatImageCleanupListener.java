package com.mortisai.chatimage;

import org.slf4j.*;
import org.springframework.stereotype.Component;
import org.springframework.transaction.event.*;

/** A separate bean so cleanup runs through its transactional proxy. */
@Component
public class ChatImageCleanupListener {
    private static final Logger log = LoggerFactory.getLogger(ChatImageCleanupListener.class);
    private final ChatImageCleanup cleanup;

    public ChatImageCleanupListener(ChatImageCleanup cleanup) {
        this.cleanup = cleanup;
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
