package com.mortisai;

import com.mortisai.security.CurrentUser;
import java.nio.charset.StandardCharsets;
import java.util.*;
import org.springframework.boot.resttestclient.TestRestTemplate;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.web.context.HttpSessionSecurityContextRepository;
import org.springframework.session.jdbc.JdbcIndexedSessionRepository;
import org.springframework.test.context.*;
import org.springframework.test.context.support.AbstractTestExecutionListener;

/** Explicit real sessions for old behavior regressions; no security filters are bypassed. */
public class AuthenticatedFixture extends AbstractTestExecutionListener {
    private static final ThreadLocal<String> COOKIE = new ThreadLocal<>(),
            TOKEN = new ThreadLocal<>(),
            SESSION = new ThreadLocal<>();

    public static String cookie() {
        return COOKIE.get();
    }

    public static String csrf() {
        return TOKEN.get();
    }

    @Override
    public void beforeTestMethod(TestContext context) {
        var app = context.getApplicationContext();
        var jdbc = app.getBean(JdbcTemplate.class);
        var id = jdbc.queryForObject("SELECT initial_admin_id FROM installation_state WHERE singleton", UUID.class);
        org.springframework.session.SessionRepository<org.springframework.session.Session> sessions =
                (org.springframework.session.SessionRepository) app.getBean(JdbcIndexedSessionRepository.class);
        org.springframework.session.Session session = sessions.createSession();
        var identity = new CurrentUser.Identity(id, "ADMIN", 0, session.getId());
        var security = SecurityContextHolder.createEmptyContext();
        security.setAuthentication(CurrentUser.authentication(identity));
        session.setAttribute(HttpSessionSecurityContextRepository.SPRING_SECURITY_CONTEXT_KEY, security);
        sessions.save(session);
        SecurityContextHolder.setContext(security);
        SESSION.set(session.getId());
        COOKIE.set("MORTIS_SESSION="
                + Base64.getEncoder().encodeToString(session.getId().getBytes(StandardCharsets.UTF_8)));
        for (var http : app.getBeansOfType(TestRestTemplate.class).values()) {
            String cookie = cookie();
            http.getRestTemplate().setInterceptors(List.of((request, body, execution) -> {
                request.getHeaders().set("Cookie", cookie);
                return execution.execute(request, body);
            }));
            var token = http.getForObject("/api/auth/csrf", Map.class);
            String csrf = (String) token.get("token");
            TOKEN.set(csrf);
            http.getRestTemplate().setInterceptors(List.of((request, body, execution) -> {
                request.getHeaders().set("Cookie", cookie);
                request.getHeaders().set("X-CSRF-TOKEN", csrf);
                return execution.execute(request, body);
            }));
        }
    }

    @Override
    public void afterTestMethod(TestContext context) {
        context.getApplicationContext()
                .getBean(JdbcIndexedSessionRepository.class)
                .deleteById(SESSION.get());
        SecurityContextHolder.clearContext();
        COOKIE.remove();
        TOKEN.remove();
        SESSION.remove();
    }
}
