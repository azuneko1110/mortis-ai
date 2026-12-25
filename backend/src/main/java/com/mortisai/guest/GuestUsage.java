package com.mortisai.guest;

import com.mortisai.security.*;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.time.*;
import java.util.*;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.*;

/** Counts what guests use per UTC day: by network, and all guests together. */
@Service
public class GuestUsage {
    private static final String EVERYONE = "all";
    private static final SecureRandom RANDOM = new SecureRandom();
    private final JdbcTemplate jdbc;
    private final Clock clock;
    private final GuestSettings settings;

    public GuestUsage(JdbcTemplate jdbc, Clock clock, GuestSettings settings) {
        this.jdbc = jdbc;
        this.clock = clock;
        this.settings = settings;
    }

    /** {@code remaining} is this guest's own allowance; the shared limits can end the day earlier. */
    public record Replies(int limit, int remaining) {}

    public Replies replies(UUID guest) {
        var used = jdbc.queryForList(
                "SELECT message_count FROM daily_message_usage WHERE user_id=? AND usage_date=?",
                Integer.class,
                guest,
                today());
        int limit = settings.dailyMessages;
        return new Replies(limit, used.isEmpty() ? limit : Math.max(0, limit - used.getFirst()));
    }

    /** Counts one new guest from the caller's network, or returns false. Rolls back with the caller. */
    @Transactional(propagation = Propagation.MANDATORY)
    public boolean claimGuest() {
        return claim("GUEST", network(), settings.networkDailyGuests);
    }

    /** Counts one reply against the shared limits, or returns false. The caller must then roll back. */
    @Transactional(propagation = Propagation.MANDATORY)
    public boolean claimReply() {
        // The row every guest shares comes last, so it stays locked for the shortest time.
        return settings.enabled
                && claim("REPLY", network(), settings.networkDailyMessages)
                && claim("REPLY", EVERYONE, settings.totalDailyMessages);
    }

    /** Serializes a guest's creations, then checks there is room for one more. Members are not limited. */
    @Transactional(propagation = Propagation.MANDATORY)
    public void requireCharacterRoom() {
        requireRoom("characters", settings.maxCharacters);
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public void requireConversationRoom() {
        requireRoom("conversations", settings.maxConversations);
    }

    private void requireRoom(String table, int limit) {
        var identity = CurrentUser.identity();
        if (!identity.guest()) return;
        jdbc.queryForList("SELECT id FROM app_users WHERE id=? FOR NO KEY UPDATE", identity.id());
        if (jdbc.queryForObject("SELECT count(*) FROM " + table + " WHERE owner_id=?", Integer.class, identity.id())
                >= limit) throw new GuestLimit(GuestLimit.Reason.STORAGE);
    }

    @Transactional
    public void forgetPastDays() {
        jdbc.update("DELETE FROM guest_daily_usage WHERE usage_date<?", today());
        jdbc.update("DELETE FROM guest_network_keys WHERE usage_date<?", today());
    }

    private LocalDate today() {
        return LocalDate.ofInstant(clock.instant(), ZoneOffset.UTC);
    }

    private boolean claim(String kind, String bucket, int limit) {
        return jdbc.update("""
                INSERT INTO guest_daily_usage AS used (usage_date,kind,bucket,used_count) VALUES (?,?,?,1)
                ON CONFLICT (usage_date,kind,bucket) DO UPDATE SET used_count=used.used_count+1 WHERE used.used_count<?
                """, today(), kind, bucket, limit) == 1;
    }

    /** Addresses are never stored: only a hash whose key exists for one day. */
    private String network() {
        var today = today();
        byte[] fresh = new byte[32];
        RANDOM.nextBytes(fresh);
        jdbc.update(
                "INSERT INTO guest_network_keys(usage_date,hash_key) VALUES (?,?) ON CONFLICT DO NOTHING",
                today,
                fresh);
        byte[] key =
                jdbc.queryForObject("SELECT hash_key FROM guest_network_keys WHERE usage_date=?", byte[].class, today);
        try {
            var mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(key, "HmacSHA256"));
            return HexFormat.of().formatHex(mac.doFinal(ClientNetwork.current().getBytes(StandardCharsets.UTF_8)));
        } catch (GeneralSecurityException impossible) {
            throw new IllegalStateException(impossible);
        }
    }
}
