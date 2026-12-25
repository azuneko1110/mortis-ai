package com.mortisai.guest;

import org.slf4j.*;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/** Runs even while guest access is off, so data left behind still expires. */
@Component
public class GuestCleanup {
    private static final Logger log = LoggerFactory.getLogger(GuestCleanup.class);
    private static final int BATCH = 50;
    private final GuestAccounts guests;
    private final GuestUsage usage;

    public GuestCleanup(GuestAccounts guests, GuestUsage usage) {
        this.guests = guests;
        this.usage = usage;
    }

    /** Returns how many guests were deleted. One failure never blocks the others. */
    @Scheduled(initialDelayString = "PT2M", fixedDelayString = "PT10M")
    public int run() {
        usage.forgetPastDays();
        int removed = 0;
        for (var guest : guests.abandoned(BATCH)) {
            try {
                guests.delete(guest);
                removed++;
            } catch (RuntimeException error) {
                log.warn("Guest cleanup deferred ({})", error.getClass().getSimpleName());
            }
        }
        return removed;
    }
}
