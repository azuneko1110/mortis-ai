package com.mortisai;

import static org.assertj.core.api.Assertions.*;

import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.testcontainers.junit.jupiter.*;
import org.testcontainers.postgresql.PostgreSQLContainer;

@Testcontainers
class PortraitMigrationIT {
    @Container
    static final PostgreSQLContainer postgres = new PostgreSQLContainer(
            org.testcontainers.utility.DockerImageName.parse("pgvector/pgvector:0.8.7-pg17-trixie")
                    .asCompatibleSubstituteFor("postgres"));

    @Test
    void v10ToV11DefaultsOffWithoutChangingOldData() {
        Flyway.configure()
                .dataSource(postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword())
                .target("10")
                .load()
                .migrate();
        var jdbc = new JdbcTemplate(
                new DriverManagerDataSource(postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword()));
        UUID c = UUID.randomUUID();
        jdbc.update(
                "INSERT INTO characters(id,name,created_at,updated_at) VALUES (?,'Existing',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)",
                c);
        var before = jdbc.queryForMap("SELECT * FROM characters WHERE id=?", c);
        Flyway.configure()
                .dataSource(postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword())
                .target("11")
                .load()
                .migrate();
        var after = jdbc.queryForMap("SELECT * FROM characters WHERE id=?", c);
        assertThat(after.remove("expression_variants_enabled")).isEqualTo(false);
        assertThat(after).isEqualTo(before);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM character_portraits", Integer.class))
                .isZero();
    }
}
