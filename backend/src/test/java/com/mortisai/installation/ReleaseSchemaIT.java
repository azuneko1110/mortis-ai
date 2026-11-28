package com.mortisai.installation;

import static org.assertj.core.api.Assertions.*;

import org.flywaydb.core.api.FlywayException;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;
import org.testcontainers.utility.DockerImageName;

@Testcontainers
class ReleaseSchemaIT {
    @Container
    static final PostgreSQLContainer postgres = new PostgreSQLContainer(
            DockerImageName.parse("pgvector/pgvector:0.8.7-pg17-trixie").asCompatibleSubstituteFor("postgres"));

    private DriverManagerDataSource source() {
        return new DriverManagerDataSource(postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword());
    }

    @Test
    void validatesRealFlywayMetadataReadOnlyAndRejectsChecksumFutureAndPending() {
        // Synthetic history on an empty disposable server. No migration scripts are executed.
        var fixture = source();
        var db = new JdbcTemplate(fixture);
        var resolved = InstallationCommand.flyway(fixture, "latest").info().pending();
        db.execute("""
            CREATE TABLE flyway_schema_history (
              installed_rank int PRIMARY KEY, version varchar(50), description varchar(200),
              type varchar(20), script varchar(1000), checksum int, installed_by varchar(100),
              installed_on timestamp DEFAULT now(), execution_time int DEFAULT 1, success boolean DEFAULT true)
            """);
        for (var row : resolved) {
            db.update(
                    """
                INSERT INTO flyway_schema_history(installed_rank,version,description,type,script,checksum,installed_by)
                VALUES (?,?,?,'SQL',?,?,'fixture')
                """,
                    Integer.parseInt(row.getVersion().toString()),
                    row.getVersion().toString(),
                    row.getDescription(),
                    row.getScript(),
                    row.getChecksum());
        }

        var verifier = source();
        InstallationCommand.verifyReleaseMigrations(verifier);
        assertThat(new JdbcTemplate(verifier).queryForObject("SHOW transaction_read_only", String.class))
                .isEqualTo("on");
        db.update(
                "INSERT INTO flyway_schema_history(installed_rank,version,description,type,script,checksum,installed_by) VALUES(999,'999','future','SQL','V999__future.sql',42,'fixture')");
        assertThatThrownBy(() -> InstallationCommand.verifyReleaseMigrations(verifier))
                .isInstanceOf(FlywayException.class);
        db.update("DELETE FROM flyway_schema_history WHERE installed_rank=999");
        db.update("UPDATE flyway_schema_history SET checksum=checksum+1 WHERE installed_rank=1");
        assertThatThrownBy(() -> InstallationCommand.verifyReleaseMigrations(verifier))
                .isInstanceOf(FlywayException.class);
        db.update("UPDATE flyway_schema_history SET checksum=checksum-1 WHERE installed_rank=1");
        db.update(
                "DELETE FROM flyway_schema_history WHERE installed_rank=(SELECT max(installed_rank) FROM flyway_schema_history)");
        assertThatThrownBy(() -> InstallationCommand.verifyReleaseMigrations(verifier))
                .isInstanceOf(FlywayException.class);
    }
}
