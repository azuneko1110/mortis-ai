package com.mortisai.security;

import com.mortisai.guest.*;
import jakarta.servlet.http.*;
import java.time.Duration;
import java.util.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.*;
import org.springframework.security.authentication.*;
import org.springframework.security.core.Authentication;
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
    private final GuestAccounts guests;
    private final GuestUsage guestUsage;
    private final GuestSettings guestSettings;
    private final Duration sessionTimeout;

    public AuthController(
            AuthenticationManager manager,
            SessionAuthenticationStrategy sessions,
            SecurityContextRepository contexts,
            AccountRecords records,
            AccountSessions accounts,
            LoginLimiter limiter,
            GuestAccounts guests,
            GuestUsage guestUsage,
            GuestSettings guestSettings,
            @Value("${spring.session.timeout:30m}") Duration sessionTimeout) {
        this.manager = manager;
        this.sessions = sessions;
        this.contexts = contexts;
        this.records = records;
        this.accounts = accounts;
        this.limiter = limiter;
        this.guests = guests;
        this.guestUsage = guestUsage;
        this.guestSettings = guestSettings;
        this.sessionTimeout = sessionTimeout;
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
        if (!limiter.allow(ClientNetwork.current(), normalized))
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
            // The session may have belonged to a guest, whose sessions last much longer.
            request.getSession().setMaxInactiveInterval(Math.toIntExact(sessionTimeout.toSeconds()));
            signIn(account.id(), account.role(), account.securityVersion(), authentication, request, response);
            return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(accounts.view());
        } catch (AuthenticationException | IllegalArgumentException error) {
            return ResponseEntity.status(401)
                    .cacheControl(CacheControl.noStore())
                    .body(Map.of("code", "invalid_credentials"));
        } finally {
            limiter.endVerification();
        }
    }

    private void signIn(
            UUID id,
            String role,
            long version,
            Authentication authentication,
            HttpServletRequest request,
            HttpServletResponse response) {
        sessions.onAuthentication(authentication, request, response);
        var identity =
                new CurrentUser.Identity(id, role, version, request.getSession().getId());
        var context = SecurityContextHolder.createEmptyContext();
        context.setAuthentication(CurrentUser.authentication(identity));
        SecurityContextHolder.setContext(context);
        contexts.saveContext(context, request, response);
    }

    @GetMapping("/guest")
    public ResponseEntity<Map<String, Boolean>> guestAccess() {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(Map.of("enabled", guestSettings.enabled));
    }

    /**
     * Gives a visitor an account that only this browser can use. Called when they first create something, not while
     * they browse. Anyone already signed in keeps their account.
     */
    @PostMapping("/guest")
    public ResponseEntity<Map<String, Object>> guest(HttpServletRequest request, HttpServletResponse response) {
        if (CurrentUser.optional().isEmpty()) {
            UUID id = guests.create();
            request.setAttribute(SecurityConfiguration.PERSISTENT_SESSION, true);
            var session = request.getSession();
            session.setMaxInactiveInterval(
                    Math.toIntExact(Duration.ofDays(guestSettings.sessionDays).toSeconds()));
            var authentication = CurrentUser.authentication(new CurrentUser.Identity(id, "GUEST", 0, session.getId()));
            signIn(id, "GUEST", 0, authentication, request, response);
        }
        return me();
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
        if (!limiter.allow(ClientNetwork.current(), account.normalizedEmail()) || !limiter.beginVerification())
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
        var view = accounts.view();
        if (CurrentUser.identity().guest()) view.put("guestReplies", guestUsage.replies(CurrentUser.id()));
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(view);
    }
}
