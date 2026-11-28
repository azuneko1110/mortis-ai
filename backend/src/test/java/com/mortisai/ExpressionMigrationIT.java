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
class ExpressionMigrationIT {
    @Container
    static final PostgreSQLContainer postgres = new PostgreSQLContainer(
            org.testcontainers.utility.DockerImageName.parse("pgvector/pgvector:0.8.7-pg17-trixie")
                    .asCompatibleSubstituteFor("postgres"));

    @Test
    void v8MigrationAddsDefaultsWithoutRewritingExistingCharactersOrMessages() {
        Flyway.configure()
                .dataSource(postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword())
                .target("8")
                .load()
                .migrate();
        var jdbc = new JdbcTemplate(
                new DriverManagerDataSource(postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword()));
        UUID id = UUID.randomUUID(), conversation = UUID.randomUUID(), message = UUID.randomUUID();
        jdbc.update(
                "INSERT INTO characters(id,name,description,personality,system_prompt,created_at,updated_at) VALUES (?,'Old','Reserved','Quiet','Brief answers',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)",
                id);
        jdbc.update(
                "INSERT INTO conversations(id,title,character_id,created_at,updated_at) VALUES (?,'Old scene',?,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)",
                conversation,
                id);
        jdbc.update(
                "INSERT INTO messages(id,conversation_id,role,content,created_at) VALUES (?,?,'ASSISTANT','[thought]Old literal text[/thought]',CURRENT_TIMESTAMP)",
                message,
                conversation);
        var before = jdbc.queryForMap("SELECT * FROM characters WHERE id=?", id);
        var oldMessages = jdbc.queryForList("SELECT * FROM messages");
        Flyway.configure()
                .dataSource(postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword())
                .target("11")
                .load()
                .migrate();
        var after = jdbc.queryForMap("SELECT * FROM characters WHERE id=?", id);
        after.remove("expression_variants_enabled");
        assertThat(after.remove("expression_style")).isEqualTo("DIALOGUE");
        assertThat(after.remove("response_length")).isEqualTo("MEDIUM");
        assertThat(after.remove("internal_monologue_enabled")).isEqualTo(false);
        assertThat(after).isEqualTo(before);
        assertThat(jdbc.queryForList("SELECT * FROM messages")).isEqualTo(oldMessages);
    }
}
