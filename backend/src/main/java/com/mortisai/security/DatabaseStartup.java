package com.mortisai.security;

import static com.mortisai.installation.InstallationCommand.APPLICATION_SCHEMA_VERSION;

import javax.sql.DataSource;
import org.springframework.boot.flyway.autoconfigure.FlywayMigrationStrategy;
import org.springframework.context.annotation.*;
import org.springframework.jdbc.core.JdbcTemplate;

@Configuration(proxyBeanMethods = false)
public class DatabaseStartup {
    @Bean
    @DependsOn("flywayInitializer")
    org.springframework.boot.web.servlet.ServletContextInitializer installationBeforeHttp(
            DataSource dataSource, org.springframework.security.web.SecurityFilterChain security) {
        // Depending on the initializer is intentional: disabling Flyway must not
        // disable readiness validation or accidentally allow a partial workspace.
        return servletContext -> {
            com.mortisai.installation.InstallationCommand.flyway(dataSource, APPLICATION_SCHEMA_VERSION)
                    .validate();
            new com.mortisai.installation.InstallationService(dataSource).validate(true);
            var jdbc = new JdbcTemplate(dataSource);
            if (jdbc.queryForObject(
                            "SELECT count(*) FROM flyway_schema_history WHERE version=? AND success",
                            Long.class,
                            APPLICATION_SCHEMA_VERSION)
                    != 1)
                throw new IllegalStateException("Explicit application schema upgrade is required before API startup.");
            jdbc.queryForList("SELECT primary_id,session_id,expiry_time FROM spring_session LIMIT 0");
            jdbc.queryForList(
                    "SELECT session_primary_id,attribute_name,attribute_bytes FROM spring_session_attributes LIMIT 0");
        };
    }

    @Bean
    FlywayMigrationStrategy validateInstalledDatabase(DataSource dataSource) {
        return flyway -> {
            flyway.validate();
            new com.mortisai.installation.InstallationService(dataSource).validate(true);
            if (new JdbcTemplate(dataSource)
                            .queryForObject(
                                    "SELECT count(*) FROM flyway_schema_history WHERE version=? AND success",
                                    Long.class,
                                    APPLICATION_SCHEMA_VERSION)
                    != 1)
                throw new IllegalStateException("Explicit application schema upgrade is required before API startup.");
        };
    }
}
