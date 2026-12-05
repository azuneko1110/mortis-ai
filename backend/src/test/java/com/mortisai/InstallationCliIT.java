package com.mortisai;

import static org.assertj.core.api.Assertions.*;

import java.nio.file.*;
import java.nio.file.attribute.PosixFilePermissions;
import java.util.*;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.testcontainers.junit.jupiter.*;
import org.testcontainers.postgresql.PostgreSQLContainer;

/** Exercises the actual packaged entry point against its own disposable database. */
@Testcontainers
class InstallationCliIT {
    @Container
    static final PostgreSQLContainer postgres = new PostgreSQLContainer(
            org.testcontainers.utility.DockerImageName.parse("pgvector/pgvector:0.8.7-pg17-trixie")
                    .asCompatibleSubstituteFor("postgres"));

    @TempDir
    Path directory;

    private final String password = "disposable-cli-passphrase";

    private String command(int expected, String... arguments) throws Exception {
        var argv = new ArrayList<>(List.of(
                Path.of(System.getProperty("java.home"), "bin", "java").toString(),
                "-jar",
                "target/mortis-ai-backend-0.0.1-SNAPSHOT.jar"));
        argv.addAll(Arrays.asList(arguments));
        var builder = new ProcessBuilder(argv).redirectErrorStream(true);
        String url = "jdbc:postgresql://" + postgres.getHost() + ":" + postgres.getMappedPort(5432) + "/"
                + postgres.getDatabaseName();
        builder.environment().put("SPRING_DATASOURCE_URL", url);
        builder.environment().put("SPRING_DATASOURCE_USERNAME", postgres.getUsername());
        builder.environment().put("SPRING_DATASOURCE_PASSWORD", postgres.getPassword());
        // No shell, no developer target, and no provider configuration is used.
        Path output = directory.resolve(UUID.randomUUID() + ".log");
        builder.redirectOutput(output.toFile());
        var process = builder.start();
        try {
            assertThat(process.waitFor(30, TimeUnit.SECONDS)).isTrue();
            String text = Files.readString(output);
            assertThat(text).doesNotContain(password, "$argon2id$", "Tomcat started");
            assertThat(process.exitValue())
                    .withFailMessage("Maintenance process exited unexpectedly; inspect disposable test output.")
                    .isEqualTo(expected);
            return text;
        } finally {
            process.destroyForcibly();
        }
    }

    private String target() {
        return "--confirm-database=" + postgres.getHost() + ":" + postgres.getMappedPort(5432) + "/"
                + postgres.getDatabaseName();
    }

    @Test
    void packagedCommandsFinalizeFreshDatabaseWithoutStartingHttpOrLeakingCredentials() throws Exception {
        command(1);
        assertThat(command(1, "--installation-command=prepare", target())).contains("failed");
        assertThat(command(
                        1,
                        "--installation-command=prepare",
                        "--confirm-database=wrong:5432/wrong",
                        "--acknowledge-backup=true"))
                .contains("failed");
        command(0, "--installation-command=prepare", target(), "--acknowledge-backup=true");
        var jdbc = new JdbcTemplate(
                new DriverManagerDataSource(postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword()));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM app_users", Long.class))
                .isZero();
        command(1, "--installation-command=verify", target());
        Path secret = directory.resolve("bootstrap-input");
        Files.createFile(secret, PosixFilePermissions.asFileAttribute(PosixFilePermissions.fromString("rw-------")));
        Files.writeString(secret, "operator@example.test\nOperator\n" + password + "\n");
        command(
                0,
                "--installation-command=bootstrap",
                target(),
                "--acknowledge-backup=true",
                "--bootstrap-file=" + secret.toAbsolutePath());
        command(
                0,
                "--installation-command=bootstrap",
                target(),
                "--acknowledge-backup=true",
                "--bootstrap-file=" + secret.toAbsolutePath());
        Files.delete(secret);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM app_users", Long.class))
                .isEqualTo(1);
        String encoded = jdbc.queryForObject("SELECT password_hash FROM app_users", String.class);
        assertThat(com.mortisai.installation.InstallationPasswords.encoder().matches(password, encoded))
                .isTrue();
        command(1, "--installation-command=finalize", target(), "--acknowledge-backup=true");
        command(0, "--installation-command=backfill", target(), "--acknowledge-backup=true");
        command(0, "--installation-command=finalize", target(), "--acknowledge-backup=true");
        assertThat(command(0, "--installation-command=verify", target())).contains("State: COMPLETE");
        assertThat(command(0, "--installation-command=status", target())).contains("journal only");
        command(1);
        command(0, "--installation-command=upgrade-security", target(), "--acknowledge-backup=true");
        command(0, "--installation-command=verify-security", target());
        command(1, "--installation-command=verify-schema", target());
        command(1, "--installation-command=verify-release-schema", target());
        assertThat(command(0, "--installation-command=plan-schema", target()))
                .contains(
                        "Schema plan: V14 -> V"
                                + com.mortisai.installation.InstallationCommand.APPLICATION_SCHEMA_VERSION,
                        "Pending SQL: V15__add_character_example_dialogues.sql",
                        "ALTER TABLE characters");
        command(1, "--installation-command=verify-release-schema", target());
        command(1, "--installation-command=upgrade-schema", target());
        command(0, "--installation-command=upgrade-schema", target(), "--acknowledge-backup=true");
        command(0, "--installation-command=verify-schema", target());
        command(0, "--installation-command=verify-release-schema", target());
        assertThat(command(0, "--installation-command=plan-schema", target())).doesNotContain("Pending SQL:");
    }
}
