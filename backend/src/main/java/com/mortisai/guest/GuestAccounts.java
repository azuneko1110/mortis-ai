package com.mortisai.guest;

import com.mortisai.chatimage.ChatImageStore;
import com.mortisai.portrait.PortraitStore;
import com.mortisai.security.CurrentUser;
import java.sql.Timestamp;
import java.time.*;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Accounts without credentials. The session cookie is the only way back into one. */
@Service
public class GuestAccounts {
    /** Covers the moment between creating a guest and storing the session that belongs to it. */
    private static final Duration GRACE = Duration.ofHours(1);

    private final JdbcTemplate jdbc;
    private final Clock clock;
    private final GuestSettings settings;
    private final GuestUsage usage;
    private final PortraitStore portraits;
    private final ChatImageStore images;

    public GuestAccounts(
            JdbcTemplate jdbc,
            Clock clock,
            GuestSettings settings,
            GuestUsage usage,
            PortraitStore portraits,
            ChatImageStore images) {
        this.jdbc = jdbc;
        this.clock = clock;
        this.settings = settings;
        this.usage = usage;
        this.portraits = portraits;
        this.images = images;
    }

    @Transactional
    public UUID create() {
        if (!settings.enabled) throw new GuestLimit(GuestLimit.Reason.DISABLED);
        if (!usage.claimGuest()) throw new GuestLimit(GuestLimit.Reason.NEW_GUESTS);
        UUID id = UUID.randomUUID();
        jdbc.update("INSERT INTO app_users(id,display_name,role,status) VALUES (?,'Guest','GUEST','ACTIVE')", id);
        return id;
    }

    /** Guests nobody can return to: their session expired, or its browser signed in or out. */
    public List<UUID> abandoned(int limit) {
        return jdbc.queryForList("""
                SELECT u.id FROM app_users u WHERE u.role='GUEST' AND u.created_at<?
                    AND NOT EXISTS (SELECT 1 FROM spring_session s WHERE s.principal_name=u.id::text AND s.expiry_time>?)
                ORDER BY u.created_at,u.id LIMIT ?
                """, UUID.class, Timestamp.from(clock.instant().minus(GRACE)), clock.millis(), limit);
    }

    /** Deletes the guest and everything it owns; stored files are handed to their own cleanups. */
    @Transactional
    public void delete(UUID guest) {
        if (jdbc.queryForList("SELECT id FROM app_users WHERE id=? AND role='GUEST' FOR UPDATE", guest)
                .isEmpty()) return;
        CurrentUser.runAs(new CurrentUser.Identity(guest, "GUEST", 0, "cleanup"), () -> {
            for (UUID character :
                    jdbc.queryForList("SELECT id FROM characters WHERE owner_id=? ORDER BY id", UUID.class, guest))
                portraits.deletingCharacter(character);
            images.retireLockedConversations(jdbc.queryForList(
                    "SELECT id FROM conversations WHERE owner_id=? ORDER BY id FOR UPDATE", UUID.class, guest));
        });
        jdbc.update("DELETE FROM conversations WHERE owner_id=?", guest);
        jdbc.update("DELETE FROM characters WHERE owner_id=?", guest);
        jdbc.update("DELETE FROM app_users WHERE id=?", guest);
    }
}
