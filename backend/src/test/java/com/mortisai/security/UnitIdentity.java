package com.mortisai.security;

import java.util.UUID;
import org.junit.jupiter.api.extension.*;
import org.springframework.security.core.context.SecurityContextHolder;

public class UnitIdentity implements BeforeEachCallback, AfterEachCallback {
    public static final UUID OWNER = UUID.fromString("11111111-1111-4111-8111-111111111111");

    public void beforeEach(ExtensionContext context) {
        SecurityContextHolder.getContext()
                .setAuthentication(
                        CurrentUser.authentication(new CurrentUser.Identity(OWNER, "ADMIN", 0, "unit-session")));
    }

    public void afterEach(ExtensionContext context) {
        SecurityContextHolder.clearContext();
    }
}
