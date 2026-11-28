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
class EventInvitationMigrationIT {
    @Container
    static final PostgreSQLContainer postgres = new PostgreSQLContainer(
            org.testcontainers.utility.DockerImageName.parse("pgvector/pgvector:0.8.7-pg17-trixie")
                    .asCompatibleSubstituteFor("postgres"));

    @Test
    void upgradingV18PreservesExistingStateAndDoesNotEnableInvitations() {
        var source = new DriverManagerDataSource(postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword());
        var jdbc = new JdbcTemplate(source);
        InstallationCommand.flyway(source, "12").migrate();
        var install = new InstallationService(source);
        install.bootstrap("operator@example.test", "Operator", "disposable-test-passphrase".toCharArray());
        install.backfill();
        InstallationCommand.flyway(source, "18").migrate();
        UUID owner = jdbc.queryForObject("SELECT initial_admin_id FROM installation_state WHERE singleton", UUID.class),
                character = UUID.randomUUID();
        jdbc.update(
                "INSERT INTO characters(id,owner_id,name,created_at,updated_at) VALUES (?,?,'Existing',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)",
                character,
                owner);
        jdbc.update(
                "INSERT INTO character_state_settings(character_id,mode,version) VALUES (?,'LLM_ASSISTED',4)",
                character);
        jdbc.update(
                "INSERT INTO character_relationships(character_id,familiarity,trust,stage) VALUES (?,42,30,'FAMILIAR')",
                character);
        var before = jdbc.queryForMap("SELECT * FROM character_relationships WHERE character_id=?", character);
        InstallationCommand.flyway(source, InstallationCommand.APPLICATION_SCHEMA_VERSION)
                .migrate();
        InstallationCommand.flyway(source, InstallationCommand.APPLICATION_SCHEMA_VERSION)
                .validate();
        assertThat(jdbc.queryForMap("SELECT * FROM character_relationships WHERE character_id=?", character))
                .isEqualTo(before);
        assertThat(jdbc.queryForObject(
                        "SELECT natural_event_invitations_enabled FROM character_state_settings WHERE character_id=?",
                        Boolean.class,
                        character))
                .isFalse();
        assertThat(jdbc.queryForObject(
                        "SELECT version FROM character_state_settings WHERE character_id=?", Long.class, character))
                .isEqualTo(4L);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM character_event_invitations", Integer.class))
                .isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM character_event_invitation_turns", Integer.class))
                .isZero();
    }
}
