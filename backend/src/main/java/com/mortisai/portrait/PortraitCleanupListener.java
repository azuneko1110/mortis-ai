package com.mortisai.portrait;

import org.slf4j.*;
import org.springframework.stereotype.Component;
import org.springframework.transaction.event.*;

@Component
public class PortraitCleanupListener {
    private static final Logger log = LoggerFactory.getLogger(PortraitCleanupListener.class);
    private final PortraitCleanup cleanup;

    public PortraitCleanupListener(PortraitCleanup cleanup) {
        this.cleanup = cleanup;
    }

    @TransactionalEventListener(phase = TransactionPhase.AFTER_COMMIT)
    public void changed(Portraits.Changed event) {
        try {
            cleanup.run();
        } catch (RuntimeException error) {
            log.warn("Portrait cleanup remains queued ({})", error.getClass().getSimpleName());
        }
    }
}
