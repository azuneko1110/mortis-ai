package com.mortisai.characterevent;

import jakarta.annotation.PreDestroy;
import java.util.concurrent.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Component;

@Component
public class EventInvitationWorker {
    private final EventInvitationService service;
    private final boolean enabled;
    private final ScheduledExecutorService worker = Executors.newSingleThreadScheduledExecutor(
            Thread.ofPlatform().name("event-invitations-", 0).factory());

    public EventInvitationWorker(
            EventInvitationService service,
            @Value("${mortis.events.invitations.worker.enabled:true}") boolean enabled) {
        this.service = service;
        this.enabled = enabled;
    }

    @EventListener(ApplicationReadyEvent.class)
    public void start() {
        if (enabled)
            worker.scheduleWithFixedDelay(
                    this::tick,
                    EventInvitationPolicy.POLL.toMillis(),
                    EventInvitationPolicy.POLL.toMillis(),
                    TimeUnit.MILLISECONDS);
    }

    public void tick() {
        try {
            for (int i = 0; i < EventInvitationPolicy.BATCH && service.processNext(); i++) {}
        } catch (RuntimeException error) {
            org.slf4j.LoggerFactory.getLogger(getClass())
                    .warn(
                            "Event invitation processing deferred ({})",
                            error.getClass().getSimpleName());
        }
    }

    @PreDestroy
    public void close() {
        worker.shutdownNow();
    }
}
