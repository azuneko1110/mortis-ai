package com.mortisai.installation;

import com.mortisai.user.UserIdentity;
import java.util.UUID;
import javax.sql.DataSource;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.JdbcTemplate;

/**
 * Operator-only account maintenance; intentionally not an HTTP API. Every credential or status change bumps
 * {@code security_version}, which ends the account's sessions at their next request.
 */
public final class MemberAccounts {
    private final JdbcTemplate jdbc;

    public MemberAccounts(DataSource dataSource) {
        jdbc = new JdbcTemplate(dataSource);
    }

    public UUID create(String email, String displayName, char[] password) {
        String original = UserIdentity.email(email), name = UserIdentity.displayName(displayName);
        var secret = InstallationPasswords.validated(password);
        UUID id = UUID.randomUUID();
        try {
            jdbc.update(
                    "INSERT INTO app_users(id,email,normalized_email,password_hash,display_name,role,status) VALUES (?,?,?,?,?,'MEMBER','ACTIVE')",
                    id,
                    original,
                    UserIdentity.normalizeEmail(email),
                    InstallationPasswords.encoder().encode(secret),
                    name);
        } catch (DuplicateKeyException duplicate) {
            throw new IllegalStateException("An account with this email already exists.");
        }
        return id;
    }

    /** Works for any role, so an operator can also recover a forgotten administrator password. */
    public void resetPassword(String email, char[] password) {
        var secret = InstallationPasswords.validated(password);
        requireOne(jdbc.update(
                "UPDATE app_users SET password_hash=?,security_version=security_version+1,updated_at=CURRENT_TIMESTAMP WHERE normalized_email=?",
                InstallationPasswords.encoder().encode(secret),
                UserIdentity.normalizeEmail(email)));
    }

    /** Members only: disabling the administrator would lock the operator out. Data is kept. */
    public void setActive(String email, boolean active) {
        requireOne(jdbc.update(
                "UPDATE app_users SET status=?,security_version=security_version+1,updated_at=CURRENT_TIMESTAMP WHERE normalized_email=? AND role='MEMBER'",
                active ? "ACTIVE" : "DISABLED",
                UserIdentity.normalizeEmail(email)));
    }

    private static void requireOne(int updated) {
        if (updated != 1) throw new IllegalStateException("No matching account.");
    }
}
