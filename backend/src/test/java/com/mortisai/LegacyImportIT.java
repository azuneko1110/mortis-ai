package com.mortisai;

import static org.assertj.core.api.Assertions.*;

import com.mortisai.character.dto.CharacterRequest;
import com.mortisai.character.dto.CharacterResponse;
import com.mortisai.legacyimport.*;
import com.mortisai.legacyimport.LegacySnapshot.*;
import com.mortisai.message.MessageRole;
import com.mortisai.message.dto.MessageResponse;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.*;
import java.util.stream.IntStream;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.resttestclient.TestRestTemplate;
import org.springframework.boot.resttestclient.autoconfigure.AutoConfigureTestRestTemplate;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.testcontainers.junit.jupiter.*;
import org.testcontainers.postgresql.PostgreSQLContainer;
import tools.jackson.databind.ObjectMapper;

@Testcontainers
@AutoConfigureTestRestTemplate
@org.springframework.context.annotation.Import(AuthTestConfiguration.class)
@org.springframework.test.context.TestPropertySource(properties = "mortis.security.cookie-secure=false")
@org.springframework.test.context.TestExecutionListeners(
        listeners = AuthenticatedFixture.class,
        mergeMode = org.springframework.test.context.TestExecutionListeners.MergeMode.MERGE_WITH_DEFAULTS)
