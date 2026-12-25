package com.mortisai.security;

import java.io.Serializable;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.security.authentication.InsufficientAuthenticationException;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;

/** Identity is session-derived. Explicit worker scopes always restore their prior context. */
public final class CurrentUser {
    public record Identity(UUID id, String role, long version, String sessionId)
            implements Serializable, java.security.Principal {
        public boolean admin() {
            return "ADMIN".equals(role);
        }

        /** A visitor without credentials, limited by {@code GuestSettings}. */
        public boolean guest() {
            return "GUEST".equals(role);
        }

        public String getName() {
            return id.toString();
        }

        @Override
        public String toString() {
            return "Identity[redacted]";
        }
    }

    private CurrentUser() {}

    public static Identity identity() {
        var auth = SecurityContextHolder.getContext().getAuthentication();
        if (auth == null || !auth.isAuthenticated() || !(auth.getPrincipal() instanceof Identity identity))
            throw new InsufficientAuthenticationException("Authentication required.");
        return identity;
    }

    /** Empty for visitors who are not signed in; only endpoints open to them need this. */
    public static Optional<Identity> optional() {
        var auth = SecurityContextHolder.getContext().getAuthentication();
        return auth != null && auth.isAuthenticated() && auth.getPrincipal() instanceof Identity identity
                ? Optional.of(identity)
                : Optional.empty();
    }

    public static UUID id() {
        return identity().id();
    }

    public static org.springframework.security.core.Authentication authentication(Identity identity) {
        return UsernamePasswordAuthenticationToken.authenticated(
                identity, null, List.of(new SimpleGrantedAuthority("ROLE_" + identity.role())));
    }

    public static Runnable task(Runnable task) {
        var identity = identity();
        return () -> runAs(identity, task);
    }

    public static <T> java.util.concurrent.Callable<T> callable(java.util.concurrent.Callable<T> task) {
        var identity = identity();
        return () -> {
            var value = new java.util.concurrent.atomic.AtomicReference<T>();
            var failure = new java.util.concurrent.atomic.AtomicReference<Exception>();
            runAs(identity, () -> {
                try {
                    value.set(task.call());
                } catch (Exception e) {
                    failure.set(e);
                }
            });
            if (failure.get() != null) throw failure.get();
            return value.get();
        };
    }

    public static void runAs(Identity identity, Runnable task) {
        var previous = SecurityContextHolder.getContext();
        var scoped = SecurityContextHolder.createEmptyContext();
        scoped.setAuthentication(authentication(identity));
        try {
            SecurityContextHolder.setContext(scoped);
            task.run();
        } finally {
            SecurityContextHolder.setContext(previous);
        }
    }
}
