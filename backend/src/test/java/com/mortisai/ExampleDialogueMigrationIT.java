package com.mortisai;

import static org.assertj.core.api.Assertions.*;

import com.mortisai.installation.*;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.testcontainers.junit.jupiter.*;
import org.testcontainers.postgresql.PostgreSQLContainer;

@Testcontainers
class ExampleDialogueMigrationIT {
    @Container
    static final PostgreSQLContainer postgres = new PostgreSQLContainer(
            org.testcontainers.utility.DockerImageName.parse("pgvector/pgvector:0.8.7-pg17-trixie")
                    .asCompatibleSubstituteFor("postgres"));

    @Test
    void v15PreservesExistingCharacterAndHistoryWithEmptyDefault() {
        var source = new DriverManagerDataSource(postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword());
        InstallationCommand.flyway(source, "12").migrate();
        var installation = new InstallationService(source);
        installation.bootstrap("operator@example.test", "Operator", "disposable-test-passphrase".toCharArray());
        installation.backfill();
        InstallationCommand.flyway(source, "14").migrate();
        var jdbc = new JdbcTemplate(source);
        var owner = jdbc.queryForObject("SELECT id FROM app_users", UUID.class);
        var id = UUID.randomUUID();
        jdbc.update(
                "INSERT INTO characters(id,owner_id,name,description,personality,system_prompt,created_at,updated_at) VALUES (?,?,'Existing','Keep','Kind','Speak softly',now(),now())",
                id,
                owner);
        var before = jdbc.queryForMap(
                "SELECT id,owner_id,name,description,personality,system_prompt,created_at,updated_at FROM characters WHERE id=?",
                id);
        InstallationCommand.flyway(source, "15").migrate();
        assertThat(jdbc.queryForMap(
                        "SELECT id,owner_id,name,description,personality,system_prompt,created_at,updated_at FROM characters WHERE id=?",
                        id))
                .isEqualTo(before);
        assertThat(jdbc.queryForObject("SELECT example_dialogues::text FROM characters WHERE id=?", String.class, id))
                .isEqualTo("[]");
        assertThatThrownBy(() -> jdbc.update("UPDATE characters SET example_dialogues='{}'::jsonb WHERE id=?", id))
                .isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
        assertThatThrownBy(() -> jdbc.update("UPDATE characters SET example_dialogues=NULL WHERE id=?", id))
                .isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
    }
}
