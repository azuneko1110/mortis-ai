package com.mortisai;

import static org.assertj.core.api.Assertions.*;

import com.mortisai.installation.InstallationCommand;
import com.mortisai.installation.InstallationService;
import com.mortisai.legacyimport.OwnedImportRepository;
import java.nio.file.*;
import java.util.*;
import java.util.concurrent.*;
import javax.sql.DataSource;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.testcontainers.junit.jupiter.*;
import org.testcontainers.postgresql.PostgreSQLContainer;

@Testcontainers
class OwnershipMigrationIT {
    @Container
    static final PostgreSQLContainer postgres = new PostgreSQLContainer(
            org.testcontainers.utility.DockerImageName.parse("pgvector/pgvector:0.8.7-pg17-trixie")
                    .asCompatibleSubstituteFor("postgres"));

    @TempDir
    Path portraits;

    private DataSource dataSource;
    private JdbcTemplate jdbc;
    private InstallationService installation;
    private static final char[] PASSWORD = "disposable-test-passphrase".toCharArray();
    private static final List<String> TABLES = List.of(
            "characters",
            "conversations",
            "messages",
            "chat_generations",
            "legacy_import_receipts",
            "legacy_import_items",
            "character_memory_settings",
            "character_memories",
            "memory_exclusions",
            "memory_extraction_receipts",
            "memory_embeddings",
            "memory_llm_jobs",
            "memory_llm_turns",
            "character_relationships",
            "character_emotions",
            "character_state_settings",
            "character_state_evaluations",
            "character_state_evaluation_turns",
            "conversation_summaries",
            "conversation_summary_jobs",
            "character_lore_entries",
            "character_portraits",
            "portrait_cleanup");

    @BeforeAll
    static void vectorInSharedSchema() {
        new JdbcTemplate(new DriverManagerDataSource(
                        postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword()))
                .execute("CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA public");
    }

    @BeforeEach
    void isolatedSchema() {
        String schema = "test_" + UUID.randomUUID().toString().replace("-", "");
        new JdbcTemplate(new DriverManagerDataSource(
                        postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword()))
                .execute("CREATE SCHEMA " + schema);
        String separator = postgres.getJdbcUrl().contains("?") ? "&" : "?";
        dataSource = new DriverManagerDataSource(
                postgres.getJdbcUrl() + separator + "currentSchema=" + schema + ",public",
                postgres.getUsername(),
                postgres.getPassword());
        jdbc = new JdbcTemplate(dataSource);
        installation = new InstallationService(dataSource);
        Flyway.configure()
                .dataSource(dataSource)
                .target("11")
                .cleanDisabled(true)
                .load()
                .migrate();
    }

    private void prepare() {
        InstallationCommand.flyway(dataSource, "12").migrate();
    }

    private UUID bootstrap() {
        return installation.bootstrap("Operator@Example.test", "Operator", PASSWORD);
    }

    private void complete() {
        installation.backfill();
        InstallationCommand.flyway(dataSource, "13").migrate();
        installation.validate(true);
    }

    private UUID user(String email) {
        UUID id = UUID.randomUUID();
        jdbc.update(
                "INSERT INTO app_users(id,email,normalized_email,password_hash,display_name,role,status) VALUES (?,?,?,?,'Member','MEMBER','ACTIVE')",
                id,
                email,
                email,
                com.mortisai.installation.InstallationPasswords.encoder().encode("disposable-member-passphrase"));
        return id;
    }

    private UUID character(UUID owner) {
        UUID id = UUID.randomUUID();
        jdbc.update(
                "INSERT INTO characters(id,name,owner_id,created_at,updated_at) VALUES (?,'Owned',?,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)",
                id,
                owner);
        return id;
    }

    private UUID conversation(UUID owner, UUID character) {
        UUID id = UUID.randomUUID();
        jdbc.update(
                "INSERT INTO conversations(id,title,character_id,owner_id,created_at,updated_at) VALUES (?,'Owned chat',?,?,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)",
                id,
                character,
                owner);
        return id;
    }

    private Map<String, List<String>> snapshot() {
        var result = new LinkedHashMap<String, List<String>>();
        for (String table : TABLES)
            result.put(
                    table,
                    jdbc.queryForList(
                            "SELECT (to_jsonb(t)-'owner_id')::text FROM " + table
                                    + " t ORDER BY (to_jsonb(t)-'owner_id')::text",
                            String.class));
        return result;
    }

