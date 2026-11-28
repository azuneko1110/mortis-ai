package com.mortisai;

import com.mortisai.installation.*;
import javax.sql.DataSource;
import org.springframework.boot.flyway.autoconfigure.FlywayMigrationStrategy;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.*;

@TestConfiguration(proxyBeanMethods = false)
public class AuthTestConfiguration {
    @Bean
    @Primary
    FlywayMigrationStrategy disposableInstallation(DataSource source) {
        return ignored -> {
            InstallationCommand.flyway(source, "12").migrate();
            var installation = new InstallationService(source);
            installation.bootstrap("Operator@Example.test", "Operator", "disposable-test-passphrase".toCharArray());
            installation.backfill();
            InstallationCommand.flyway(source, InstallationCommand.APPLICATION_SCHEMA_VERSION)
                    .migrate();
            installation.validate(true);
        };
    }
}
