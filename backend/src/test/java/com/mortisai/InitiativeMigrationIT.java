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
class InitiativeMigrationIT {
    @Container
    static final PostgreSQLContainer postgres = new PostgreSQLContainer(
            org.testcontainers.utility.DockerImageName.parse("pgvector/pgvector:0.8.7-pg17-trixie")
                    .asCompatibleSubstituteFor("postgres"));

    @Test
    void v7CharactersReceiveLowWithoutRewritingIdentityOrPersonality() {
        var config =
                Flyway.configure().dataSource(postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword());
        config.target("7").load().migrate();
        var jdbc = new JdbcTemplate(
                new DriverManagerDataSource(postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword()));
        UUID id = UUID.randomUUID();
        jdbc.update(
                "INSERT INTO characters(id,name,description,personality,system_prompt,created_at,updated_at) VALUES (?,'Old','Reserved','Quiet','Brief answers',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)",
                id);
        var before = jdbc.queryForMap(
                "SELECT id,name,description,personality,system_prompt,created_at,updated_at FROM characters WHERE id=?",
                id);
        Flyway.configure()
                .dataSource(postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword())
                .load()
                .migrate();
        assertThat(jdbc.queryForObject("SELECT initiative FROM characters WHERE id=?", String.class, id))
                .isEqualTo("LOW");
        assertThat(jdbc.queryForMap(
                        "SELECT id,name,description,personality,system_prompt,created_at,updated_at FROM characters WHERE id=?",
                        id))
                .isEqualTo(before);
    }
}