    @Test
    void freshInstallationHasNoDefaultUserAndRequiresExplicitBootstrapAndFinalization() {
        prepare();
        assertThat(installation.state()).isEqualTo("UNINITIALIZED");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM app_users", Long.class))
                .isZero();
        assertThatThrownBy(() -> installation.validate(true)).isInstanceOf(RuntimeException.class);
        assertThatThrownBy(installation::backfill).isInstanceOf(RuntimeException.class);
        assertThatThrownBy(() -> InstallationCommand.flyway(dataSource, "13").migrate())
                .isInstanceOf(RuntimeException.class);
        assertThat(installation.state()).isEqualTo("UNINITIALIZED");
        UUID admin = bootstrap();
        assertThat(bootstrap()).isEqualTo(admin);
        assertThatThrownBy(() -> installation.bootstrap("other@example.test", "Other", PASSWORD))
                .isInstanceOf(IllegalStateException.class);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM app_users", Long.class))
                .isEqualTo(1);
        complete();
        assertThat(installation.state()).isEqualTo("COMPLETE");
        InstallationCommand.flyway(dataSource, "13").validate();
        InstallationCommand.flyway(dataSource, "12").migrate(); // prepare retry cannot undo V13.
        installation.backfill();
        installation.validate(true);
        assertThatThrownBy(() -> character(null)).isInstanceOf(RuntimeException.class);
        assertThatThrownBy(() -> conversation(null, null)).isInstanceOf(RuntimeException.class);
        jdbc.execute("ALTER TABLE characters DROP CONSTRAINT characters_owner_id_fkey");
        assertThatThrownBy(() -> installation.validate(true)).isInstanceOf(IllegalStateException.class);
    }

    @Test
    void concurrentBootstrapCreatesExactlyOneIdentity() throws Exception {
        prepare();
        try (var pool = Executors.newFixedThreadPool(2)) {
            var first = pool.submit(this::bootstrap);
            var second = pool.submit(this::bootstrap);
            assertThat(first.get(20, TimeUnit.SECONDS)).isEqualTo(second.get(20, TimeUnit.SECONDS));
        }
        assertThat(jdbc.queryForObject("SELECT count(*) FROM app_users", Long.class))
                .isEqualTo(1);
    }

    @Test
    void normalizedEmailsRolesStatusesAndOwnerForeignKeysAreEnforced() {
        prepare();
        UUID admin = bootstrap();
        complete();
        assertThatThrownBy(() -> user("operator@example.test")).isInstanceOf(RuntimeException.class);
        assertThatThrownBy(() -> jdbc.update("UPDATE app_users SET role='ROOT' WHERE id=?", admin))
                .isInstanceOf(RuntimeException.class);
        assertThatThrownBy(() -> jdbc.update("UPDATE app_users SET status='PENDING' WHERE id=?", admin))
                .isInstanceOf(RuntimeException.class);
        assertThatThrownBy(() -> jdbc.update("UPDATE app_users SET password_hash='plaintext' WHERE id=?", admin))
                .isInstanceOf(RuntimeException.class);
        assertThatThrownBy(() -> character(UUID.randomUUID())).isInstanceOf(RuntimeException.class);
        assertThatThrownBy(() -> conversation(UUID.randomUUID(), null)).isInstanceOf(RuntimeException.class);
        UUID member = user("member@example.test"),
                character = character(admin),
                conversation = conversation(admin, character);
        assertThatThrownBy(() -> conversation(member, character)).isInstanceOf(RuntimeException.class);
        assertThatThrownBy(() -> jdbc.update("DELETE FROM app_users WHERE id=?", admin))
                .isInstanceOf(RuntimeException.class);
        UUID message = UUID.randomUUID();
        jdbc.update(
                "INSERT INTO messages(id,conversation_id,role,content,created_at) VALUES (?,?,'USER','Preserved',CURRENT_TIMESTAMP)",
                message,
                conversation);
        jdbc.update("DELETE FROM characters WHERE id=?", character);
        assertThat(jdbc.queryForObject("SELECT character_id FROM conversations WHERE id=?", UUID.class, conversation))
                .isNull();
        assertThat(jdbc.queryForObject("SELECT owner_id FROM conversations WHERE id=?", UUID.class, conversation))
                .isEqualTo(admin);
        assertThat(jdbc.queryForObject("SELECT id FROM messages WHERE id=?", UUID.class, message))
                .isEqualTo(message);
        assertThat(conversation(member, null)).isNotNull();
    }

