package com.mortisai.security;

import java.util.Collection;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowCallbackHandler;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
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

    /**
     * Batched {@link #verify(CurrentUser.Identity)}: returns the subset of {@code identities} whose
     * account is still active at the same role and security version and whose session has not
     * expired. Two queries in total, regardless of how many identities are checked.
     */
    public Set<CurrentUser.Identity> stillValid(Collection<CurrentUser.Identity> identities) {
        if (identities.isEmpty()) return Set.of();
        var named = new NamedParameterJdbcTemplate(jdbc);
        var users = new HashSet<List<Object>>();
        named.query(
                "SELECT id,role,security_version FROM app_users WHERE status='ACTIVE' AND id IN (:ids)",
                Map.of(
                        "ids",
                        identities.stream()
                                .map(CurrentUser.Identity::id)
                                .distinct()
                                .toList()),
                (RowCallbackHandler) row -> users.add(List.of(
                        row.getObject("id", UUID.class), row.getString("role"), row.getLong("security_version"))));
        var sessions = new HashSet<>(named.queryForList(
                "SELECT session_id FROM spring_session WHERE expiry_time>:now AND session_id IN (:sessions)",
                Map.of(
                        "now",
                        System.currentTimeMillis(),
                        "sessions",
                        identities.stream()
                                .map(CurrentUser.Identity::sessionId)
                                .distinct()
                                .toList()),
                String.class));
        var valid = new HashSet<CurrentUser.Identity>();
        for (var identity : identities)
            if (users.contains(List.of(identity.id(), identity.role(), identity.version()))
                    && sessions.contains(identity.sessionId())) valid.add(identity);
        return valid;
    }

    public Map<String, Object> view() {
        var row = jdbc.queryForMap(
                "SELECT id,email,display_name,role,status FROM app_users WHERE id=?", CurrentUser.id());
        // Not Map.of: a guest has no email.
        var view = new LinkedHashMap<String, Object>();
        view.put("id", row.get("id"));
        view.put("email", row.get("email"));
        view.put("displayName", row.get("display_name"));
        view.put("role", row.get("role"));
        view.put("status", row.get("status"));
        return view;
    }
}
