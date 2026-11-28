package com.mortisai.security;

import com.mortisai.common.exception.ResourceNotFoundException;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;

public final class OwnerAccess {
    private OwnerAccess() {}

    public static void character(JdbcTemplate jdbc, UUID id, boolean lock) {
        require(jdbc, "characters", "Character", id, lock);
    }

    public static void conversation(JdbcTemplate jdbc, UUID id, boolean lock) {
        require(jdbc, "conversations", "Conversation", id, lock);
    }

    private static void require(JdbcTemplate jdbc, String table, String name, UUID id, boolean lock) {
        if (jdbc.queryForList(
                        "SELECT id FROM " + table + " WHERE id=? AND owner_id=?" + (lock ? " FOR UPDATE" : ""),
                        id,
                        CurrentUser.id())
                .isEmpty()) throw new ResourceNotFoundException(name);
    }
}
