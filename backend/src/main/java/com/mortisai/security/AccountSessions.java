package com.mortisai.security;

import java.util.Map;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.authentication.CredentialsExpiredException;
import org.springframework.stereotype.Service;

@Service
public class AccountSessions {
    private final JdbcTemplate jdbc;

    public AccountSessions(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public boolean active(CurrentUser.Identity identity) {
        return jdbc.queryForObject(
                "SELECT EXISTS(SELECT 1 FROM app_users WHERE id=? AND status='ACTIVE' AND role=? AND security_version=?)",
                Boolean.class,
                identity.id(),
                identity.role(),
                identity.version());
    }

    public void verify(CurrentUser.Identity identity) {
        if (!active(identity)
                || !jdbc.queryForObject(
                        "SELECT EXISTS(SELECT 1 FROM spring_session WHERE session_id=? AND expiry_time>?)",
                        Boolean.class,
                        identity.sessionId(),
                        System.currentTimeMillis())) throw new CredentialsExpiredException("Authentication required.");
    }

    public void verify() {
        verify(CurrentUser.identity());
    }

    public Map<String, Object> view() {
        var row = jdbc.queryForMap(
                "SELECT id,email,display_name,role,status FROM app_users WHERE id=?", CurrentUser.id());
        return Map.of(
                "id",
                row.get("id"),
                "email",
                row.get("email"),
                "displayName",
                row.get("display_name"),
                "role",
                row.get("role"),
                "status",
                row.get("status"));
    }
}