    @Test
    void conflictingOwnershipRollsBackWholeBackfillAndRestartCanResume() {
        prepare();
        UUID admin = bootstrap(), member = user("member@example.test");
        UUID old = character(null), conflict = character(member);
        assertThatThrownBy(installation::backfill).isInstanceOf(IllegalStateException.class);
        assertThat(jdbc.queryForObject("SELECT owner_id FROM characters WHERE id=?", UUID.class, old))
                .isNull();
        assertThat(jdbc.queryForObject("SELECT owner_id FROM characters WHERE id=?", UUID.class, conflict))
                .isEqualTo(member);
        assertThat(installation.state()).isEqualTo("BOOTSTRAPPED");
        // Explicit operator correction on disposable data, never an automatic overwrite.
        jdbc.update("UPDATE characters SET owner_id=? WHERE id=?", admin, conflict);
        installation = new InstallationService(dataSource);
        installation.backfill();
        installation.backfill();
        assertThat(installation.state()).isEqualTo("BACKFILLED");
        assertThatThrownBy(() -> installation.validate(true)).isInstanceOf(IllegalStateException.class);
        InstallationCommand.flyway(dataSource, "13").migrate();
        new InstallationService(dataSource).validate(true);
    }

    @Test
    void invalidGenerationReferencesPreventBackfillWithoutChangingOwners() {
        prepare();
        bootstrap();
        UUID c = character(null), one = conversation(null, c), two = conversation(null, c), m = UUID.randomUUID();
        jdbc.update(
                "INSERT INTO messages(id,conversation_id,role,content,created_at) VALUES (?,?,'USER','Fixture',CURRENT_TIMESTAMP)",
                m,
                two);
        jdbc.update(
                "INSERT INTO chat_generations(request_id,conversation_id,user_message_id,status) VALUES (?,?,?,'failed')",
                UUID.randomUUID(),
                one,
                m);
        assertThatThrownBy(installation::backfill).isInstanceOf(RuntimeException.class);
        assertThat(jdbc.queryForObject("SELECT owner_id FROM characters WHERE id=?", UUID.class, c))
                .isNull();
        assertThat(installation.state()).isEqualTo("BOOTSTRAPPED");
    }

