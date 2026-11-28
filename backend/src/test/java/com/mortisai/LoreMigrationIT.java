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
class LoreMigrationIT {
    @Container
    static final PostgreSQLContainer postgres = new PostgreSQLContainer(
            org.testcontainers.utility.DockerImageName.parse("pgvector/pgvector:0.8.7-pg17-trixie")
                    .asCompatibleSubstituteFor("postgres"));

    @Test
    void v9ToV10AddsEmptyLoreWithoutChangingExistingRows() {
        Flyway.configure()
                .dataSource(postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword())
                .target("9")
                .load()
                .migrate();
        var jdbc = new JdbcTemplate(
                new DriverManagerDataSource(postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword()));
        UUID id = UUID.randomUUID();
        jdbc.update(
                "INSERT INTO characters(id,name,created_at,updated_at) VALUES (?,'Old persona',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)",
                id);
        var before = jdbc.queryForList("SELECT * FROM characters");
        Flyway.configure()
                .dataSource(postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword())
                .target("11")
                .load()
                .migrate();
        var after = jdbc.queryForList("SELECT * FROM characters");
        after.forEach(row -> row.remove("expression_variants_enabled"));
        assertThat(after).isEqualTo(before);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM character_lore_entries", Integer.class))
                .isZero();
        jdbc.update(
                "INSERT INTO character_lore_entries(id,character_id,name,content,activation_mode) VALUES (?,?,'World','Background','ALWAYS')",
                UUID.randomUUID(),
                id);
        var row = jdbc.queryForMap("SELECT * FROM character_lore_entries");
        assertThat(row.get("priority")).isEqualTo(50);
        assertThat(row.get("enabled")).isEqualTo(true);
        assertThat(row.get("version")).isEqualTo(0L);
        assertThatThrownBy(() -> jdbc.update("UPDATE character_lore_entries SET activation_mode='SEMANTIC'"))
                .isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
        jdbc.update("DELETE FROM characters WHERE id=?", id);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM character_lore_entries", Integer.class))
                .isZero();
    }
}
