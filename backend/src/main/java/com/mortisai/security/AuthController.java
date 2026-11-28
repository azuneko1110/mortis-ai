package com.mortisai.security;

import jakarta.servlet.http.*;
import java.util.*;
import org.springframework.http.*;
import org.springframework.jdbc.core.JdbcTemplate;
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

    private final AuthenticationManager manager;
    private final SessionAuthenticationStrategy sessions;
    private final SecurityContextRepository contexts;
    private final JdbcTemplate jdbc;
    private final AccountSessions accounts;
    private final LoginLimiter limiter;

    public AuthController(
            AuthenticationManager manager,
            SessionAuthenticationStrategy sessions,
            SecurityContextRepository contexts,
            JdbcTemplate jdbc,
            AccountSessions accounts,
            LoginLimiter limiter) {
        this.manager = manager;
        this.sessions = sessions;
        this.contexts = contexts;
        this.jdbc = jdbc;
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
            var row = jdbc.queryForMap(
                    "SELECT id,role,security_version,status FROM app_users WHERE normalized_email=?", normalized);
            if (!"ACTIVE".equals(row.get("status"))
                    || ((Number) row.get("security_version")).longValue()
                            != ((SecurityConfiguration.AccountDetails) authentication.getPrincipal()).version)
                throw new BadCredentialsException("Invalid credentials.");
            sessions.onAuthentication(authentication, request, response);
            var identity = new CurrentUser.Identity(
                    (UUID) row.get("id"),
                    (String) row.get("role"),
                    ((Number) row.get("security_version")).longValue(),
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

    @GetMapping("/me")
    public ResponseEntity<Map<String, Object>> me() {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(accounts.view());
    }
}