    @Test
    void legacyWorkspaceAndAllDependentRowsAndPortraitFilesSurvive() throws Exception {
        UUID c = UUID.randomUUID(),
                conversation = UUID.randomUUID(),
                characterless = UUID.randomUUID(),
                u = UUID.randomUUID(),
                a = UUID.randomUUID(),
                request = UUID.randomUUID(),
                memory = UUID.randomUUID(),
                job = UUID.randomUUID(),
                evaluation = UUID.randomUUID(),
                summary = UUID.randomUUID();
        jdbc.update(
                "INSERT INTO characters(id,name,personality,system_prompt,created_at,updated_at) VALUES (?,'Fixture','Reserved','Fixture prompt',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)",
                c);
        jdbc.update(
                "INSERT INTO conversations(id,title,character_id,created_at,updated_at) VALUES (?,'Fixture',?,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)",
                conversation,
                c);
        jdbc.update(
                "INSERT INTO conversations(id,title,created_at,updated_at) VALUES (?,'Characterless',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)",
                characterless);
        jdbc.update("INSERT INTO messages VALUES (?,?,'USER','Fixture preference',CURRENT_TIMESTAMP)", u, conversation);
        jdbc.update("INSERT INTO messages VALUES (?,?,'ASSISTANT','Fixture reply',CURRENT_TIMESTAMP)", a, conversation);
        jdbc.update(
                "INSERT INTO chat_generations(request_id,conversation_id,user_message_id,assistant_message_id,status,completed_sequence) VALUES (?,?,?,?,'completed',nextval('completed_turn_sequence'))",
                request,
                conversation,
                u,
                a);
        jdbc.update("INSERT INTO character_memory_settings(character_id) VALUES (?)", c);
        jdbc.update(
                "INSERT INTO character_memories(id,character_id,conversation_id,category,content,normalized_content,source,created_at,updated_at) VALUES (?,?,?,'USER_PREFERENCE','Fixture memory','fixture memory','MANUAL',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)",
                memory,
                c,
                conversation);
        jdbc.update(
                "INSERT INTO memory_embeddings(memory_id,embedding_model,embedding_dimension,embedding_vector,content_hash) VALUES (?,'fixture',3,'[0.1,0.2,0.3]','fixture-hash')",
                memory);
        jdbc.update("INSERT INTO memory_exclusions VALUES (?,'fixture-exclusion')", c);
        jdbc.update("INSERT INTO memory_extraction_receipts VALUES (?)", request);
        jdbc.update("INSERT INTO memory_llm_jobs(id,character_id,status) VALUES (?,?,'completed')", job, c);
        jdbc.update("INSERT INTO memory_llm_turns VALUES (?,?)", request, job);
        jdbc.update(
                "INSERT INTO character_relationships(character_id,familiarity,trust,stage,version) VALUES (?,40,35,'FAMILIAR',7)",
                c);
        jdbc.update("INSERT INTO character_emotions(character_id,mood,intensity,version) VALUES (?,'CALM',10,4)", c);
        jdbc.update("INSERT INTO character_state_settings(character_id,version) VALUES (?,3)", c);
        jdbc.update(
                "INSERT INTO character_state_evaluations(id,character_id,status,relationship_version,emotion_version,settings_version,personality_updated_at) VALUES (?,?,'completed',7,4,3,CURRENT_TIMESTAMP)",
                evaluation,
                c);
        jdbc.update("INSERT INTO character_state_evaluation_turns VALUES (?,?)", request, evaluation);
        jdbc.update(
                "INSERT INTO conversation_summaries(conversation_id,summary_text,covered_through,covered_message_count,summary_version,source) VALUES (?,'Fixture summary',1,2,6,'MANUAL')",
                conversation);
        jdbc.update(
                "INSERT INTO conversation_summary_jobs(id,conversation_id,status,base_version,base_cursor,end_cursor,turn_count,source_hash) VALUES (?,?,'completed',5,0,1,1,'fixture')",
                summary,
                conversation);
        jdbc.update(
                "INSERT INTO character_lore_entries(id,character_id,name,content,keywords) VALUES (?,?,'Fixture','Fixture lore','[\"star\"]')",
                UUID.randomUUID(),
                c);
        String key = UUID.randomUUID().toString();
        Path file = portraits.resolve(key + ".png");
        byte[] png = Files.readAllBytes(Path.of("src/test/resources/portraits/static.png"));
        Files.write(file, png);
        jdbc.update(
                "INSERT INTO character_portraits(id,character_id,expression,storage_key,original_filename,content_type,file_size,width,height) VALUES (?,?,'DEFAULT',?,'fixture.png','image/png',?,1,1)",
                UUID.randomUUID(),
                c,
                key,
                png.length);
        jdbc.update(
                "INSERT INTO portrait_cleanup(storage_key) VALUES (?)",
                UUID.randomUUID().toString());
        String fingerprint = "f".repeat(64), response = "{\"fixtureResourceId\":\"" + c + "\"}";
        jdbc.update("INSERT INTO legacy_import_receipts VALUES (?,?,CURRENT_TIMESTAMP)", fingerprint, response);
        jdbc.update("INSERT INTO legacy_import_items VALUES ('character','browser-character',?,?)", fingerprint, c);
        var before = snapshot();
        long sequence = jdbc.queryForObject("SELECT last_value FROM completed_turn_sequence", Long.class);
        prepare();
        UUID admin = bootstrap();
        installation.backfill();
        installation = new InstallationService(dataSource);
        installation.backfill();
        complete();
        assertThat(snapshot()).isEqualTo(before);
        assertThat(Files.readAllBytes(file)).isEqualTo(png);
        assertThat(jdbc.queryForObject("SELECT last_value FROM completed_turn_sequence", Long.class))
                .isEqualTo(sequence);
        for (String root : List.of("characters", "conversations", "legacy_import_receipts", "legacy_import_items"))
            assertThat(jdbc.queryForObject(
                            "SELECT count(*) FROM " + root + " WHERE owner_id<>? OR owner_id IS NULL",
                            Long.class,
                            admin))
                    .isZero();
        var imports = new OwnedImportRepository(dataSource);
        assertThat(imports.receipt(admin, fingerprint)).isEqualTo(response);
        UUID member = user("member@example.test");
        assertThat(imports.receipt(member, fingerprint)).isNull();
        jdbc.update(
                "INSERT INTO legacy_import_receipts(owner_id,fingerprint,response,created_at) VALUES (?,?,?,CURRENT_TIMESTAMP)",
                member,
                fingerprint,
                "member receipt");
        jdbc.update(
                "INSERT INTO legacy_import_items(owner_id,entity_type,source_id,import_fingerprint,entity_id) VALUES (?,'character','browser-character',?,?)",
                member,
                fingerprint,
                UUID.randomUUID());
        assertThat(imports.receipt(admin, fingerprint)).isEqualTo(response);
        assertThat(imports.receipt(member, fingerprint)).isEqualTo("member receipt");
        assertThatThrownBy(() -> jdbc.update(
                        "INSERT INTO legacy_import_receipts(owner_id,fingerprint,response,created_at) VALUES (?,?,?,CURRENT_TIMESTAMP)",
                        admin,
                        fingerprint,
                        response))
                .isInstanceOf(RuntimeException.class);
        assertThat(OwnedImportRepository.lockKey(admin, fingerprint))
                .isNotEqualTo(OwnedImportRepository.lockKey(member, fingerprint));
        assertThatThrownBy(() -> jdbc.update(
                        "INSERT INTO legacy_import_items(owner_id,entity_type,source_id,import_fingerprint,entity_id) VALUES (?,'character','bad',?,?)",
                        member,
                        "0".repeat(64),
                        UUID.randomUUID()))
                .isInstanceOf(RuntimeException.class);
        InstallationCommand.flyway(dataSource, "13").validate();
    }
}
