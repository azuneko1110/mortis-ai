package com.mortisai;

import static org.assertj.core.api.Assertions.*;

import com.mortisai.generation.*;
import com.mortisai.security.*;
import java.net.*;
import java.net.http.*;
import java.time.Duration;
import java.util.*;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Consumer;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.*;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.annotation.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.*;
import org.springframework.test.util.ReflectionTestUtils;
import org.testcontainers.junit.jupiter.*;
import org.testcontainers.postgresql.PostgreSQLContainer;
import tools.jackson.databind.ObjectMapper;

@Testcontainers
@org.springframework.test.annotation.DirtiesContext(
        classMode = org.springframework.test.annotation.DirtiesContext.ClassMode.AFTER_CLASS)
@SpringBootTest(
        webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = {"mortis.security.cookie-secure=false", "mortis.generation.member-daily-messages=3"})
@Import({AuthTestConfiguration.class, SecurityIT.Providers.class})
class SecurityIT {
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
    FakeProvider provider;

    @Autowired
    LoginLimiter limiter;

    UUID admin, member, adminCharacter, memberCharacter, adminConversation, memberConversation;
    String memberEmail;
    static final String PASSWORD = "disposable-test-passphrase";

    @TestConfiguration
    static class Providers {
        @Bean
        @Primary
        FakeProvider testProvider() {
            return new FakeProvider();
        }
    }

    static class FakeProvider implements LlmProvider {
        final AtomicInteger calls = new AtomicInteger();
        volatile boolean wait;

        public int timeoutSeconds() {
            return 5;
        }

        public void checkConfiguration() {}

        public String generate(
                ConversationContextBuilder.Context context, Cancellation cancellation, Consumer<String> delta) {
            calls.incrementAndGet();
            delta.accept("Fixture reply");
            while (wait && !cancellation.isCancelled())
                try {
                    Thread.sleep(10);
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                    break;
                }
            if (cancellation.isCancelled()) throw new GenerationFailure("cancelled");
            return "Fixture reply";
        }

        public String extract(
                ConversationContextBuilder.Context context, Cancellation cancellation, Map<String, Object> schema) {
            calls.incrementAndGet();
            throw new IllegalStateException("Unexpected extraction");
        }
    }

    @BeforeEach
    void seed() {
        TestDatabase.reset(jdbc, "legacy_import_items", "legacy_import_receipts");
        admin = jdbc.queryForObject("SELECT initial_admin_id FROM installation_state WHERE singleton", UUID.class);
        jdbc.update("UPDATE app_users SET status='ACTIVE',security_version=0 WHERE id=?", admin);
        member = UUID.randomUUID();
        memberEmail = "member-" + member + "@example.test";
        jdbc.update(
                "INSERT INTO app_users(id,email,normalized_email,password_hash,display_name,role,status) VALUES (?,?,?,?,'Member','MEMBER','ACTIVE')",
                member,
                memberEmail,
                memberEmail,
                com.mortisai.installation.InstallationPasswords.encoder().encode(PASSWORD));
        adminCharacter = character(admin);
        memberCharacter = character(member);
        adminConversation = conversation(admin, adminCharacter);
        memberConversation = conversation(member, memberCharacter);
        for (UUID c : List.of(adminConversation, memberConversation))
            jdbc.update(
                    "INSERT INTO messages(id,conversation_id,role,content,created_at) VALUES (?,?,'USER','needle fixture',CURRENT_TIMESTAMP)",
                    UUID.randomUUID(),
                    c);
        provider.calls.set(0);
        provider.wait = false;
        ((Map<?, ?>) ReflectionTestUtils.getField(limiter, "windows")).clear();
    }

    UUID character(UUID owner) {
        UUID id = UUID.randomUUID();
        jdbc.update(
                "INSERT INTO characters(id,owner_id,name,created_at,updated_at) VALUES (?,?,'Fixture',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)",
                id,
                owner);
        return id;
    }

    UUID conversation(UUID owner, UUID character) {
        UUID id = UUID.randomUUID();
        jdbc.update(
                "INSERT INTO conversations(id,owner_id,title,character_id,created_at,updated_at) VALUES (?,?,'Fixture',?,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)",
                id,
                owner,
                character);
        return id;
    }

    final class Client {
        final CookieManager cookies = new CookieManager(null, CookiePolicy.ACCEPT_ALL);
        final HttpClient http = HttpClient.newBuilder().cookieHandler(cookies).build();
        String csrf;

