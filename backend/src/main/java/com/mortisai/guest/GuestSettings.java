package com.mortisai.guest;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/** Limits for visitors without an account. Days are UTC days. */
@Component
public class GuestSettings {
    /** Off: no new guests, no replies to existing ones, and public characters need an account. */
    public final boolean enabled;

    public final int dailyMessages;
    public final int networkDailyMessages;
    public final int totalDailyMessages;
    public final int networkDailyGuests;
    public final int maxCharacters;
    public final int maxConversations = 50;
    /** A guest who stays away this long is deleted with everything they own. */
    public final int sessionDays;

    public GuestSettings(
            @Value("${mortis.guest.enabled:false}") boolean enabled,
            @Value("${mortis.guest.daily-messages:10}") int dailyMessages,
            @Value("${mortis.guest.network-daily-messages:30}") int networkDailyMessages,
            @Value("${mortis.guest.total-daily-messages:300}") int totalDailyMessages,
            @Value("${mortis.guest.network-daily-guests:5}") int networkDailyGuests,
            @Value("${mortis.guest.max-characters:5}") int maxCharacters,
            @Value("${mortis.guest.session-days:30}") int sessionDays) {
        this.enabled = enabled;
        this.dailyMessages = Math.clamp(dailyMessages, 1, 100_000);
        this.networkDailyMessages = Math.clamp(networkDailyMessages, 1, 100_000);
        this.totalDailyMessages = Math.clamp(totalDailyMessages, 1, 1_000_000);
        this.networkDailyGuests = Math.clamp(networkDailyGuests, 1, 100_000);
        this.maxCharacters = Math.clamp(maxCharacters, 1, 100);
        this.sessionDays = Math.clamp(sessionDays, 1, 365);
    }
}
