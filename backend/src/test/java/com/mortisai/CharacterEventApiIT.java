package com.mortisai;

import static com.mortisai.characterevent.CharacterEvent.*;
import static com.mortisai.characterstate.CharacterState.Stage.*;
import static org.assertj.core.api.Assertions.*;

import com.mortisai.characterevent.*;
import java.net.*;
import java.net.http.*;
import java.time.Duration;
import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.*;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.annotation.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.*;
import org.testcontainers.junit.jupiter.*;
import org.testcontainers.postgresql.PostgreSQLContainer;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

@Testcontainers
@Import({AuthTestConfiguration.class, CharacterStateIT.Providers.class, CharacterEventApiIT.Definitions.class})
@org.springframework.test.annotation.DirtiesContext(
        classMode = org.springframework.test.annotation.DirtiesContext.ClassMode.AFTER_CLASS)
@SpringBootTest(
        webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = "mortis.security.cookie-secure=false")
class CharacterEventApiIT {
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

    @LocalServerPort
    int port;

    @Autowired
    JdbcTemplate jdbc;

    @Autowired
    ObjectMapper json;

    @Autowired
    com.mortisai.security.LoginLimiter limiter;

    Client owner, other;
    UUID character, otherCharacter;

    @TestConfiguration
    static class Definitions {
        @Bean
        Definition scene() {
            return new Definition(
                    "test-scene",
                    1,
                    null,
                    STRANGER,
                    10,
                    10,
                    Set.of(),
                    Type.RELATIONSHIP_PROGRESSION,
                    Map.of("open", new Outcome(2, 1, ACQUAINTANCE), "quiet", new Outcome(1, 2, ACQUAINTANCE)),
                    new Presentation(
                            "Fixture event",
                            "Private fixture introduction",
                            List.of(
                                    new Choice("speak", "Speak together", "open"),
                                    new Choice("listen", "Listen together", "quiet"),
                                    new Choice("share", "Share together", "open")),
                            Map.of("open", "Shared fixture outcome", "quiet", "Quiet fixture outcome")));
        }

        @Bean
        Definition threshold() {
            return new Definition(
                    "test-threshold",
                    1,
                    null,
                    STRANGER,
                    0,
                    0,
                    Set.of(),
                    Type.RELATIONSHIP_PROGRESSION,
                    Map.of("done", new Outcome(0, 0, ACQUAINTANCE)),
                    presentation());
        }

        @Bean
        Definition bounded() {
            return new Definition(
                    "test-bounded",
                    1,
                    null,
                    STRANGER,
                    0,
                    0,
                    Set.of(),
                    Type.STORY,
                    Map.of("done", new Outcome(100, 100, null)),
                    presentation());
        }

        @Bean
        Definition internal() {
            return new Definition(
                    "test-internal",
                    1,
                    null,
                    STRANGER,
                    0,
                    0,
                    Set.of(),
                    Type.STORY,
                    Map.of("done", new Outcome(0, 0, null)));
        }

        @Bean
        Definition scoped() {
            return new Definition(
                    "test-scoped",
                    1,
                    UUID.fromString("00000000-0000-0000-0000-000000000001"),
                    STRANGER,
                    0,
                    0,
                    Set.of(),
                    Type.STORY,
                    Map.of("done", new Outcome(0, 0, null)),
                    presentation());
        }

        static Presentation presentation() {
            return new Presentation(
                    "Fixture title",
                    "Private fixture introduction",
                    List.of(new Choice("choose", "Choose fixture outcome", "done")),
                    Map.of("done", "Fixture outcome"));
        }
    }

    final class Client {
        final HttpClient http = HttpClient.newBuilder()
                .cookieHandler(new CookieManager(null, CookiePolicy.ACCEPT_ALL))
                .build();
        String token;

