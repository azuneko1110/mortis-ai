package com.mortisai;

import static org.assertj.core.api.Assertions.*;

import com.mortisai.installation.*;
import java.net.*;
import java.net.http.*;
import java.nio.file.*;
import java.time.Duration;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.testcontainers.junit.jupiter.*;
import org.testcontainers.postgresql.PostgreSQLContainer;

@Testcontainers
class RuntimeStartupIT {
    @Container
    static final PostgreSQLContainer postgres = new PostgreSQLContainer(
            org.testcontainers.utility.DockerImageName.parse("pgvector/pgvector:0.8.7-pg17-trixie")
                    .asCompatibleSubstituteFor("postgres"));

    @TempDir
    Path directory;

    Process start(Path output, int port, String... args) throws Exception {
        var command = new java.util.ArrayList<>(java.util.List.of(
                Path.of(System.getProperty("java.home"), "bin", "java").toString(),
                "-jar",
                "target/mortis-ai-backend-0.0.1-SNAPSHOT.jar"));
        command.addAll(java.util.List.of(args));
        var process = new ProcessBuilder(command).redirectErrorStream(true).redirectOutput(output.toFile());
        process.environment().put("SPRING_DATASOURCE_URL", postgres.getJdbcUrl());
        process.environment().put("SPRING_DATASOURCE_USERNAME", postgres.getUsername());
        process.environment().put("SPRING_DATASOURCE_PASSWORD", postgres.getPassword());
        process.environment().put("APP_HOST", "127.0.0.1");
        process.environment().put("APP_PORT", Integer.toString(port));
        process.environment().put("SESSION_COOKIE_SECURE", "true");
        process.environment()
                .put("PORTRAIT_STORAGE_DIR", directory.resolve("portraits").toString());
        for (String key : java.util.List.of("OPENAI_API_KEY", "XAI_API_KEY", "ANTHROPIC_API_KEY", "EMBEDDING_API_KEY"))
            process.environment().put(key, "");
        process.environment().put("MEMORY_SEMANTIC_ENABLED", "false");
        return process.start();
    }

