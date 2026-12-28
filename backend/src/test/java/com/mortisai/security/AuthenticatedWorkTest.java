package com.mortisai.security;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

import com.mortisai.generation.*;
import java.time.*;
import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.Test;
import org.springframework.security.authentication.CredentialsExpiredException;
import org.springframework.security.core.context.SecurityContextHolder;

class AuthenticatedWorkTest {
    @Test
    void scopedIdentityIsExplicitAndNeverLeaksIntoReusedWorkers() throws Exception {
        var identity = new CurrentUser.Identity(UUID.randomUUID(), "MEMBER", 0, "fixture-session");
        try (var executor = Executors.newSingleThreadExecutor()) {
            assertThat(executor.submit(() -> SecurityContextHolder.getContext().getAuthentication())
                            .get())
                    .isNull();
            CurrentUser.runAs(identity, () -> {
                try {
                    assertThat(executor.submit(CurrentUser.callable(CurrentUser::id))
                                    .get())
                            .isEqualTo(identity.id());
                } catch (Exception e) {
                    throw new AssertionError(e);
                }
            });
            assertThat(executor.submit(() -> SecurityContextHolder.getContext().getAuthentication())
                            .get())
                    .isNull();
            assertThat(SecurityContextHolder.getContext().getAuthentication()).isNull();
            assertThatThrownBy(CurrentUser::id)
                    .isInstanceOf(org.springframework.security.core.AuthenticationException.class);
            assertThat(identity.toString()).doesNotContain("fixture-session");
        } finally {
            SecurityContextHolder.clearContext();
        }
    }

    @Test
    void revokedIdentityNeverReachesEitherProviderOperation() {
        var accounts = mock(AccountSessions.class);
        var delegate = mock(LlmProvider.class);
        doThrow(new CredentialsExpiredException("Authentication required."))
                .when(accounts)
                .verify();
        var provider = new AuthorizedLlmProvider(delegate, accounts);
        assertThatThrownBy(() -> provider.generate(
                        new ConversationContextBuilder.Context(List.of()), new Cancellation(), part -> {}))
                .isInstanceOf(CredentialsExpiredException.class);
        assertThatThrownBy(() -> provider.extract(
                        new ConversationContextBuilder.Context(List.of()), new Cancellation(), Map.of()))
                .isInstanceOf(CredentialsExpiredException.class);
        verifyNoInteractions(delegate);
    }

    @Test
    void loginWindowsExpireWithoutRetainingRawAccountIdentifiers() {
        var clock = mock(Clock.class);
        when(clock.millis()).thenReturn(0L);
        var limiter = new LoginLimiter(clock);
        for (int i = 0; i < 6; i++)
            assertThat(limiter.allow("fixture-ip", "private@example.test")).isTrue();
        assertThat(limiter.allow("fixture-ip", "private@example.test")).isFalse();
        when(clock.millis()).thenReturn(60001L);
        assertThat(limiter.allow("fixture-ip", "private@example.test")).isTrue();
        assertThat(org.springframework.test.util.ReflectionTestUtils.getField(limiter, "windows")
                        .toString())
                .doesNotContain("private@example.test");
        assertThat(limiter.beginVerification()).isTrue();
        assertThat(limiter.beginVerification()).isTrue();
        assertThat(limiter.beginVerification()).isFalse();
        limiter.endVerification();
        assertThat(limiter.beginVerification()).isTrue();
        limiter.endVerification();
        limiter.endVerification();
    }

    @Test
    void attemptsFromOneNetworkDoNotLockTheOwnerOutButManyNetworksAreStillBounded() {
        var clock = mock(Clock.class);
        when(clock.millis()).thenReturn(0L);
        var limiter = new LoginLimiter(clock);
        for (int i = 0; i < 20; i++) limiter.allow("attacker", "owner@example.test");
        assertThat(limiter.allow("attacker", "owner@example.test")).isFalse();
        assertThat(limiter.allow("home", "owner@example.test")).isTrue();
        int allowed = 7;
        for (int network = 0; network < 20; network++)
            for (int i = 0; i < 6; i++) if (limiter.allow("network-" + network, "owner@example.test")) allowed++;
        assertThat(allowed).isEqualTo(LoginLimiter.PER_ACCOUNT);
        assertThat(limiter.allow("home", "another@example.test")).isTrue();
    }
}
