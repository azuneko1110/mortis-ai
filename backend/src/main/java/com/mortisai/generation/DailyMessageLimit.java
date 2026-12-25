package com.mortisai.generation;

import com.mortisai.guest.*;
import com.mortisai.security.CurrentUser;
import java.time.Clock;
import java.time.LocalDate;
import java.time.ZoneOffset;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

/** Caps how many replies a MEMBER or a guest may request per UTC day. ADMIN accounts are not limited. */
@Component
public class DailyMessageLimit {
    private final JdbcTemplate jdbc;
    private final Clock clock;
    private final int limit;
    private final GuestSettings guests;
    private final GuestUsage guestUsage;

    public DailyMessageLimit(
            JdbcTemplate jdbc,
            Clock clock,
            @Value("${mortis.generation.member-daily-messages:100}") int limit,
            GuestSettings guests,
            GuestUsage guestUsage) {
        this.jdbc = jdbc;
        this.clock = clock;
        this.limit = Math.clamp(limit, 1, 100_000);
        this.guests = guests;
        this.guestUsage = guestUsage;
    }

    /**
     * Counts one reply for the current user or throws. Call inside the transaction that starts the generation, so a
     * rejected start is not counted. A retry calls the provider again and therefore counts again.
     */
    public void claim() {
        var identity = CurrentUser.identity();
        if (identity.admin()) return;
        int claimed = jdbc.update(
                """
                INSERT INTO daily_message_usage AS used (user_id,usage_date,message_count) VALUES (?,?,1)
                ON CONFLICT (user_id) DO UPDATE SET
                    message_count=CASE WHEN used.usage_date=EXCLUDED.usage_date THEN used.message_count+1 ELSE 1 END,
                    usage_date=EXCLUDED.usage_date
                WHERE used.usage_date<>EXCLUDED.usage_date OR used.message_count<?
                """,
                identity.id(),
                LocalDate.ofInstant(clock.instant(), ZoneOffset.UTC),
                identity.guest() ? guests.dailyMessages : limit);
        if (claimed == 0) throw new GenerationFailure("dailyLimit");
        if (identity.guest() && !guestUsage.claimReply()) throw new GenerationFailure("guestLimit");
    }
}
