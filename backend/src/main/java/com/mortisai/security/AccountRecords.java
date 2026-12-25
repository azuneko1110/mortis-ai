package com.mortisai.security;

import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** Typed access to {@code app_users} for authentication. */
@Repository
public class AccountRecords {
    /** One account row; {@code status} is the raw column value, e.g. {@code ACTIVE}. */
    public record Account(
            UUID id, String normalizedEmail, String passwordHash, String role, String status, long securityVersion) {
        public boolean active() {
            return "ACTIVE".equals(status);
        }
    }

    private static final RowMapper<Account> ACCOUNT = (rs, n) -> new Account(
            rs.getObject("id", UUID.class),
            rs.getString("normalized_email"),
            rs.getString("password_hash"),
            rs.getString("role"),
            rs.getString("status"),
            rs.getLong("security_version"));

    private final JdbcClient jdbc;

    public AccountRecords(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    /** The account with this already-normalized email, if any ({@code normalized_email} is unique). */
    public Optional<Account> byNormalizedEmail(String normalizedEmail) {
        return jdbc.sql(
                        "SELECT id,normalized_email,password_hash,role,status,security_version FROM app_users WHERE normalized_email=?")
                .param(normalizedEmail)
                .query(ACCOUNT)
                .optional();
    }

    public Account byId(UUID id) {
        return jdbc.sql(
                        "SELECT id,normalized_email,password_hash,role,status,security_version FROM app_users WHERE id=?")
                .param(id)
                .query(ACCOUNT)
                .single();
    }

    /** Stores a new hash only if the account is unchanged since {@code seen}; ends all of its sessions. */
    public boolean changePassword(Account seen, String passwordHash) {
        return jdbc.sql(
                                "UPDATE app_users SET password_hash=?,security_version=security_version+1,updated_at=CURRENT_TIMESTAMP WHERE id=? AND security_version=? AND status='ACTIVE'")
                        .params(passwordHash, seen.id(), seen.securityVersion())
                        .update()
                == 1;
    }
}