@org.springframework.test.annotation.DirtiesContext(
        classMode = org.springframework.test.annotation.DirtiesContext.ClassMode.AFTER_CLASS)
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
class LegacyImportIT {
    @Container
    static final PostgreSQLContainer postgres = new PostgreSQLContainer(
            org.testcontainers.utility.DockerImageName.parse("pgvector/pgvector:0.8.7-pg17-trixie")
                    .asCompatibleSubstituteFor("postgres"));

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry p) {
        p.add("spring.datasource.url", postgres::getJdbcUrl);
        p.add("spring.datasource.username", postgres::getUsername);
        p.add("spring.datasource.password", postgres::getPassword);
    }

    @Autowired
    TestRestTemplate http;

    @Autowired
    JdbcTemplate jdbc;

    @Autowired
    ObjectMapper json;

    private static final String PATH = "/api/v1/imports/legacy";
    private static final Instant CREATED = Instant.parse("2026-11-12T12:00:00Z");
    private static final Instant SENT = CREATED.plusMillis(1);

    @BeforeEach
    void clean() {
        TestDatabase.reset(jdbc, "legacy_import_items", "legacy_import_receipts");
    }

    @Test
    void importsRelationshipsMetadataAndTiedMessagesWithoutChangingExistingData() {
        var existing = http.postForObject(
                "/api/v1/characters", new CharacterRequest("Existing", "Keep", null, "", ""), CharacterResponse.class);
        var response = http.postForEntity(PATH, snapshot(), ImportReceipt.class);
        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.CREATED);
        var r = response.getBody();
        assertThat(r.replayed()).isFalse();
        assertThat(r.adjustedTimestamps()).isEqualTo(1);
        assertThat(r.characters()).hasSize(1);
        assertThat(r.conversations()).hasSize(2);
        assertThat(r.messages()).hasSize(2);
        UUID character = r.characters().getFirst().id();
        assertThat(r.characters().getFirst().sourceId()).isEqualTo("old-character");
        assertThat(http.getForObject("/api/v1/characters/" + character, CharacterResponse.class))
                .extracting(CharacterResponse::createdAt, CharacterResponse::updatedAt, CharacterResponse::personality)
                .containsExactly(CREATED, SENT, "Kind / 温柔");
        assertThat(http.getForObject("/api/v1/characters/" + existing.id(), CharacterResponse.class))
                .isEqualTo(existing);
        UUID conversation = mapped(r.conversations(), "old-chat");
        assertThat(jdbc.queryForObject("SELECT character_id FROM conversations WHERE id = ?", UUID.class, conversation))
                .isEqualTo(character);
        assertThat(jdbc.queryForObject(
                        "SELECT character_id FROM conversations WHERE id = ?",
                        UUID.class,
                        mapped(r.conversations(), "generic")))
                .isNull();
        var messages =
                http.getForObject("/api/v1/conversations/" + conversation + "/messages", MessageResponse[].class);
        assertThat(messages).extracting(MessageResponse::content).containsExactly(" First / 你好 ", "Second");
        assertThat(messages).extracting(MessageResponse::role).containsExactly(MessageRole.USER, MessageRole.ASSISTANT);
        assertThat(messages[0].createdAt()).isEqualTo(SENT);
        assertThat(messages[1].createdAt()).isEqualTo(SENT.plusNanos(1000));
        assertThat(jdbc.queryForObject(
                                "SELECT updated_at FROM conversations WHERE id = ?",
                                java.sql.Timestamp.class,
                                conversation)
                        .toInstant())
                .isEqualTo(messages[1].createdAt());
        assertThat(count("legacy_import_items")).isEqualTo(5);
    }

    @Test
    void retryUsesDurableReceiptAndCanonicalConversationOrder() {
        var first = http.postForObject(PATH, snapshot(), ImportReceipt.class);
        var original = snapshot();
        var reordered = new LegacySnapshot(
                1, original.characters(), original.conversations().reversed(), original.messages());
        var retry = http.postForEntity(PATH, reordered, ImportReceipt.class);
        assertThat(retry.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(retry.getBody()).isEqualTo(first.replay());
        assertThat(count("characters")).isEqualTo(1);
        assertThat(count("messages")).isEqualTo(2);
        assertThat(count("legacy_import_receipts")).isEqualTo(1);
    }

    @Test
    void editedOrOverlappingSnapshotsAreRejectedWithoutDuplicates() {
        http.postForObject(PATH, snapshot(), ImportReceipt.class);
        var response = postJson(json.writeValueAsString(snapshot()).replace("Luna", "Changed Luna"));
        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
        assertThat(response.getBody()).contains("legacy_import_overlap");
        assertThat(count("characters")).isEqualTo(1);
        assertThat(count("legacy_import_receipts")).isEqualTo(1);
    }

    @Test
    @Timeout(45)
    void identicalConcurrentImportsCommitOnce() throws Exception {
        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            var ready = new CountDownLatch(2);
            var start = new CountDownLatch(1);
            Callable<ResponseEntity<ImportReceipt>> job = () -> {
                ready.countDown();
                start.await();
                return http.postForEntity(PATH, snapshot(), ImportReceipt.class);
            };
            var a = executor.submit(job);
            var b = executor.submit(job);
            ready.await();
            start.countDown();
            var responses = List.of(a.get(30, TimeUnit.SECONDS), b.get(30, TimeUnit.SECONDS));
            assertThat(responses).extracting(r -> r.getStatusCode().value()).containsExactlyInAnyOrder(200, 201);
            assertThat(responses.get(0).getBody().characters())
                    .isEqualTo(responses.get(1).getBody().characters());
        }
        assertThat(count("characters")).isEqualTo(1);
        assertThat(count("messages")).isEqualTo(2);
        assertThat(count("legacy_import_receipts")).isEqualTo(1);
    }

    @Test
    @Timeout(45)
    void overlappingConcurrentImportsCannotBothCommit() throws Exception {
        String first = json.writeValueAsString(snapshot()), second = first.replace("Luna", "Other Luna");
        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            var jobs = List.<Callable<ResponseEntity<String>>>of(() -> postJson(first), () -> postJson(second));
            var responses = executor.invokeAll(jobs).stream()
                    .map(f -> {
                        try {
                            return f.get(30, TimeUnit.SECONDS).getStatusCode().value();
                        } catch (Exception e) {
                            throw new RuntimeException(e);
                        }
                    })
                    .toList();
            assertThat(responses).containsExactlyInAnyOrder(201, 409);
        }
        assertThat(count("characters")).isEqualTo(1);
        assertThat(count("legacy_import_receipts")).isEqualTo(1);
        assertThat(count("legacy_import_items")).isEqualTo(5);
    }

    @Test
    void invalidJsonVersionsFieldsReferencesDatesAndLengthsImportNothing() {
        var source = json.writeValueAsString(snapshot());
        for (String body : List.of(
                "null",
                "{}",
                "{broken",
                source.replace("\"version\":1", "\"version\":2"),
                source.replace("\"avatar\":\"moon\"", "\"avatar\":\"unsupported\""),
                source.replace("\"characterId\":\"old-character\"", "\"characterId\":\"missing\""),
                source.replace("\"conversationId\":\"old-chat\"", "\"conversationId\":\"missing\""),
                source.replace("ASSISTANT", "SYSTEM"),
                source.replace("Luna", "x".repeat(81)),
                source.replace("old-assistant", "old-user"),
                source.replace("2026-11-12T12:00:00.001Z", "2026-11-12T11:00:00.001Z"),
                source.replace("\"version\":1", "\"unexpected\":true,\"version\":1"),
                "{\"version\":1,\"characters\":[null],\"conversations\":[],\"messages\":[]}",
                "{\"version\":1,\"characters\":[],\"conversations\":[],\"messages\":[]}")) {
            assertThat(postJson(body).getStatusCode())
                    .as(body.substring(0, Math.min(50, body.length())))
                    .isEqualTo(HttpStatus.BAD_REQUEST);
            assertThat(count("characters")).isZero();
            assertThat(count("legacy_import_receipts")).isZero();
        }
    }

    @Test
    void requestSizeAndRecordCountLimitsAreEnforced() {
        assertThat(postJson(" ".repeat(2 * 1024 * 1024 + 1)).getStatusCode()).isEqualTo(HttpStatus.CONTENT_TOO_LARGE);
        var tooMany = new LegacySnapshot(
                1, Collections.nCopies(101, snapshot().characters().getFirst()), List.of(), List.of());
        assertThat(http.postForEntity(PATH, tooMany, String.class).getStatusCode())
                .isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(count("characters")).isZero();
    }

    @Test
    void databaseFailureRollsBackEveryRecordAndAllowsSafeRetry() {
        jdbc.execute("ALTER TABLE messages ADD CONSTRAINT legacy_test_reject CHECK (content <> 'Second')");
        try {
            var response = http.postForEntity(PATH, snapshot(), String.class);
            assertThat(response.getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
            assertThat(response.getBody()).doesNotContain("legacy_test_reject", "INSERT INTO");
            for (var table :
                    List.of("characters", "conversations", "messages", "legacy_import_receipts", "legacy_import_items"))
                assertThat(count(table)).as(table).isZero();
        } finally {
            jdbc.execute("ALTER TABLE messages DROP CONSTRAINT legacy_test_reject");
        }
        assertThat(http.postForEntity(PATH, snapshot(), ImportReceipt.class).getStatusCode())
                .isEqualTo(HttpStatus.CREATED);
    }

    @Test
    void replayRejectsIncompleteMappingsEvenAfterTargetDeletion() {
        var receipt = http.postForObject(PATH, snapshot(), ImportReceipt.class);
        http.delete("/api/v1/characters/" + receipt.characters().getFirst().id());
        jdbc.update(
                "DELETE FROM legacy_import_items WHERE entity_type='character' AND import_fingerprint=?",
                receipt.fingerprint());
        assertThat(http.postForEntity(PATH, snapshot(), String.class).getStatusCode())
                .isEqualTo(HttpStatus.CONFLICT);
    }

    @Test
    void deletionDoesNotEnableReimportOrResurrectRecords() {
        var first = http.postForObject(PATH, snapshot(), ImportReceipt.class);
        for (var item : first.conversations()) http.delete("/api/v1/conversations/" + item.id());
        http.delete("/api/v1/characters/" + first.characters().getFirst().id());
        assertThat(http.postForObject(PATH, snapshot(), ImportReceipt.class)).isEqualTo(first.replay());
        assertThat(count("characters")).isZero();
        assertThat(count("conversations")).isZero();
        assertThat(count("messages")).isZero();
    }

    @Test
    void longRunsOfTiedMessagesRemainOrderedAcrossMillisecondBoundaries() {
        var source = snapshot();
        var messages = IntStream.range(0, 1001)
                .mapToObj(i -> new LegacyMessage("message-" + i, "old-chat", MessageRole.USER, "Message " + i, SENT))
                .toList();
        var large = new LegacySnapshot(1, source.characters(), source.conversations(), messages);
        var response = http.postForObject(PATH, large, ImportReceipt.class);
        assertThat(http.postForObject(PATH, large, ImportReceipt.class)).isEqualTo(response.replay());
        assertThat(response.adjustedTimestamps()).isEqualTo(1000);
        var saved = http.getForObject(
                "/api/v1/conversations/" + mapped(response.conversations(), "old-chat") + "/messages",
                MessageResponse[].class);
        assertThat(saved).hasSize(1001);
        assertThat(saved[1000].content()).isEqualTo("Message 1000");
        assertThat(saved[1000].createdAt()).isEqualTo(SENT.plusMillis(1));
    }

    private LegacySnapshot snapshot() {
        return new LegacySnapshot(
                1,
                List.of(new LegacyCharacter(
                        "old-character",
                        "Luna",
                        "Calm",
                        "moon",
                        "Kind / 温柔",
                        "<script>Literal</script>",
                        CREATED,
                        SENT)),
                List.of(
                        new LegacyConversation("old-chat", "Legacy chat", "old-character", CREATED, SENT),
                        new LegacyConversation("generic", "Empty generic", null, CREATED, CREATED)),
                List.of(
                        new LegacyMessage("old-user", "old-chat", MessageRole.USER, " First / 你好 ", SENT),
                        new LegacyMessage("old-assistant", "old-chat", MessageRole.ASSISTANT, "Second", SENT)));
    }

    private UUID mapped(List<ImportReceipt.IdMapping> entries, String id) {
        return entries.stream()
                .filter(e -> e.sourceId().equals(id))
                .findFirst()
                .orElseThrow()
                .id();
    }

    private long count(String table) {
        return jdbc.queryForObject("SELECT count(*) FROM " + table, Long.class);
    }

    private ResponseEntity<String> postJson(String body) {
        var headers = new HttpHeaders();
        headers.setContentType(MediaType.APPLICATION_JSON);
        return http.postForEntity(PATH, new HttpEntity<>(body, headers), String.class);
    }
}
