package com.mortisai;

import static org.assertj.core.api.Assertions.*;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.testcontainers.junit.jupiter.*;
import org.testcontainers.postgresql.PostgreSQLContainer;

@Testcontainers
class SummaryMigrationIT {
    @Container
    static final PostgreSQLContainer postgres = new PostgreSQLContainer(
            org.testcontainers.utility.DockerImageName.parse("pgvector/pgvector:0.8.7-pg17-trixie")
                    .asCompatibleSubstituteFor("postgres"));

    @Test
    void existingCompletedTurnsUseAssistantChronologyNotUuidOrderAndMessagesRemainUnchanged() {
        Flyway.configure()
                .dataSource(postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword())
                .target("6")
                .load()
                .migrate();
        var jdbc = new JdbcTemplate(
                new DriverManagerDataSource(postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword()));
        UUID conv = UUID.randomUUID();
        var at = Timestamp.from(Instant.parse("2026-01-01T00:00:00Z"));
        jdbc.update(
                "INSERT INTO conversations(id,title,created_at,updated_at) VALUES (?,'Old conversation',?,?)",
                conv,
                at,
                at);
        UUID first = UUID.fromString("ffffffff-ffff-ffff-ffff-ffffffffffff"),
                second = UUID.fromString("00000000-0000-0000-0000-000000000001");
        int tick = 0;
        for (UUID request : new UUID[] {first, second}) {
            UUID user = UUID.randomUUID(), assistant = UUID.randomUUID();
            jdbc.update(
                    "INSERT INTO messages VALUES (?,?,'USER','Original user',?)",
                    user,
                    conv,
                    Timestamp.from(at.toInstant().plusSeconds(tick++)));
            jdbc.update(
                    "INSERT INTO messages VALUES (?,?,'ASSISTANT','Original assistant',?)",
                    assistant,
                    conv,
                    Timestamp.from(at.toInstant().plusSeconds(tick++)));
            jdbc.update(
                    "INSERT INTO chat_generations(request_id,conversation_id,user_message_id,assistant_message_id,status) VALUES (?,?,?,?,'completed')",
                    request,
                    conv,
                    user,
                    assistant);
        }
        var original = jdbc.queryForList("SELECT * FROM messages ORDER BY created_at");
        Flyway.configure()
                .dataSource(postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword())
                .load()
                .migrate();
        long
                firstOrder =
                        jdbc.queryForObject(
                                "SELECT completed_sequence FROM chat_generations WHERE request_id=?",
                                Long.class,
                                first),
                secondOrder =
                        jdbc.queryForObject(
                                "SELECT completed_sequence FROM chat_generations WHERE request_id=?",
                                Long.class,
                                second);
        assertThat(firstOrder).isLessThan(secondOrder);
        assertThat(jdbc.queryForObject("SELECT nextval('completed_turn_sequence')", Long.class))
                .isGreaterThan(secondOrder);
        assertThat(jdbc.queryForList("SELECT * FROM messages ORDER BY created_at"))
                .isEqualTo(original);
    }
}
