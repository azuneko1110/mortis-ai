package com.mortisai.security;

import jakarta.servlet.DispatcherType;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.*;
import java.io.IOException;
import java.util.List;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.authentication.*;
import org.springframework.security.authentication.dao.DaoAuthenticationProvider;
import org.springframework.security.config.annotation.method.configuration.EnableMethodSecurity;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.core.userdetails.*;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.authentication.session.*;
import org.springframework.security.web.context.*;
import org.springframework.security.web.csrf.*;
import org.springframework.session.web.http.*;
import org.springframework.web.cors.*;
import org.springframework.web.filter.OncePerRequestFilter;

@Configuration(proxyBeanMethods = false)
@org.springframework.security.config.annotation.web.configuration.EnableWebSecurity
@EnableMethodSecurity
public class SecurityConfiguration {
    static final class AccountDetails extends User {
        final long version;

        AccountDetails(String email, String hash, String role, boolean enabled, long version) {
            super(
                    email,
                    hash,
                    enabled,
                    true,
                    true,
                    true,
                    List.of(new org.springframework.security.core.authority.SimpleGrantedAuthority("ROLE_" + role)));
            this.version = version;
        }
    }

    public static void error(HttpServletResponse response, int status, String code) throws IOException {
        response.setStatus(status);
        response.setContentType("application/problem+json");
        response.setHeader("Cache-Control", "no-store");
        response.getWriter()
                .write("{\"status\":" + status + ",\"code\":\"" + code
                        + "\",\"detail\":\"The request could not be authorized.\"}");
    }

    @Bean
    AuthenticationManager authenticationManager(JdbcTemplate jdbc) {
        UserDetailsService users = email -> {
            String normalized;
            try {
                normalized = com.mortisai.user.UserIdentity.normalizeEmail(email);
            } catch (IllegalArgumentException e) {
                throw new UsernameNotFoundException("Invalid credentials.");
            }
            var rows = jdbc.queryForList(
                    "SELECT normalized_email,password_hash,status,role,security_version FROM app_users WHERE normalized_email=?",
                    normalized);
            if (rows.isEmpty()) throw new UsernameNotFoundException("Invalid credentials.");
            var row = rows.getFirst();
            return new AccountDetails(
                    (String) row.get("normalized_email"),
                    (String) row.get("password_hash"),
                    (String) row.get("role"),
                    "ACTIVE".equals(row.get("status")),
                    ((Number) row.get("security_version")).longValue());
        };
        var provider = new DaoAuthenticationProvider(users);
        provider.setPasswordEncoder(com.mortisai.installation.InstallationPasswords.encoder());
        provider.setPreAuthenticationChecks(user -> {});
        provider.setPostAuthenticationChecks(user -> {
            if (!user.isEnabled()) throw new DisabledException("Invalid credentials.");
        });
        return new ProviderManager(provider);
    }

    @Bean
    HttpSessionCsrfTokenRepository csrfTokens() {
        return new HttpSessionCsrfTokenRepository();
    }

    @Bean
    SecurityContextRepository contexts() {
        return new HttpSessionSecurityContextRepository();
    }

    @Bean
    SessionAuthenticationStrategy loginSession(HttpSessionCsrfTokenRepository csrf) {
        return new CompositeSessionAuthenticationStrategy(
                List.of(new ChangeSessionIdAuthenticationStrategy(), new CsrfAuthenticationStrategy(csrf)));
    }

    @Bean
    CookieSerializer sessionCookies(
            @Value("${mortis.security.cookie-secure:true}") boolean secure,
            @Value("${server.address:127.0.0.1}") String address) {
        if (!secure && !List.of("127.0.0.1", "::1").contains(address))
            throw new IllegalStateException("Insecure session cookies require an explicit loopback bind.");
        var serializer = new DefaultCookieSerializer();
        serializer.setCookieName("MORTIS_SESSION");
        serializer.setCookiePath("/");
        serializer.setUseHttpOnlyCookie(true);
        serializer.setUseSecureCookie(secure);
        serializer.setSameSite("Lax");
        return serializer;
    }