        HttpResponse<String> call(String method, String path, Object body, boolean csrf) throws Exception {
            var request = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + path))
                    .timeout(Duration.ofSeconds(15))
                    .header("Content-Type", "application/json");
            if (csrf && token != null) request.header("X-CSRF-TOKEN", token);
            return http.send(
                    request.method(
                                    method,
                                    body == null
                                            ? HttpRequest.BodyPublishers.noBody()
                                            : HttpRequest.BodyPublishers.ofString(json.writeValueAsString(body)))
                            .build(),
                    HttpResponse.BodyHandlers.ofString());
        }

        void csrf() throws Exception {
            var response = call("GET", "/api/auth/csrf", null, false);
            assertThat(response.statusCode()).isEqualTo(200);
            token = json.readTree(response.body()).path("token").asText();
        }

        void login(String email) throws Exception {
            csrf();
            assertThat(call(
                                    "POST",
                                    "/api/auth/login",
                                    Map.of("email", email, "password", "disposable-test-passphrase"),
                                    true)
                            .statusCode())
                    .isEqualTo(200);
            csrf();
        }
    }

    @BeforeEach
    void seed() throws Exception {
        ((Map<?, ?>) org.springframework.test.util.ReflectionTestUtils.getField(limiter, "windows")).clear();
        jdbc.execute("TRUNCATE characters,conversations,messages CASCADE");
        UUID admin = jdbc.queryForObject("SELECT initial_admin_id FROM installation_state WHERE singleton", UUID.class),
                member = UUID.randomUUID();
        String email = member + "@example.test";
        jdbc.update(
                "INSERT INTO app_users(id,email,normalized_email,password_hash,display_name,role,status) SELECT ?,?,?,password_hash,'Fixture member','MEMBER','ACTIVE' FROM app_users WHERE id=?",
                member,
                email,
                email,
                admin);
        owner = new Client();
        owner.login("operator@example.test");
        other = new Client();
        other.login(email);
        character = createCharacter(owner);
        otherCharacter = createCharacter(other);
    }

    UUID createCharacter(Client client) throws Exception {
        var response = client.call(
                "POST",
                "/api/v1/characters",
                Map.of("name", "Same display name", "personality", "Private stable persona"),
                true);
        assertThat(response.statusCode()).isEqualTo(201);
        return UUID.fromString(json.readTree(response.body()).path("id").asText());
    }

    String base(UUID character) {
        return "/api/v1/characters/" + character + "/events";
    }

    Map<String, Object> startBody(UUID attempt, long epoch, int version) {
        return Map.of("attemptId", attempt, "epoch", epoch, "definitionVersion", version);
    }

    Map<String, Object> choiceBody(UUID attempt, String choice, long epoch, int version) {
        var body = new HashMap<>(startBody(attempt, epoch, version));
        body.put("choiceId", choice);
        return body;
    }

    JsonNode data(HttpResponse<String> response, int status) {
        assertThat(response.statusCode()).as(response.body()).isEqualTo(status);
        return response.body().isBlank() ? null : json.readTree(response.body());
    }

    void error(HttpResponse<String> response, int status, String code) {
        assertThat(data(response, status).path("code").asText()).isEqualTo(code);
    }

    JsonNode state() throws Exception {
        return data(owner.call("GET", "/api/v1/characters/" + character + "/state", null, false), 200);
    }

    void scores(int familiarity, int trust, String stage) throws Exception {
        var before = state();
        data(
                owner.call(
                        "PUT",
                        "/api/v1/characters/" + character + "/state",
                        Map.of(
                                "familiarity",
                                familiarity,
                                "trust",
                                trust,
                                "stage",
                                stage,
                                "mood",
                                "NEUTRAL",
                                "intensity",
                                0,
                                "mode",
                                "MANUAL",
                                "relationshipVersion",
                                before.path("relationship").path("version").asLong(),
                                "emotionVersion",
                                before.path("emotion").path("version").asLong(),
                                "settingsVersion",
                                before.path("settings").path("version").asLong()),
                        true),
                200);
    }

    UUID start(String event) throws Exception {
        UUID attempt = UUID.randomUUID();
        data(owner.call("POST", base(character) + "/" + event + "/start", startBody(attempt, 0, 1), true), 200);
        return attempt;
    }

    HttpResponse<String> choose(String event, UUID attempt, String choice) throws Exception {
        return owner.call("POST", base(character) + "/" + event + "/choices", choiceBody(attempt, choice, 0, 1), true);
    }

    void reset() throws Exception {
        var before = state();
        data(
                owner.call(
                        "POST",
                        "/api/v1/characters/" + character + "/state/reset",
                        Map.of(
                                "relationshipVersion",
                                before.path("relationship").path("version").asLong(),
                                "emotionVersion",
                                before.path("emotion").path("version").asLong(),
                                "settingsVersion",
                                before.path("settings").path("version").asLong()),
                        true),
                200);
    }

    @Test
    void listAndDetailHideLockedContentAndInternalRewardDefinitions() throws Exception {
        var listed = data(owner.call("GET", base(character), null, false), 200);
        assertThat(listed.size()).isEqualTo(3);
        String text = listed.toString();
        assertThat(text)
                .contains("test-scene", "LOCKED")
                .doesNotContain(
                        "test-scoped",
                        "test-internal",
                        "Private fixture introduction",
                        "familiarityDelta",
                        "promotion",
                        "outcomes",
                        "Private stable persona");
        var detail = data(owner.call("GET", base(character) + "/test-scene", null, false), 200);
        assertThat(detail.path("introduction").isNull()).isTrue();
        assertThat(detail.path("choices").isEmpty()).isTrue();
        error(
                owner.call("POST", base(character) + "/test-scene/start", startBody(UUID.randomUUID(), 0, 1), true),
                409,
                "event_locked");
        for (String id : List.of("test-scoped", "test-internal", "unknown"))
            error(owner.call("GET", base(character) + "/" + id, null, false), 404, "event_not_found");
    }

    @Test
    void availableStartReturnsAuthoredChoicesWithoutRewardRulesAndIsReplayable() throws Exception {
        scores(10, 10, "STRANGER");
        UUID attempt = UUID.randomUUID();
        var available = data(owner.call("GET", base(character) + "/test-scene", null, false), 200);
        assertThat(available.path("event").path("available").asBoolean()).isTrue();
        assertThat(available.path("choices").isEmpty()).isTrue();
        var started =
                data(owner.call("POST", base(character) + "/test-scene/start", startBody(attempt, 0, 1), true), 200);
        assertThat(started.path("event").path("attemptId").asText()).isEqualTo(attempt.toString());
        assertThat(started.path("introduction").asText()).isEqualTo("Private fixture introduction");
        assertThat(started.path("choices").size()).isEqualTo(3);
        assertThat(started.toString()).doesNotContain("familiarityDelta", "trustDelta", "promotion", "outcomeKey");
        assertThat(data(owner.call("POST", base(character) + "/test-scene/start", startBody(attempt, 0, 1), true), 200))
                .isEqualTo(started);
        error(
                owner.call("POST", base(character) + "/test-scene/start", startBody(UUID.randomUUID(), 0, 1), true),
                409,
                "event_stale_attempt");
        assertThat(data(owner.call("GET", base(character) + "/test-scene", null, false), 200))
                .isEqualTo(started);
    }

    @Test
    void choicesApplyConfiguredRewardsPromoteOnceAndReturnStableHistoricalReceipts() throws Exception {
        scores(10, 10, "STRANGER");
        UUID attempt = start("test-scene");
        var receipt = data(choose("test-scene", attempt, "speak"), 200);
        assertThat(receipt.path("familiarityChange").asInt()).isEqualTo(2);
        assertThat(receipt.path("trustChange").asInt()).isEqualTo(1);
        assertThat(receipt.path("relationship").path("stage").asText()).isEqualTo("ACQUAINTANCE");
        assertThat(receipt.path("choiceId").asText()).isEqualTo("speak");
        assertThat(receipt.path("outcomeId").asText()).isEqualTo("open");
        assertThat(receipt.path("narration").asText()).isEqualTo("Shared fixture outcome");
        assertThat(data(choose("test-scene", attempt, "speak"), 200)).isEqualTo(receipt);
        error(choose("test-scene", attempt, "listen"), 409, "event_resolution_conflict");
        error(choose("test-scene", attempt, "share"), 409, "event_resolution_conflict");
        scores(50, 60, "ACQUAINTANCE");
        assertThat(data(choose("test-scene", attempt, "speak"), 200)).isEqualTo(receipt);
        assertThat(data(owner.call("GET", base(character) + "/test-scene", null, false), 200)
                        .path("resolution"))
                .isEqualTo(receipt);
        assertThat(state().path("relationship").path("familiarity").asInt()).isEqualTo(50);
        error(
                owner.call("POST", base(character) + "/test-scene/start", startBody(UUID.randomUUID(), 0, 1), true),
                409,
                "event_already_completed");
    }

    @Test
    void alternativeChoiceProducesDifferentSuccessfulNonDestructiveRewards() throws Exception {
        scores(10, 10, "STRANGER");
        var receipt = data(choose("test-scene", start("test-scene"), "listen"), 200);
        assertThat(receipt.path("familiarityChange").asInt()).isEqualTo(1);
        assertThat(receipt.path("trustChange").asInt()).isEqualTo(2);
        assertThat(receipt.path("relationship").path("stage").asText()).isEqualTo("ACQUAINTANCE");
    }

    @Test
    void resolutionReportsActualClampedChanges() throws Exception {
        scores(99, 98, "STRANGER");
        var receipt = data(choose("test-bounded", start("test-bounded"), "choose"), 200);
        assertThat(receipt.path("familiarityChange").asInt()).isEqualTo(1);
        assertThat(receipt.path("trustChange").asInt()).isEqualTo(2);
        assertThat(receipt.path("relationship").path("familiarity").asInt()).isEqualTo(100);
        assertThat(receipt.path("relationship").path("stage").asText()).isEqualTo("STRANGER");
    }

    @Test
    void invalidChoiceAndForgedRewardStageOrStatusNeverChangeState() throws Exception {
        scores(10, 10, "STRANGER");
        UUID attempt = start("test-scene");
        var before = state();
        error(choose("test-scene", attempt, "unknown"), 400, "event_invalid_choice");
        for (String field : List.of("familiarityDelta", "trustDelta", "stage", "status", "outcomeId")) {
            var forged = new HashMap<>(choiceBody(attempt, "speak", 0, 1));
            forged.put(field, field.endsWith("Delta") ? 100 : "CLOSE");
            error(owner.call("POST", base(character) + "/test-scene/choices", forged, true), 400, "invalid_request");
        }
        assertThat(state()).isEqualTo(before);
        assertThat(data(owner.call("GET", base(character) + "/test-scene", null, false), 200)
                        .path("event")
                        .path("status")
                        .asText())
                .isEqualTo("IN_PROGRESS");
    }

    @Test
    void resetRejectsOldAttemptsAndMakesEventsReplayableInTheNewEpoch() throws Exception {
        scores(10, 10, "STRANGER");
        UUID attempt = start("test-scene");
        data(choose("test-scene", attempt, "speak"), 200);
        reset();
        error(choose("test-scene", attempt, "speak"), 409, "event_stale_attempt");
        error(
                owner.call("POST", base(character) + "/test-scene/start", startBody(attempt, 0, 1), true),
                409,
                "event_stale_attempt");
        scores(10, 10, "STRANGER");
        UUID next = UUID.randomUUID();
        data(owner.call("POST", base(character) + "/test-scene/start", startBody(next, 1, 1), true), 200);
        error(
                owner.call("POST", base(character) + "/test-scene/choices", choiceBody(attempt, "speak", 1, 1), true),
                409,
                "event_stale_attempt");
        var replay = data(
                owner.call("POST", base(character) + "/test-scene/choices", choiceBody(next, "listen", 1, 1), true),
                200);
        assertThat(replay.path("epoch").asLong()).isEqualTo(1);
        assertThat(replay.path("relationship").path("familiarity").asInt()).isEqualTo(11);
    }

    @Test
    void startedAndCompletedEventsSurviveConversationDeletion() throws Exception {
        scores(10, 10, "STRANGER");
        var conversation = data(
                        owner.call(
                                "POST",
                                "/api/v1/conversations",
                                Map.of("title", "First", "characterId", character),
                                true),
                        201)
                .path("id")
                .asText();
        UUID attempt = start("test-scene");
        data(owner.call("DELETE", "/api/v1/conversations/" + conversation, null, true), 204);
        assertThat(data(owner.call("GET", base(character) + "/test-scene", null, false), 200)
                        .path("event")
                        .path("attemptId")
                        .asText())
                .isEqualTo(attempt.toString());
        var receipt = data(choose("test-scene", attempt, "speak"), 200);
        var second = data(
                        owner.call(
                                "POST",
                                "/api/v1/conversations",
                                Map.of("title", "Second", "characterId", character),
                                true),
                        201)
                .path("id")
                .asText();
        data(owner.call("DELETE", "/api/v1/conversations/" + second, null, true), 204);
        assertThat(data(choose("test-scene", attempt, "speak"), 200)).isEqualTo(receipt);
    }

    @Test
    void authenticationCsrfOwnershipAndCrossCharacterAttemptsAreEnforced() throws Exception {
        scores(10, 10, "STRANGER");
        UUID attempt = start("test-scene");
        var anonymous = new Client();
        error(anonymous.call("GET", base(character), null, false), 401, "unauthenticated");
        error(
                owner.call("POST", base(character) + "/test-scene/choices", choiceBody(attempt, "speak", 0, 1), false),
                403,
                "csrf_invalid");
        error(
                owner.call("POST", base(character) + "/test-bounded/start", startBody(UUID.randomUUID(), 0, 1), false),
                403,
                "csrf_invalid");
        for (String suffix : List.of("", "/test-scene"))
            error(other.call("GET", base(character) + suffix, null, false), 404, "resource_not_found");
        error(
                other.call("POST", base(character) + "/test-scene/start", startBody(UUID.randomUUID(), 0, 1), true),
                404,
                "resource_not_found");
        error(
                other.call("POST", base(character) + "/test-scene/choices", choiceBody(attempt, "speak", 0, 1), true),
                404,
                "resource_not_found");
        error(
                other.call(
                        "POST", base(otherCharacter) + "/test-scene/choices", choiceBody(attempt, "speak", 0, 1), true),
                409,
                "event_stale_attempt");
        UUID second = createCharacter(owner);
        error(
                owner.call("POST", base(second) + "/test-scene/choices", choiceBody(attempt, "speak", 0, 1), true),
                409,
                "event_stale_attempt");
    }

    @Test
    void versionMismatchesAndMissingRequiredIdentityFieldsAreRejected() throws Exception {
        scores(10, 10, "STRANGER");
        error(
                owner.call("POST", base(character) + "/test-scene/start", startBody(UUID.randomUUID(), 0, 2), true),
                409,
                "event_definition_mismatch");
        error(
                owner.call("POST", base(character) + "/test-scene/start", Map.of("attemptId", UUID.randomUUID()), true),
                400,
                "validation_failed");
        UUID attempt = start("test-scene");
        error(
                owner.call("POST", base(character) + "/test-scene/choices", choiceBody(attempt, "speak", 0, 2), true),
                409,
                "event_definition_mismatch");
        jdbc.update("UPDATE character_event_progress SET definition_version=2 WHERE character_id=?", character);
        error(owner.call("GET", base(character) + "/test-scene", null, false), 409, "event_definition_mismatch");
        error(
                owner.call("POST", base(character) + "/test-scene/choices", choiceBody(attempt, "speak", 0, 2), true),
                409,
                "event_definition_mismatch");
    }

    @Test
    void failedPromotionAndFailedReceiptWriteRollBackCompletionAndRewards() throws Exception {
        UUID threshold = start("test-threshold");
        error(choose("test-threshold", threshold, "choose"), 400, "event_progression_invalid");
        assertThat(state().path("relationship").path("stage").asText()).isEqualTo("STRANGER");
        scores(10, 10, "STRANGER");
        UUID attempt = start("test-scene");
        var before = state();
        jdbc.execute(
                "ALTER TABLE character_event_progress ADD CONSTRAINT test_receipt_failure CHECK (choice_id IS NULL)");
        try {
            error(choose("test-scene", attempt, "speak"), 409, "database_conflict");
            assertThat(state()).isEqualTo(before);
            assertThat(data(owner.call("GET", base(character) + "/test-scene", null, false), 200)
                            .path("event")
                            .path("status")
                            .asText())
                    .isEqualTo("IN_PROGRESS");
        } finally {
            jdbc.execute("ALTER TABLE character_event_progress DROP CONSTRAINT test_receipt_failure");
        }
        data(choose("test-scene", attempt, "speak"), 200);
    }

    @Test
    void concurrentResolutionReplaysReturnOnePersistedReceipt() throws Exception {
        scores(10, 10, "STRANGER");
        UUID attempt = start("test-scene");
        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            var requests = new ArrayList<Future<HttpResponse<String>>>();
            for (int i = 0; i < 6; i++) requests.add(executor.submit(() -> choose("test-scene", attempt, "speak")));
            var receipt = data(requests.getFirst().get(15, TimeUnit.SECONDS), 200);
            for (var request : requests)
                assertThat(data(request.get(15, TimeUnit.SECONDS), 200)).isEqualTo(receipt);
            assertThat(state().path("relationship").path("version").asLong()).isEqualTo(2);
            assertThat(state().path("relationship").path("familiarity").asInt()).isEqualTo(12);
        }
    }

    @Test
    void concurrentConflictingChoicesHaveOneWinnerAndOneReward() throws Exception {
        scores(10, 10, "STRANGER");
        UUID attempt = start("test-scene");
        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            var first = executor.submit(() -> choose("test-scene", attempt, "speak"));
            var second = executor.submit(() -> choose("test-scene", attempt, "listen"));
            var responses = List.of(first.get(15, TimeUnit.SECONDS), second.get(15, TimeUnit.SECONDS));
            assertThat(responses.stream().filter(response -> response.statusCode() == 200))
                    .hasSize(1);
            error(
                    responses.stream()
                            .filter(response -> response.statusCode() != 200)
                            .findFirst()
                            .orElseThrow(),
                    409,
                    "event_resolution_conflict");
            assertThat(state().path("relationship").path("version").asLong()).isEqualTo(2);
        }
    }
}
