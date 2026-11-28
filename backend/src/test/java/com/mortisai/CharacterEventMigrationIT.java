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
class CharacterEventMigrationIT {
    @Container
    static final PostgreSQLContainer postgres = new PostgreSQLContainer(
            org.testcontainers.utility.DockerImageName.parse("pgvector/pgvector:0.8.7-pg17-trixie")
                    .asCompatibleSubstituteFor("postgres"));

    @Test
    void v16PreservesOwnedStateAndHistoryAndCreatesAnIndependentLedger() {
        var source = new DriverManagerDataSource(postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword());
        InstallationCommand.flyway(source, "12").migrate();
        var installation = new InstallationService(source);
        installation.bootstrap("event@example.test", "Event operator", "disposable-event-passphrase".toCharArray());
        installation.backfill();
        InstallationCommand.flyway(source, "15").migrate();
        var jdbc = new JdbcTemplate(source);
        UUID owner = jdbc.queryForObject("SELECT initial_admin_id FROM installation_state WHERE singleton", UUID.class);
        UUID character = UUID.randomUUID(), conversation = UUID.randomUUID(), message = UUID.randomUUID();
        jdbc.update(
                "INSERT INTO characters(id,owner_id,name,created_at,updated_at) VALUES (?,?,'Migration fixture',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)",
                character,
                owner);
        jdbc.update(
                "INSERT INTO conversations(id,owner_id,character_id,title,created_at,updated_at) VALUES (?,?,?,'History',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)",
                conversation,
                owner,
                character);
        jdbc.update(
                "INSERT INTO messages(id,conversation_id,role,content,created_at) VALUES (?,?,'USER','Retained history',CURRENT_TIMESTAMP)",
                message,
                conversation);
        jdbc.update(
                "INSERT INTO character_relationships(character_id,familiarity,trust,stage,version) VALUES (?,40,30,'FAMILIAR',7)",
                character);
        jdbc.update(
                "INSERT INTO character_emotions(character_id,mood,intensity,version) VALUES (?,'CALM',30,8)",
                character);
        jdbc.update("INSERT INTO character_state_settings(character_id,mode,version) VALUES (?,'MANUAL',9)", character);
        var relationship = jdbc.queryForMap("SELECT * FROM character_relationships WHERE character_id=?", character);
        var emotion = jdbc.queryForMap("SELECT * FROM character_emotions WHERE character_id=?", character);
        var settings = jdbc.queryForMap("SELECT * FROM character_state_settings WHERE character_id=?", character);
        var history = jdbc.queryForMap("SELECT * FROM messages WHERE id=?", message);
        InstallationCommand.flyway(source, "16").migrate();
        assertThat(jdbc.queryForMap("SELECT * FROM character_relationships WHERE character_id=?", character))
                .isEqualTo(relationship);
        assertThat(jdbc.queryForMap("SELECT * FROM character_emotions WHERE character_id=?", character))
                .isEqualTo(emotion);
        assertThat(jdbc.queryForMap("SELECT * FROM character_state_settings WHERE character_id=?", character))
                .isEqualTo(settings);
        assertThat(jdbc.queryForMap("SELECT * FROM messages WHERE id=?", message))
                .isEqualTo(history);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM character_event_progress", Integer.class))
                .isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM character_event_epochs", Integer.class))
                .isZero();
        UUID attempt = UUID.randomUUID();
        jdbc.update("INSERT INTO character_event_epochs(character_id) VALUES (?)", character);
        jdbc.update(
                "INSERT INTO character_event_progress(character_id,event_id,definition_version,epoch,attempt_id,status,started_at) VALUES (?,'fixture',1,0,?,'IN_PROGRESS',CURRENT_TIMESTAMP)",
                character,
                attempt);
        var progress = jdbc.queryForMap("SELECT * FROM character_event_progress WHERE character_id=?", character);
        assertThatThrownBy(() -> jdbc.update(
                        "UPDATE character_event_progress SET status='COMPLETED' WHERE character_id=?", character))
                .isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
        jdbc.update("DELETE FROM conversations WHERE id=?", conversation);
        assertThat(jdbc.queryForMap("SELECT * FROM character_event_progress WHERE character_id=?", character))
                .isEqualTo(progress);
        jdbc.update("DELETE FROM characters WHERE id=?", character);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM character_event_progress", Integer.class))
                .isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM character_event_epochs", Integer.class))
                .isZero();
    }
}
