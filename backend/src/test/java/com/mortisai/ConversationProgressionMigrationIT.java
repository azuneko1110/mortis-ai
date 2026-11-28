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
class ConversationProgressionMigrationIT {
    @Container
    static final PostgreSQLContainer postgres = new PostgreSQLContainer(
            org.testcontainers.utility.DockerImageName.parse("pgvector/pgvector:0.8.7-pg17-trixie")
                    .asCompatibleSubstituteFor("postgres"));

    @Test
    void populatedV17UpgradePreservesStateAndReceiptsWithNoEnablementOrBackfill() {
        var source = new DriverManagerDataSource(postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword());
        InstallationCommand.flyway(source, "12").migrate();
        var install = new InstallationService(source);
        install.bootstrap(
                "migration@example.test", "Migration fixture", "disposable-progression-passphrase".toCharArray());
        install.backfill();
        InstallationCommand.flyway(source, "17").migrate();
        var jdbc = new JdbcTemplate(source);
        UUID character = UUID.randomUUID(),
                conversation = UUID.randomUUID(),
                user = UUID.randomUUID(),
                assistant = UUID.randomUUID(),
                generation = UUID.randomUUID();
        UUID owner = jdbc.queryForObject("SELECT initial_admin_id FROM installation_state WHERE singleton", UUID.class);
        jdbc.update(
                "INSERT INTO characters(id,owner_id,name,created_at,updated_at) VALUES (?,?,'Existing',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)",
                character,
                owner);
        jdbc.update(
                "INSERT INTO character_relationships(character_id,familiarity,trust,stage,version) VALUES (?,42,30,'FAMILIAR',7)",
                character);
        jdbc.update("INSERT INTO character_state_settings(character_id,mode) VALUES (?,'LLM_ASSISTED')", character);
        jdbc.update(
                "INSERT INTO conversations(id,owner_id,character_id,title,created_at,updated_at) VALUES (?,?,?,'Existing',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)",
                conversation,
                owner,
                character);
        for (UUID id : List.of(user, assistant))
            jdbc.update(
                    "INSERT INTO messages(id,conversation_id,role,content,created_at) VALUES (?,?,?,'Existing message',CURRENT_TIMESTAMP)",
                    id,
                    conversation,
                    id.equals(user) ? "USER" : "ASSISTANT");
        jdbc.update(
                "INSERT INTO chat_generations(request_id,conversation_id,user_message_id,assistant_message_id,status,completed_sequence) VALUES (?,?,?,?,'completed',nextval('completed_turn_sequence'))",
                generation,
                conversation,
                user,
                assistant);
        var before = jdbc.queryForMap("SELECT * FROM character_relationships WHERE character_id=?", character);
        var settings = jdbc.queryForMap("SELECT * FROM character_state_settings WHERE character_id=?", character);
        InstallationCommand.flyway(source, "18").migrate();
        InstallationCommand.flyway(source, "18").validate();
        assertThat(jdbc.queryForMap("SELECT * FROM character_relationships WHERE character_id=?", character))
                .isEqualTo(before);
        assertThat(jdbc.queryForMap("SELECT * FROM character_state_settings WHERE character_id=?", character))
                .isEqualTo(settings);
        assertThat(jdbc.queryForObject(
                        "SELECT progression_enabled FROM chat_generations WHERE request_id=?",
                        Boolean.class,
                        generation))
                .isFalse();
        assertThat(jdbc.queryForObject(
                        "SELECT progression_epoch FROM chat_generations WHERE request_id=?", Long.class, generation))
                .isNull();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM character_turn_progression", Integer.class))
                .isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM character_progression_controls", Integer.class))
                .isZero();
        jdbc.update("INSERT INTO character_progression_controls(character_id) VALUES (?)", character);
        assertThat(jdbc.queryForObject(
                        "SELECT basic_enabled FROM character_progression_controls WHERE character_id=?",
                        Boolean.class,
                        character))
                .isFalse();
        assertThatThrownBy(() -> jdbc.update(
                        "UPDATE character_progression_controls SET fingerprint_key=decode('00','hex') WHERE character_id=?",
                        character))
                .isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
    }
}