        HttpRequest request(String method, String path, String body, boolean token) {
            var builder = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + path))
                    .timeout(Duration.ofSeconds(10))
                    .header("Content-Type", "application/json");
            if (token && csrf != null) builder.header("X-CSRF-TOKEN", csrf);
            return builder.method(
                            method,
                            body == null
                                    ? HttpRequest.BodyPublishers.noBody()
                                    : HttpRequest.BodyPublishers.ofString(body))
                    .build();
        }

        HttpResponse<String> call(String method, String path, Object body, boolean token) throws Exception {
            return http.send(
                    request(method, path, body == null ? null : json.writeValueAsString(body), token),
                    HttpResponse.BodyHandlers.ofString());
        }

        void csrf() throws Exception {
            var response = call("GET", "/api/auth/csrf", null, false);
            assertThat(response.statusCode()).isEqualTo(200);
            csrf = json.readTree(response.body()).path("token").asText();
        }

        HttpResponse<String> login(String email, String password) throws Exception {
            csrf();
            var response = call("POST", "/api/auth/login", Map.of("email", email, "password", password), true);
            if (response.statusCode() == 200) csrf();
            return response;
        }
    }

    Client member() throws Exception {
        var client = new Client();
        assertThat(client.login(memberEmail, PASSWORD).statusCode()).isEqualTo(200);
        return client;
    }

    Client admin() throws Exception {
        var client = new Client();
        assertThat(client.login("Operator@Example.test", PASSWORD).statusCode()).isEqualTo(200);
        return client;
    }

    @Test
    void realLoginNormalizesEmailRotatesSessionAndReturnsOnlySafeFields() throws Exception {
        var client = new Client();
        client.csrf();
        String before = client.cookies.getCookieStore().getCookies().getFirst().getValue();
        var login = client.call(
                "POST", "/api/auth/login", Map.of("email", "  OPERATOR@EXAMPLE.TEST  ", "password", PASSWORD), true);
        assertThat(login.statusCode()).isEqualTo(200);
        assertThat(client.cookies.getCookieStore().getCookies().getFirst().getValue())
                .isNotEqualTo(before);
        assertThat(json.readTree(login.body()).properties().stream().map(Map.Entry::getKey))
                .containsExactlyInAnyOrder("id", "displayName", "email", "role", "status");
        assertThat(login.body()).doesNotContain("password", "securityVersion", "sessionId");
        assertThat(login.headers().allValues("Set-Cookie").toString()).contains("HttpOnly", "SameSite=Lax", "Path=/");
        assertThat(client.call("GET", "/api/auth/me", null, false).statusCode()).isEqualTo(200);
        assertThat(jdbc.queryForObject(
                        "SELECT count(*) FROM spring_session WHERE principal_name=?", Long.class, admin.toString()))
                .isPositive();
    }

    @Test
    void invalidUnknownAndDisabledCredentialsAreIndistinguishable() throws Exception {
        var client = new Client();
        var wrong = client.login(memberEmail, "wrong passphrase");
        var unknown = client.login("unknown@example.test", PASSWORD);
        jdbc.update("UPDATE app_users SET status='DISABLED' WHERE id=?", member);
        var disabled = client.login(memberEmail, PASSWORD);
        assertThat(wrong.statusCode()).isEqualTo(401);
        assertThat(unknown.statusCode()).isEqualTo(401);
        assertThat(disabled.statusCode()).isEqualTo(401);
        assertThat(wrong.body()).isEqualTo(unknown.body()).isEqualTo(disabled.body());
    }

    @Test
    void csrfProtectsLoginMutationsAndLogoutAndCannotCrossSessions() throws Exception {
        var anonymous = new Client();
        assertThat(anonymous
                        .call("POST", "/api/auth/login", Map.of("email", memberEmail, "password", PASSWORD), false)
                        .statusCode())
                .isEqualTo(403);
        var client = member();
        assertThat(client.call("POST", "/api/v1/characters", Map.of("name", "Test"), false)
                        .statusCode())
                .isEqualTo(403);
        String correct = client.csrf;
        client.csrf = "invalid";
        assertThat(client.call("POST", "/api/auth/logout", null, true).statusCode())
                .isEqualTo(403);
        var other = new Client();
        other.csrf();
        client.csrf = other.csrf;
        assertThat(client.call("POST", "/api/auth/logout", null, true).statusCode())
                .isEqualTo(403);
        client.csrf = correct;
        assertThat(client.call("GET", "/api/auth/me", null, false).statusCode()).isEqualTo(200);
        assertThat(client.call("POST", "/api/auth/logout", null, true).statusCode())
                .isEqualTo(204);
        assertThat(client.call("GET", "/api/auth/me", null, false).statusCode()).isEqualTo(401);
    }

    @Test
    void logoutInvalidatesTheStoredSessionAndReplayedCookie() throws Exception {
        var client = member();
        String cookie = client.cookies.getCookieStore().getCookies().getFirst().toString();
        assertThat(client.call("POST", "/api/auth/logout", null, true).statusCode())
                .isEqualTo(204);
        var replay = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + "/api/auth/me"))
                .header("Cookie", cookie)
                .GET()
                .build();
        assertThat(HttpClient.newHttpClient()
                        .send(replay, HttpResponse.BodyHandlers.ofString())
                        .statusCode())
                .isEqualTo(401);
        assertThat(jdbc.queryForObject(
                        "SELECT count(*) FROM spring_session WHERE principal_name=?", Long.class, member.toString()))
                .isZero();
    }

    @Test
    void disabledVersionChangedAndExpiredSessionsAreRejected() throws Exception {
        var client = member();
        jdbc.update("UPDATE app_users SET security_version=security_version+1 WHERE id=?", member);
        assertThat(client.call("GET", "/api/auth/me", null, false).statusCode()).isEqualTo(401);
        assertThat(client.login(memberEmail, PASSWORD).statusCode()).isEqualTo(200);
        jdbc.update(
                "UPDATE spring_session SET expiry_time=0,last_access_time=0 WHERE principal_name=?", member.toString());
        assertThat(client.call("GET", "/api/auth/me", null, false).statusCode()).isEqualTo(401);
        assertThat(client.login(memberEmail, PASSWORD).statusCode()).isEqualTo(200);
        jdbc.update("UPDATE app_users SET status='DISABLED' WHERE id=?", member);
        assertThat(client.call("GET", "/api/v1/characters", null, false).statusCode())
                .isEqualTo(401);
    }

    @Test
    void failedLoginAttemptsAreBounded() throws Exception {
        var client = new Client();
        client.csrf();
        for (int i = 0; i < 6; i++) {
            var request = HttpRequest.newBuilder(
                            client.request(
                                    "POST",
                                    "/api/auth/login",
                                    json.writeValueAsString(
                                            Map.of("email", "missing@example.test", "password", PASSWORD)),
                                    true),
                            (name, value) -> true)
                    .header("X-Forwarded-For", "198.51.100." + i)
                    .build();
            assertThat(client.http
                            .send(request, HttpResponse.BodyHandlers.ofString())
                            .statusCode())
                    .isEqualTo(401);
        }
        assertThat(client.call(
                                "POST",
                                "/api/auth/login",
                                Map.of("email", "missing@example.test", "password", PASSWORD),
                                true)
                        .statusCode())
                .isEqualTo(429);
    }

    @Test
    void anonymousReadsCannotExposeAnyPrivateEndpoint() throws Exception {
        var client = new Client();
        for (String path : List.of(
                "/api/auth/me",
                "/api/v1/characters",
                "/api/v1/conversations",
                "/api/v1/characters/" + adminCharacter + "/portraits/DEFAULT",
                "/api/v1/messages/search?q=needle",
                "/api/v1/conversations/" + adminConversation + "/export"))
            assertThat(client.call("GET", path, null, false).statusCode())
                    .as(path)
                    .isEqualTo(401);
    }

    @Test
    void visitorsReadTheGalleryWithoutASessionButCannotChangeIt() throws Exception {
        var visitor = new Client();
        var page = visitor.call("GET", "/api/v1/gallery", null, false);
        assertThat(page.statusCode()).isEqualTo(200);
        assertThat(page.headers().firstValue("Set-Cookie")).isEmpty();
        String image = "/api/v1/gallery/" + UUID.randomUUID();
        assertThat(visitor.call("GET", image, null, false).statusCode()).isEqualTo(404);
        visitor.csrf();
        assertThat(visitor.call("DELETE", image, null, true).statusCode()).isEqualTo(401);
        assertThat(visitor.call("POST", "/api/v1/gallery", null, true).statusCode())
                .isEqualTo(401);
    }

    @Test
    void membersCanManageTheirCharactersButNeitherRoleBypassesOwnership() throws Exception {
        var member = member();
        var admin = admin();
        var input = Map.of("name", "Owned", "description", "", "personality", "", "systemPrompt", "");
        var created = member.call("POST", "/api/v1/characters", input, true);
        assertThat(created.statusCode()).isEqualTo(201);
        String id = json.readTree(created.body()).path("id").asText();
        assertThat(jdbc.queryForObject("SELECT owner_id FROM characters WHERE id=?", UUID.class, UUID.fromString(id)))
                .isEqualTo(this.member);
        assertThat(member.call("PUT", "/api/v1/characters/" + id, input, true).statusCode())
                .isEqualTo(200);
        assertThat(member.call("PUT", "/api/v1/characters/" + adminCharacter, input, true)
                        .statusCode())
                .isEqualTo(404);
        assertThat(admin.call("GET", "/api/v1/characters/" + memberCharacter, null, false)
                        .statusCode())
                .isEqualTo(404);
        assertThat(member.call("POST", "/api/v1/portraits/cleanup", null, true).statusCode())
                .isEqualTo(403);
        assertThat(admin.call("POST", "/api/v1/portraits/cleanup", null, true).statusCode())
                .isEqualTo(200);
        assertThat(member.call("POST", "/api/v1/characters", Map.of("name", "Forged", "ownerId", this.admin), true)
                        .statusCode())
                .isEqualTo(400);
        assertThat(member.call("DELETE", "/api/v1/characters/" + id, null, true).statusCode())
                .isEqualTo(204);
    }

    @Test
    void indirectResourcesSearchAndExportsStayPrivate() throws Exception {
        var client = member();
        String character = "/api/v1/characters/" + adminCharacter,
                conversation = "/api/v1/conversations/" + adminConversation;
        for (String path : List.of(
                character,
                character + "/memories",
                character + "/memory-settings",
                character + "/memory-capabilities",
                character + "/lore",
                character + "/state",
                character + "/state/refresh",
                character + "/state/evaluations",
                character + "/portraits",
                character + "/portraits/DEFAULT",
                conversation,
                conversation + "/messages",
                conversation + "/messages/window",
                conversation + "/summary",
                conversation + "/summary-settings",
                conversation + "/summary-generations",
                conversation + "/export?format=json",
                conversation + "/export?format=markdown"))
            assertThat(client.call("GET", path, null, false).statusCode())
                    .as(path)
                    .isEqualTo(404);
        assertThat(client.call(
                                "GET",
                                "/api/v1/messages/search?q=needle&scope=CURRENT_CONVERSATION&conversationId="
                                        + adminConversation,
                                null,
                                false)
                        .statusCode())
                .isEqualTo(404);
        for (String path : List.of(
                "characters?characterId=" + adminCharacter,
                "characters?conversationId=" + adminConversation,
                "conversations?conversationId=" + adminConversation)) {
            var response = client.call("GET", "/api/v1/navigation/" + path, null, false);
            assertThat(response.statusCode()).isEqualTo(200);
            assertThat(response.body())
                    .doesNotContain(adminCharacter.toString(), adminConversation.toString())
                    .contains(memberConversation.toString());
        }
        var search = client.call("GET", "/api/v1/messages/search?q=needle", null, false);
        assertThat(search.statusCode()).isEqualTo(200);
        assertThat(search.body()).contains(memberConversation.toString()).doesNotContain(adminConversation.toString());
        assertThat(client.call(
                                "GET",
                                "/api/v1/conversations/" + memberConversation + "/export?format=json",
                                null,
                                false)
                        .statusCode())
                .isEqualTo(200);
        assertThat(client.call("GET", "/api/v1/characters", null, false).body())
                .doesNotContain(adminCharacter.toString());
        assertThat(client.call("GET", "/api/v1/conversations", null, false).body())
                .doesNotContain(adminConversation.toString());
    }

    @Test
    void mixedParentChildIdsAndForeignCharacterReferencesAreRejected() throws Exception {
        UUID memory = UUID.randomUUID(), lore = UUID.randomUUID();
        jdbc.update(
                "INSERT INTO character_memories(id,character_id,category,content,normalized_content,source,created_at,updated_at) VALUES (?,?,'OTHER','Fixture','fixture','MANUAL',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)",
                memory,
                adminCharacter);
        jdbc.update(
                "INSERT INTO character_lore_entries(id,character_id,name,content,activation_mode) VALUES (?,?,'Fixture','Fixture','ALWAYS')",
                lore,
                adminCharacter);
        var client = member();
        assertThat(client.call("DELETE", "/api/v1/characters/" + memberCharacter + "/memories/" + memory, null, true)
                        .statusCode())
                .isEqualTo(404);
        assertThat(client.call(
                                "DELETE",
                                "/api/v1/characters/" + memberCharacter + "/lore/" + lore + "?version=0",
                                null,
                                true)
                        .statusCode())
                .isEqualTo(404);
        assertThat(client.call(
                                "POST",
                                "/api/v1/conversations",
                                Map.of("title", "Fixture", "characterId", adminCharacter),
                                true)
                        .statusCode())
                .isEqualTo(400);
        UUID message =
                jdbc.queryForObject("SELECT id FROM messages WHERE conversation_id=?", UUID.class, adminConversation);
        assertThat(client.call(
                                "GET",
                                "/api/v1/conversations/" + memberConversation + "/messages/window?target=" + message,
                                null,
                                false)
                        .statusCode())
                .isEqualTo(404);
    }

    @Test
    void identicalLegacyImportsAreIndependentAndReplayNeverCrossesOwners() throws Exception {
        var at = java.time.Instant.parse("2026-01-01T00:00:00Z");
        var snapshot = new com.mortisai.legacyimport.LegacySnapshot(
                1,
                List.of(new com.mortisai.legacyimport.LegacySnapshot.LegacyCharacter(
                        "browser-character", "Fixture", "", "moon", "", "", at, at)),
                List.of(),
                List.of());
        var admin = admin();
        var member = member();
        String path = "/api/v1/imports/legacy";
        var first = admin.call("POST", path, snapshot, true);
        var second = member.call("POST", path, snapshot, true);
        assertThat(first.statusCode()).isEqualTo(201);
        assertThat(second.statusCode()).isEqualTo(201);
        UUID firstId = UUID.fromString(
                json.readTree(first.body()).path("characters").get(0).path("id").asText());
        UUID secondId = UUID.fromString(json.readTree(second.body())
                .path("characters")
                .get(0)
                .path("id")
                .asText());
        assertThat(firstId).isNotEqualTo(secondId);
        var replay = member.call("POST", path, snapshot, true);
        assertThat(replay.statusCode()).isEqualTo(200);
        assertThat(replay.body()).contains(secondId.toString()).doesNotContain(firstId.toString());
        assertThat(admin.call("DELETE", "/api/v1/characters/" + firstId, null, true)
                        .statusCode())
                .isEqualTo(204);
        assertThat(admin.call("POST", path, snapshot, true).statusCode()).isEqualTo(200);
        jdbc.update("UPDATE legacy_import_receipts SET response=? WHERE owner_id=?", first.body(), this.member);
        var corrupted = member.call("POST", path, snapshot, true);
        assertThat(corrupted.statusCode()).isEqualTo(409);
        assertThat(corrupted.body()).doesNotContain(firstId.toString());
    }

    @Test
    void foreignRelationshipReadsWritesResetAndPaidOperationsAreRejectedBeforeProviderWork() throws Exception {
        var client = member();
        var owner = admin();
        String character = "/api/v1/characters/" + adminCharacter,
                conversation = "/api/v1/conversations/" + adminConversation;
        var state = Map.of(
                "familiarity",
                15,
                "trust",
                20,
                "stage",
                "ACQUAINTANCE",
                "mood",
                "CALM",
                "intensity",
                30,
                "mode",
                "LLM_ASSISTED",
                "relationshipVersion",
                0,
                "emotionVersion",
                0,
                "settingsVersion",
                0);
        assertThat(owner.call("PUT", character + "/state", state, true).statusCode())
                .isEqualTo(200);
        var owned = owner.call("GET", character + "/state", null, false);
        assertThat(owned.statusCode()).isEqualTo(200);
        assertThat(json.readTree(owned.body())
                        .path("relationship")
                        .path("familiarity")
                        .asInt())
                .isEqualTo(15);
        assertThat(client.call("GET", "/api/v1/characters/" + memberCharacter + "/state", null, false)
                        .statusCode())
                .isEqualTo(200);
        assertThat(client.call("GET", character + "/state", null, false).statusCode())
                .isEqualTo(404);
        assertThat(client.call("GET", character + "/state/evaluations", null, false)
                        .statusCode())
                .isEqualTo(404);
        var versions = Map.of("relationshipVersion", 1, "emotionVersion", 1, "settingsVersion", 1);
        var foreignWrite = new HashMap<String, Object>(state);
        foreignWrite.putAll(versions);
        assertThat(client.call("PUT", character + "/state", foreignWrite, true).statusCode())
                .isEqualTo(404);
        assertThat(client.call("POST", character + "/state/reset", versions, true)
                        .statusCode())
                .isEqualTo(404);
        for (String path : List.of(
                character + "/memory-extractions",
                character + "/state/evaluations",
                conversation + "/summary-generations"))
            assertThat(client.call("POST", path, Map.of("requestId", UUID.randomUUID()), true)
                            .statusCode())
                    .as(path)
                    .isEqualTo(404);
        assertThat(client.call("POST", character + "/memory-embeddings/backfill", null, true)
                        .statusCode())
                .isEqualTo(404);
        assertThat(client.call(
                                "POST",
                                conversation + "/generate",
                                Map.of("requestId", UUID.randomUUID(), "content", "Fixture"),
                                true)
                        .statusCode())
                .isEqualTo(404);
        assertThat(client.call("DELETE", conversation + "/generations/" + UUID.randomUUID(), null, true)
                        .statusCode())
                .isEqualTo(404);
        var anonymous = new Client();
        anonymous.csrf();
        assertThat(anonymous
                        .call(
                                "POST",
                                conversation + "/generate",
                                Map.of("requestId", UUID.randomUUID(), "content", "Fixture"),
                                true)
                        .statusCode())
                .isEqualTo(401);
        assertThat(json.readTree(
                        owner.call("GET", character + "/state", null, false).body()))
                .isEqualTo(json.readTree(owned.body()));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM character_state_evaluations", Integer.class))
                .isZero();
        assertThat(provider.calls).hasValue(0);
    }

    @Test
    void anotherOwnersCompletedConversationsCannotQualifyACharacterForEvaluation() throws Exception {
        var owner = admin();
        var other = member();
        var optIn = Map.of(
                "familiarity",
                0,
                "trust",
                0,
                "stage",
                "STRANGER",
                "mood",
                "NEUTRAL",
                "intensity",
                0,
                "mode",
                "LLM_ASSISTED",
                "relationshipVersion",
                0,
                "emotionVersion",
                0,
                "settingsVersion",
                0);
        String owned = "/api/v1/characters/" + adminCharacter + "/state",
                foreign = "/api/v1/characters/" + memberCharacter + "/state";
        assertThat(owner.call("PUT", owned, optIn, true).statusCode()).isEqualTo(200);
        assertThat(other.call("PUT", foreign, optIn, true).statusCode()).isEqualTo(200);
        for (int turn = 0; turn < 3; turn++) {
            var generated = other.call(
                    "POST",
                    "/api/v1/conversations/" + memberConversation + "/generate",
                    Map.of("requestId", UUID.randomUUID(), "content", "Owned completed turn " + turn),
                    true);
            assertThat(generated.statusCode()).isEqualTo(200);
            assertThat(generated.body()).contains("event:completed");
        }
        assertThat(jdbc.queryForObject("SELECT count(*) FROM chat_generations WHERE status='completed'", Integer.class))
                .isEqualTo(3);
        assertThat(owner.call("POST", owned + "/evaluations", Map.of("requestId", UUID.randomUUID()), true)
                        .statusCode())
                .isEqualTo(400);
        for (var read : List.of(owner.call("GET", owned, null, false), other.call("GET", foreign, null, false))) {
            assertThat(read.statusCode()).isEqualTo(200);
            var relationship = json.readTree(read.body()).path("relationship");
            assertThat(relationship.path("familiarity").asInt()).isZero();
            assertThat(relationship.path("trust").asInt()).isZero();
            assertThat(relationship.path("stage").asText()).isEqualTo("STRANGER");
        }
        assertThat(jdbc.queryForObject(
                        "SELECT count(*) FROM character_state_evaluations WHERE character_id=?",
                        Integer.class,
                        adminCharacter))
                .isZero();
        // The member's own opted-in character evaluates automatically after its three turns; wait for that
        // background job (the fake provider rejects extraction) before counting provider calls.
        String settled =
                "SELECT count(*) FROM character_state_evaluations WHERE character_id=? AND status NOT IN ('queued','running')";
        for (int i = 0; i < 200 && jdbc.queryForObject(settled, Integer.class, memberCharacter) < 1; i++)
            Thread.sleep(10);
        assertThat(jdbc.queryForObject(settled, Integer.class, memberCharacter)).isEqualTo(1);
        // Three replies, plus at most one extraction for the member's own evaluation; none for the admin's.
        assertThat(provider.calls.get()).isBetween(3, 4);
    }

    @Test
    void authenticatedSseReplaysOnlyOwnedReceiptsAndNamespacesClientKeys() throws Exception {
        var member = member();
        var admin = admin();
        UUID key = UUID.randomUUID();
        var body = Map.of("requestId", key, "content", "Fixture");
        String own = "/api/v1/conversations/" + memberConversation + "/generate",
                other = "/api/v1/conversations/" + adminConversation + "/generate";
        var first = member.call("POST", own, body, true);
        assertThat(first.statusCode()).isEqualTo(200);
        assertThat(first.body()).contains("event:started", "event:delta", "event:completed", key.toString());
        assertThat(member.call("POST", own, body, true).body())
                .contains("event:started", "event:completed", key.toString());
        assertThat(provider.calls).hasValue(1);
        assertThat(member.call("POST", other, body, true).statusCode()).isEqualTo(404);
        assertThat(admin.call("POST", other, body, true).statusCode()).isEqualTo(200);
        assertThat(provider.calls).hasValue(2);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM chat_generations", Long.class))
                .isEqualTo(2);
    }

    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.ValueSource(strings = {"disabled", "expired", "version", "logout"})
    void sessionRevocationStopsAnActiveStreamWithoutPersistingAssistantText(String reason) throws Exception {
        var client = member();
        provider.wait = true;
        String path = "/api/v1/conversations/" + memberConversation + "/generate";
        var response = client.http.send(
                client.request(
                        "POST",
                        path,
                        json.writeValueAsString(Map.of("requestId", UUID.randomUUID(), "content", "Fixture")),
                        true),
                HttpResponse.BodyHandlers.ofInputStream());
        assertThat(response.statusCode()).isEqualTo(200);
        switch (reason) {
            case "disabled" -> jdbc.update("UPDATE app_users SET status='DISABLED' WHERE id=?", member);
            case "expired" ->
                jdbc.update(
                        "UPDATE spring_session SET expiry_time=0,last_access_time=0 WHERE principal_name=?",
                        member.toString());
            case "version" ->
                jdbc.update("UPDATE app_users SET security_version=security_version+1 WHERE id=?", member);
            case "logout" -> {
                assertThat(client.call("POST", "/api/auth/logout", null, true).statusCode())
                        .isEqualTo(204);
            }
        }
        try (var stream = response.body()) {
            assertThat(new String(stream.readAllBytes(), java.nio.charset.StandardCharsets.UTF_8))
                    .contains("cancelled")
                    .doesNotContain("event:completed");
        }
        assertThat(jdbc.queryForObject(
                        "SELECT count(*) FROM messages WHERE conversation_id=? AND role='ASSISTANT'",
                        Long.class,
                        memberConversation))
                .isZero();
    }

    @Test
    void batchedHeartbeatCancelsOnlyTheRevokedUsersStream() throws Exception {
        var memberClient = member();
        var adminClient = admin();
        provider.wait = true;
        String body = json.writeValueAsString(Map.of("requestId", UUID.randomUUID(), "content", "Fixture"));
        var memberStream = memberClient.http.send(
                memberClient.request("POST", "/api/v1/conversations/" + memberConversation + "/generate", body, true),
                HttpResponse.BodyHandlers.ofInputStream());
        var adminStream = adminClient.http.send(
                adminClient.request(
                        "POST",
                        "/api/v1/conversations/" + adminConversation + "/generate",
                        json.writeValueAsString(Map.of("requestId", UUID.randomUUID(), "content", "Fixture")),
                        true),
                HttpResponse.BodyHandlers.ofInputStream());
        assertThat(memberStream.statusCode()).isEqualTo(200);
        assertThat(adminStream.statusCode()).isEqualTo(200);
        for (int i = 0; i < 200 && provider.calls.get() < 2; i++) Thread.sleep(10);
        assertThat(provider.calls).hasValue(2);

        jdbc.update("UPDATE app_users SET status='DISABLED' WHERE id=?", member);
        try (var stream = memberStream.body()) {
            // "cancelled" (heartbeat), not "timeout" (the 5 s provider deadline).
            assertThat(new String(stream.readAllBytes(), java.nio.charset.StandardCharsets.UTF_8))
                    .contains("cancelled")
                    .doesNotContain("timeout")
                    .doesNotContain("event:completed");
        }
        Thread.sleep(1500); // At least one more heartbeat sees the still-valid admin session.
        provider.wait = false;
        try (var stream = adminStream.body()) {
            assertThat(new String(stream.readAllBytes(), java.nio.charset.StandardCharsets.UTF_8))
                    .contains("event:completed")
                    .doesNotContain("cancelled");
        }
    }

    @Test
    void corsDoesNotTrustWildcardOriginsOrForwardedClientAddresses() throws Exception {
        var request = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + "/api/auth/csrf"))
                .header("Origin", "https://untrusted.example")
                .header("Access-Control-Request-Method", "POST")
                .method("OPTIONS", HttpRequest.BodyPublishers.noBody())
                .build();
        var response = HttpClient.newHttpClient().send(request, HttpResponse.BodyHandlers.ofString());
        assertThat(response.statusCode()).isEqualTo(403);
        assertThat(response.headers().firstValue("Access-Control-Allow-Origin")).isEmpty();
    }

    @Test
    void completeResetRequiresOwnerAndCsrfAndPreservesOtherAccountsChat() throws Exception {
        var memberClient = member();
        var adminClient = admin();
        var expected = Map.of("relationshipVersion", 0, "emotionVersion", 0, "settingsVersion", 0);
        var path = "/api/v1/characters/" + adminCharacter + "/reset";
        assertThat(memberClient.call("POST", path, expected, true).statusCode()).isEqualTo(404);
        assertThat(adminClient.call("POST", path, expected, false).statusCode()).isEqualTo(403);
        assertThat(adminClient.call("POST", path, expected, true).statusCode()).isEqualTo(200);
        assertThat(adminClient
                        .call("GET", "/api/v1/conversations/" + adminConversation, null, false)
                        .statusCode())
                .isEqualTo(404);
        assertThat(memberClient
                        .call("GET", "/api/v1/conversations/" + memberConversation + "/messages", null, false)
                        .body())
                .contains("needle fixture");
    }

    private String generate(Client client, UUID conversation, UUID requestId, String content) throws Exception {
        var response = client.call(
                "POST",
                "/api/v1/conversations/" + conversation + "/generate",
                Map.of("requestId", requestId, "content", content),
                true);
        assertThat(response.statusCode()).isEqualTo(200);
        return response.body();
    }

    @Test
    void membersHaveADailyMessageLimitThatDeletingAConversationDoesNotReset() throws Exception {
        var client = member();
        UUID first = UUID.randomUUID();
        assertThat(generate(client, memberConversation, first, "One")).contains("event:completed");
        // Replaying a finished reply calls no provider and is free.
        assertThat(generate(client, memberConversation, first, "One")).contains("event:completed");
        for (String text : List.of("Two", "Three"))
            assertThat(generate(client, memberConversation, UUID.randomUUID(), text))
                    .contains("event:completed");
        assertThat(client.call("DELETE", "/api/v1/conversations/" + memberConversation, null, true)
                        .statusCode())
                .isEqualTo(204);
        UUID next = conversation(member, memberCharacter);
        assertThat(generate(client, next, UUID.randomUUID(), "Four"))
                .contains("event:error", "\"code\":\"dailyLimit\"", "\"userPersisted\":false");
        assertThat(provider.calls).hasValue(3);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM messages WHERE conversation_id=?", Integer.class, next))
                .isZero();
        jdbc.update("UPDATE daily_message_usage SET usage_date=usage_date-1 WHERE user_id=?", member);
        assertThat(generate(client, next, UUID.randomUUID(), "Tomorrow")).contains("event:completed");

        var admin = admin();
        for (int i = 0; i < 4; i++)
            assertThat(generate(admin, adminConversation, UUID.randomUUID(), "Admin " + i))
                    .contains("event:completed");
    }

    @Test
    void changingThePasswordNeedsTheCurrentOneAndEndsEverySession() throws Exception {
        var client = member();
        var otherDevice = member();
        String path = "/api/auth/password", replacement = "replacement-passphrase";
        assertThat(client.call("POST", path, Map.of("currentPassword", PASSWORD, "newPassword", replacement), false)
                        .statusCode())
                .isEqualTo(403);
        for (var invalid : List.of(
                List.of("wrong passphrase!", replacement, "currentPassword"),
                List.of(PASSWORD, "too short", "newPassword"),
                List.of(PASSWORD, PASSWORD, "newPassword"))) {
            var response = client.call(
                    "POST", path, Map.of("currentPassword", invalid.get(0), "newPassword", invalid.get(1)), true);
            assertThat(response.statusCode()).isEqualTo(400);
            assertThat(json.readTree(response.body()).path("errors").has(invalid.get(2)))
                    .isTrue();
            assertThat(response.body()).doesNotContain(invalid.get(0), invalid.get(1));
        }
        assertThat(client.call("GET", "/api/auth/me", null, false).statusCode()).isEqualTo(200);
        assertThat(client.call("POST", path, Map.of("currentPassword", PASSWORD, "newPassword", replacement), true)
                        .statusCode())
                .isEqualTo(204);
        assertThat(client.call("GET", "/api/auth/me", null, false).statusCode()).isEqualTo(401);
        assertThat(otherDevice.call("GET", "/api/auth/me", null, false).statusCode())
                .isEqualTo(401);
        assertThat(new Client().login(memberEmail, PASSWORD).statusCode()).isEqualTo(401);
        assertThat(new Client().login(memberEmail, replacement).statusCode()).isEqualTo(200);
        var anonymous = new Client();
        anonymous.csrf();
        assertThat(anonymous
                        .call("POST", path, Map.of("currentPassword", replacement, "newPassword", PASSWORD), true)
                        .statusCode())
                .isEqualTo(401);
    }

    @Test
    void passwordGuessesThroughASessionAreBounded() throws Exception {
        var client = member();
        var guess = Map.of("currentPassword", "wrong passphrase!", "newPassword", "replacement-passphrase");
        for (int i = 0; i < 5; i++)
            assertThat(client.call("POST", "/api/auth/password", guess, true).statusCode())
                    .isEqualTo(400);
        assertThat(client.call("POST", "/api/auth/password", guess, true).statusCode())
                .isEqualTo(429);
    }

    @Test
    void operatorAccountCommandsCreateResetDisableAndEnable() throws Exception {
        var accounts = new com.mortisai.installation.MemberAccounts(jdbc.getDataSource());
        String email = "Friend-" + UUID.randomUUID() + "@Example.test";
        accounts.create(email, "Friend", PASSWORD.toCharArray());
        assertThatThrownBy(() -> accounts.create(email.toLowerCase(Locale.ROOT), "Again", PASSWORD.toCharArray()))
                .isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> accounts.create("other@example.test", "Other", "short".toCharArray()))
                .isInstanceOf(IllegalArgumentException.class);

        var friend = new Client();
        var signedIn = friend.login(email, PASSWORD);
        assertThat(signedIn.statusCode()).isEqualTo(200);
        assertThat(json.readTree(signedIn.body()).path("role").asText()).isEqualTo("MEMBER");
        assertThat(friend.call("GET", "/api/v1/characters", null, false).body()).isEqualTo("[]");

        accounts.resetPassword(email, "operator-reset-passphrase".toCharArray());
        assertThat(friend.call("GET", "/api/auth/me", null, false).statusCode()).isEqualTo(401);
        assertThat(friend.login(email, PASSWORD).statusCode()).isEqualTo(401);
        assertThat(friend.login(email, "operator-reset-passphrase").statusCode())
                .isEqualTo(200);

        accounts.setActive(email, false);
        assertThat(friend.call("GET", "/api/auth/me", null, false).statusCode()).isEqualTo(401);
        assertThat(friend.login(email, "operator-reset-passphrase").statusCode())
                .isEqualTo(401);
        accounts.setActive(email, true);
        assertThat(friend.login(email, "operator-reset-passphrase").statusCode())
                .isEqualTo(200);

        assertThatThrownBy(() -> accounts.setActive("operator@example.test", false))
                .isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> accounts.resetPassword("missing@example.test", PASSWORD.toCharArray()))
                .isInstanceOf(IllegalStateException.class);
    }

    @Test
    void onlyAdministratorsTakePublicCharactersDown() throws Exception {
        jdbc.update("UPDATE characters SET published_at=CURRENT_TIMESTAMP WHERE id=?", adminCharacter);
        String path = "/api/admin/public-characters/" + adminCharacter;
        var member = member();
        assertThat(member.call("GET", "/api/v1/public-characters/" + adminCharacter, null, false)
                        .statusCode())
                .isEqualTo(200);
        assertThat(member.call("DELETE", path, null, true).statusCode()).isEqualTo(403);
        assertThat(admin().call("DELETE", path, null, true).statusCode()).isEqualTo(204);
        assertThat(new Client()
                        .call("GET", "/api/v1/public-characters", null, false)
                        .statusCode())
                .isEqualTo(401);
    }

    @Test
    void guestAccessIsOffUnlessConfigured() throws Exception {
        var visitor = new Client();
        visitor.csrf();
        assertThat(visitor.call("GET", "/api/auth/guest", null, false).body()).contains("false");
        assertThat(visitor.call("GET", "/api/v1/public-characters", null, false).statusCode())
                .isEqualTo(401);
        var refused = visitor.call("POST", "/api/auth/guest", null, true);
        assertThat(refused.statusCode()).isEqualTo(403);
        assertThat(refused.body()).contains("guest_access_disabled");
        assertThat(visitor.call("POST", "/api/auth/guest", null, false).body()).contains("csrf_invalid");
    }
}
