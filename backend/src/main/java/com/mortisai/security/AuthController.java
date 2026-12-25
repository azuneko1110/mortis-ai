package com.mortisai.security;

import jakarta.servlet.http.*;
import java.util.*;
import org.springframework.http.*;
import org.springframework.security.authentication.*;
import org.springframework.security.core.AuthenticationException;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.web.authentication.session.SessionAuthenticationStrategy;
import org.springframework.security.web.context.SecurityContextRepository;
import org.springframework.security.web.csrf.CsrfToken;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/auth")
public class AuthController {
    public record Login(String email, String password) {
        @Override
        public String toString() {
            return "Login[redacted]";
        }
    }

    public record PasswordChange(String currentPassword, String newPassword) {
        @Override
        public String toString() {
            return "PasswordChange[redacted]";
        }
    }

    private final AuthenticationManager manager;
    private final SessionAuthenticationStrategy sessions;
    private final SecurityContextRepository contexts;
    private final AccountRecords records;
    private final AccountSessions accounts;
    private final LoginLimiter limiter;

    public AuthController(
            AuthenticationManager manager,
            SessionAuthenticationStrategy sessions,
            SecurityContextRepository contexts,
            AccountRecords records,
            AccountSessions accounts,
            LoginLimiter limiter) {
        this.manager = manager;
        this.sessions = sessions;
        this.contexts = contexts;
        this.records = records;
        this.accounts = accounts;
        this.limiter = limiter;
    }

    @GetMapping("/csrf")
    public ResponseEntity<Map<String, String>> csrf(CsrfToken token) {
        return ResponseEntity.ok()
                .cacheControl(CacheControl.noStore())
                .body(Map.of(
                        "token",
                        token.getToken(),
                        "headerName",
                        token.getHeaderName(),
                        "parameterName",
                        token.getParameterName()));
    }

    @PostMapping("/login")
    public ResponseEntity<?> login(@RequestBody Login input, HttpServletRequest request, HttpServletResponse response) {
        // Do not create validation exceptions containing rejected password values.
        if (input.email() == null
                || input.email().isBlank()
                || input.email().length() > 254
                || input.password() == null
                || input.password().isBlank()
                || input.password().length() > 1024)
            return ResponseEntity.status(401)
                    .cacheControl(CacheControl.noStore())
                    .body(Map.of("code", "invalid_credentials"));
        String normalized = input.email().strip().toLowerCase(Locale.ROOT);
        if (!limiter.allow(request.getRemoteAddr(), normalized))
            return ResponseEntity.status(429)
                    .header("Retry-After", "60")
                    .cacheControl(CacheControl.noStore())
                    .body(Map.of("code", "login_rate_limited"));
        if (!limiter.beginVerification())
            return ResponseEntity.status(429)
                    .header("Retry-After", "60")
                    .cacheControl(CacheControl.noStore())
                    .body(Map.of("code", "login_rate_limited"));
        try {
            var authentication = manager.authenticate(
                    UsernamePasswordAuthenticationToken.unauthenticated(input.email(), input.password()));
            // An account removed after authentication is an ordinary failed login, not a server error.
            var account = records.byNormalizedEmail(normalized)
                    .orElseThrow(() -> new BadCredentialsException("Invalid credentials."));
            if (!account.active()
                    || account.securityVersion()
                            != ((SecurityConfiguration.AccountDetails) authentication.getPrincipal()).version)
                throw new BadCredentialsException("Invalid credentials.");
            sessions.onAuthentication(authentication, request, response);
            var identity = new CurrentUser.Identity(
                    account.id(),
                    account.role(),
                    account.securityVersion(),
                    request.getSession().getId());
            var context = SecurityContextHolder.createEmptyContext();
            context.setAuthentication(CurrentUser.authentication(identity));
            SecurityContextHolder.setContext(context);
            contexts.saveContext(context, request, response);
            return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(accounts.view());
        } catch (AuthenticationException | IllegalArgumentException error) {
            return ResponseEntity.status(401)
                    .cacheControl(CacheControl.noStore())
                    .body(Map.of("code", "invalid_credentials"));
        } finally {
            limiter.endVerification();
        }
    }

    /**
     * Replaces the signed-in user's password and ends every session of the account, this one included. Attempts share
     * the login limits, so a stolen session cannot be used to guess the current password.
     */
    @PostMapping("/password")
    public ResponseEntity<?> password(@RequestBody PasswordChange input, HttpServletRequest request) {
        char[] replacement =
                input.newPassword() == null ? null : input.newPassword().toCharArray();
        try {
            com.mortisai.installation.InstallationPasswords.validated(replacement);
        } catch (IllegalArgumentException error) {
            return invalid("newPassword");
        }
        if (input.currentPassword() == null || input.currentPassword().length() > 1024)
            return invalid("currentPassword");
        if (input.currentPassword().equals(input.newPassword())) return invalid("newPassword");
        var account = records.byId(CurrentUser.id());
        if (!limiter.allow(request.getRemoteAddr(), account.normalizedEmail()) || !limiter.beginVerification())
            return ResponseEntity.status(429)
                    .header("Retry-After", "60")
                    .cacheControl(CacheControl.noStore())
                    .body(Map.of("code", "rate_limited"));
        try {
            var encoder = com.mortisai.installation.InstallationPasswords.encoder();
            // 400, not 401: the session is still valid, and 401 would sign the browser out.
            if (!encoder.matches(input.currentPassword(), account.passwordHash())) return invalid("currentPassword");
            // A reset or disable that won the race leaves nothing to update.
            if (!records.changePassword(account, encoder.encode(input.newPassword())))
                return ResponseEntity.status(401)
                        .cacheControl(CacheControl.noStore())
                        .body(Map.of("code", "unauthenticated"));
        } finally {
            limiter.endVerification();
        }
        request.getSession().invalidate();
        SecurityContextHolder.clearContext();
        return ResponseEntity.noContent().cacheControl(CacheControl.noStore()).build();
    }

    private static ResponseEntity<Map<String, Object>> invalid(String field) {
        return ResponseEntity.badRequest()
                .cacheControl(CacheControl.noStore())
                .body(Map.of("code", "validation_failed", "errors", Map.of(field, "is not accepted")));
    }

    @GetMapping("/me")
    public ResponseEntity<Map<String, Object>> me() {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(accounts.view());
    }
}