    @Bean
    CorsConfigurationSource cors(@Value("${mortis.security.allowed-origins:}") List<String> origins) {
        var config = new CorsConfiguration();
        var allowed = origins.stream().filter(s -> !s.isBlank()).toList();
        if (allowed.stream().anyMatch(s -> s.contains("*")))
            throw new IllegalStateException("Explicit CORS origins are required.");
        config.setAllowedOrigins(allowed);
        config.setAllowCredentials(true);
        config.setAllowedMethods(List.of("GET", "POST", "PUT", "DELETE", "OPTIONS"));
        config.setAllowedHeaders(List.of("Content-Type", "X-CSRF-TOKEN", "If-None-Match"));
        var source = new UrlBasedCorsConfigurationSource();
        source.registerCorsConfiguration("/**", config);
        return source;
    }

    @Bean
    SecurityFilterChain security(
            HttpSecurity http,
            AccountSessions accounts,
            HttpSessionCsrfTokenRepository csrf,
            SecurityContextRepository contexts,
            CorsConfigurationSource cors)
            throws Exception {
        http.cors(c -> c.configurationSource(cors))
                .csrf(c -> c.csrfTokenRepository(csrf))
                .securityContext(c -> c.securityContextRepository(contexts))
                .requestCache(c -> c.disable())
                .formLogin(c -> c.disable())
                .httpBasic(c -> c.disable())
                .authorizeHttpRequests(c -> c.dispatcherTypeMatchers(DispatcherType.ASYNC, DispatcherType.ERROR)
                        .permitAll()
                        .requestMatchers(org.springframework.http.HttpMethod.GET, "/api/auth/csrf")
                        .permitAll()
                        .requestMatchers(org.springframework.http.HttpMethod.POST, "/api/auth/login")
                        .permitAll()
                        .requestMatchers("/api/admin/**", "/api/v1/portraits/cleanup")
                        .hasRole("ADMIN")
                        .requestMatchers("/api/auth/me", "/api/auth/logout", "/api/v1/**")
                        .authenticated()
                        .anyRequest()
                        .denyAll())
                .exceptionHandling(c -> c.authenticationEntryPoint((r, s, e) -> error(s, 401, "unauthenticated"))
                        .accessDeniedHandler(
                                (r, s, e) -> error(s, 403, e instanceof CsrfException ? "csrf_invalid" : "forbidden")))
                .logout(c -> c.logoutRequestMatcher(r -> "POST".equals(r.getMethod())
                                && "/api/auth/logout".equals(r.getServletPath())
                                && SecurityContextHolder.getContext().getAuthentication() != null
                                && SecurityContextHolder.getContext()
                                                .getAuthentication()
                                                .getPrincipal()
                                        instanceof CurrentUser.Identity)
                        .deleteCookies("MORTIS_SESSION")
                        .logoutSuccessHandler((r, s, a) -> s.setStatus(204)))
                .addFilterAfter(
                        new OncePerRequestFilter() {
                            @Override
                            protected void doFilterInternal(
                                    HttpServletRequest request, HttpServletResponse response, FilterChain chain)
                                    throws ServletException, IOException {
                                var auth = SecurityContextHolder.getContext().getAuthentication();
                                if (auth != null && auth.getPrincipal() instanceof CurrentUser.Identity identity) {
                                    var session = request.getSession(false);
                                    if (session == null
                                            || !session.getId().equals(identity.sessionId())
                                            || !accounts.active(identity)) {
                                        if (session != null) session.invalidate();
                                        SecurityContextHolder.clearContext();
                                        error(response, 401, "unauthenticated");
                                        return;
                                    }
                                }
                                chain.doFilter(request, response);
                            }
                        },
                        SecurityContextHolderFilter.class);
        return http.build();
    }
}
