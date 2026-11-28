package com.mortisai;

import static org.assertj.core.api.Assertions.*;

import com.mortisai.installation.*;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.testcontainers.junit.jupiter.*;
import org.testcontainers.postgresql.PostgreSQLContainer;

@Testcontainers
class CharacterEventChoiceMigrationIT {
    @Container
    static final PostgreSQLContainer postgres = new PostgreSQLContainer(
            org.testcontainers.utility.DockerImageName.parse("pgvector/pgvector:0.8.7-pg17-trixie")
                    .asCompatibleSubstituteFor("postgres"));

    @Test
    void v17RetainsLegacyCompletionsWithoutInventingChoiceReceipts() {
        var source = new DriverManagerDataSource(postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword());
        InstallationCommand.flyway(source, "12").migrate();
        var installation = new InstallationService(source);
        installation.bootstrap("choice@example.test", "Choice fixture", "disposable-choice-passphrase".toCharArray());
        installation.backfill();
        InstallationCommand.flyway(source, "16").migrate();
        var jdbc = new JdbcTemplate(source);
        UUID character = UUID.randomUUID(), attempt = UUID.randomUUID();
        jdbc.update(
                "INSERT INTO characters(id,owner_id,name,created_at,updated_at) VALUES (?,(SELECT initial_admin_id FROM installation_state WHERE singleton),'Legacy fixture',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)",
                character);
        jdbc.update(
                "INSERT INTO character_relationships(character_id,familiarity,trust,stage,version) VALUES (?,12,11,'ACQUAINTANCE',2)",
                character);
        jdbc.update("INSERT INTO character_event_epochs(character_id) VALUES (?)", character);
        jdbc.update(
                "INSERT INTO character_event_progress(character_id,event_id,definition_version,epoch,attempt_id,status,started_at,completed_at,outcome_key,version) VALUES (?,'legacy',1,0,?,'COMPLETED',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,'done',1)",
                character,
                attempt);
        var state = jdbc.queryForMap("SELECT * FROM character_relationships WHERE character_id=?", character);
        InstallationCommand.flyway(source, InstallationCommand.APPLICATION_SCHEMA_VERSION)
                .migrate();
        var progress = jdbc.queryForMap("SELECT * FROM character_event_progress WHERE character_id=?", character);
        assertThat(progress.get("attempt_id")).isEqualTo(attempt);
        assertThat(progress.get("status")).isEqualTo("COMPLETED");
        assertThat(progress.get("choice_id")).isNull();
        assertThat(progress.get("resolution")).isNull();
        assertThat(jdbc.queryForMap("SELECT * FROM character_relationships WHERE character_id=?", character))
                .isEqualTo(state);
        assertThatThrownBy(() -> jdbc.update(
                        "UPDATE character_event_progress SET choice_id='choice' WHERE character_id=?", character))
                .isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
        assertThatThrownBy(() -> jdbc.update(
                        "UPDATE character_event_progress SET choice_id='choice',resolution='[]'::jsonb WHERE character_id=?",
                        character))
                .isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
    }
}
