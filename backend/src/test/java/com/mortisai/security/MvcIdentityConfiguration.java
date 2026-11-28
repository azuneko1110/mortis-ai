package com.mortisai.security;

import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;

import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.webmvc.test.autoconfigure.MockMvcBuilderCustomizer;
import org.springframework.context.annotation.Bean;

@TestConfiguration
public class MvcIdentityConfiguration {
    @Bean
    org.springframework.jdbc.core.JdbcTemplate jdbcTemplate() {
        return org.mockito.Mockito.mock(org.springframework.jdbc.core.JdbcTemplate.class);
    }

    @Bean
    AccountSessions accounts() {
        return org.mockito.Mockito.mock(AccountSessions.class);
    }

    @Bean
    AccountRecords accountRecords() {
        return org.mockito.Mockito.mock(AccountRecords.class);
    }

    @Bean
    MockMvcBuilderCustomizer authenticatedMvcRequests() {
        return builder -> builder.defaultRequest(
                get("/").with(user("mvc-fixture").roles("ADMIN")).with(csrf()));
    }
}