    @Test
    void productionEntryPointRequiresCompletedMigrationsAndEnabledSecurity() throws Exception {
        Path incomplete = directory.resolve("incomplete.log");
        var failed = start(incomplete, 0);
        try {
            assertThat(failed.waitFor(20, TimeUnit.SECONDS)).isTrue();
            assertThat(failed.exitValue()).isNotZero();
            assertThat(Files.readString(incomplete)).doesNotContain("Tomcat started");
        } finally {
            failed.destroyForcibly();
        }
        var ds = new DriverManagerDataSource(postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword());
        InstallationCommand.flyway(ds, "12").migrate();
        var install = new InstallationService(ds);
        install.bootstrap("operator@example.test", "Operator", "disposable-test-passphrase".toCharArray());
        install.backfill();
        InstallationCommand.flyway(ds, "18").migrate();
        Path oldSchema = directory.resolve("old-schema.log");
        var outdated = start(oldSchema, 0);
        try {
            assertThat(outdated.waitFor(20, TimeUnit.SECONDS)).isTrue();
            assertThat(outdated.exitValue()).isNotZero();
            assertThat(Files.readString(oldSchema)).doesNotContain("Tomcat started");
        } finally {
            outdated.destroyForcibly();
        }
        InstallationCommand.flyway(ds, InstallationCommand.APPLICATION_SCHEMA_VERSION)
                .migrate();
        Path disabled = directory.resolve("disabled-flyway.log");
        var unsafe = start(disabled, 0, "--spring.flyway.enabled=false");
        try {
            assertThat(unsafe.waitFor(20, TimeUnit.SECONDS)).isTrue();
            assertThat(unsafe.exitValue()).isNotZero();
            assertThat(Files.readString(disabled)).doesNotContain("Tomcat started");
        } finally {
            unsafe.destroyForcibly();
        }
        int port;
        try (var socket = new java.net.ServerSocket(0)) {
            port = socket.getLocalPort();
        }
        Path ready = Path.of("target", "failsafe-reports", "runtime-startup-ready.log");
        Files.createDirectories(ready.getParent());
        var server = start(ready, port, "--mortis.progression.worker.enabled=false");
        try {
            var client = HttpClient.newHttpClient();
            var url = "http://127.0.0.1:" + port;
            HttpResponse<String> csrf = null;
            // Packaged JVM startup can exceed ten seconds on shared CI runners.
            long deadline = System.nanoTime() + Duration.ofSeconds(60).toNanos();
            while (System.nanoTime() < deadline) {
                if (!server.isAlive())
                    throw new AssertionError(
                            "Packaged runtime exited with code " + server.exitValue() + "; inspect " + ready);
                try {
                    csrf = client.send(
                            HttpRequest.newBuilder(URI.create(url + "/api/auth/csrf"))
                                    .timeout(Duration.ofSeconds(1))
                                    .GET()
                                    .build(),
                            HttpResponse.BodyHandlers.ofString());
                    if (csrf.statusCode() == 200) break;
                } catch (java.io.IOException ignored) {
                }
                Thread.sleep(100);
            }
            assertThat(csrf)
                    .as("Packaged runtime did not respond within 60 seconds; inspect %s", ready)
                    .isNotNull();
            assertThat(csrf.statusCode())
                    .as("Packaged runtime did not become ready within 60 seconds; inspect %s", ready)
                    .isEqualTo(200);
            assertThat(csrf.headers().allValues("Set-Cookie").toString())
                    .contains("Secure", "HttpOnly", "SameSite=Lax");
            assertThat(Files.readString(ready)).doesNotContain("Using generated security password");
            assertThat(client.send(
                                    HttpRequest.newBuilder(URI.create(url + "/api/v1/characters"))
                                            .GET()
                                            .build(),
                                    HttpResponse.BodyHandlers.ofString())
                            .statusCode())
                    .isEqualTo(401);
        } finally {
            server.destroy();
            if (!server.waitFor(5, TimeUnit.SECONDS)) server.destroyForcibly();
        }
        // This JVM has stopped. Persisted work is recovered by a separately launched
        // packaged runtime without any logged-in HTTP principal or provider key.
        var jdbc = new org.springframework.jdbc.core.JdbcTemplate(ds);
        var character = java.util.UUID.randomUUID();
        var generation = java.util.UUID.randomUUID();
        var owner = jdbc.queryForObject(
                "SELECT initial_admin_id FROM installation_state WHERE singleton", java.util.UUID.class);
        jdbc.update(
                "INSERT INTO characters(id,owner_id,name,created_at,updated_at) VALUES (?,?,'Restart progression fixture',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)",
                character,
                owner);
        jdbc.update("INSERT INTO character_relationships(character_id) VALUES (?)", character);
        jdbc.update(
                "INSERT INTO character_progression_controls(character_id,basic_enabled,fingerprint_key) VALUES (?,TRUE,?)",
                character,
                new byte[32]);
        var facts = new com.mortisai.progression.ConversationProgressionPolicy()
                .prepare(
                        "Exploring ancient mountain ruins reveals fascinating forgotten stories.",
                        "A thoughtful discussion provides plenty of details for further reflection.",
                        new byte[32]);
        jdbc.update(
                "INSERT INTO character_turn_progression(generation_id,owner_id,character_id,epoch,control_revision,policy_version,completed_sequence,completed_at,fingerprint,shingles,next_attempt_at) VALUES (?,?,?,0,0,?,nextval('completed_turn_sequence'),CURRENT_TIMESTAMP,?,?::jsonb,CURRENT_TIMESTAMP)",
                generation,
                owner,
                character,
                com.mortisai.progression.ConversationProgressionPolicy.VERSION,
                facts.fingerprint(),
                new tools.jackson.databind.ObjectMapper().writeValueAsString(facts.shingles()));
        Path recovery = directory.resolve("progression-restart.log");
        var restarted = start(recovery, 0);
        try {
            long deadline = System.nanoTime() + Duration.ofSeconds(60).toNanos();
            while (System.nanoTime() < deadline
                    && !"APPLIED"
                            .equals(jdbc.queryForObject(
                                    "SELECT status FROM character_turn_progression WHERE generation_id=?",
                                    String.class,
                                    generation))) {
                if (!restarted.isAlive()) throw new AssertionError("Packaged restart exited; inspect " + recovery);
                Thread.sleep(100); // External JVM readiness only; gameplay windows use injected clocks.
            }
            assertThat(jdbc.queryForObject(
                            "SELECT status FROM character_turn_progression WHERE generation_id=?",
                            String.class,
                            generation))
                    .isEqualTo("APPLIED");
            assertThat(jdbc.queryForObject(
                            "SELECT familiarity FROM character_relationships WHERE character_id=?",
                            Integer.class,
                            character))
                    .isEqualTo(1);
            assertThat(jdbc.queryForObject(
                            "SELECT stage FROM character_relationships WHERE character_id=?", String.class, character))
                    .isEqualTo("STRANGER");
            assertThat(jdbc.queryForObject("SELECT count(*) FROM messages", Integer.class))
                    .isZero();
            assertThat(jdbc.queryForObject("SELECT count(*) FROM character_state_evaluations", Integer.class))
                    .isZero();
        } finally {
            restarted.destroy();
            if (!restarted.waitFor(5, TimeUnit.SECONDS)) restarted.destroyForcibly();
        }
    }
}
