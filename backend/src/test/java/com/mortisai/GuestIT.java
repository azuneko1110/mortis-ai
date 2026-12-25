package com.mortisai;

import static org.assertj.core.api.Assertions.*;

import com.mortisai.character.CharacterService;
import com.mortisai.character.dto.CharacterRequest;
import com.mortisai.guest.*;
import com.mortisai.portrait.*;
import com.mortisai.security.*;
import java.net.*;
import java.net.http.*;
import java.nio.file.*;
import java.time.Duration;
import java.util.*;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.context.*;
import org.testcontainers.junit.jupiter.*;
import org.testcontainers.postgresql.PostgreSQLContainer;
import tools.jackson.databind.*;

@Testcontainers
@org.springframework.test.annotation.DirtiesContext(
        classMode = org.springframework.test.annotation.DirtiesContext.ClassMode.AFTER_CLASS)
@SpringBootTest(
        webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = {
            "mortis.security.cookie-secure=false",
            "mortis.security.trust-client-ip-header=true",
            "mortis.guest.enabled=true",
            "mortis.guest.daily-messages=2",
            "mortis.guest.network-daily-messages=3",
            "mortis.guest.total-daily-messages=4",
            "mortis.guest.network-daily-guests=2",
            "mortis.guest.max-characters=2"
        })
@Import({AuthTestConfiguration.class, SecurityIT.Providers.class})
class GuestIT {
    @Container
    static final PostgreSQLContainer postgres = new PostgreSQLContainer(
            org.testcontainers.utility.DockerImageName.parse("pgvector/pgvector:0.8.7-pg17-trixie")
                    .asCompatibleSubstituteFor("postgres"));

    static final Path files = temporary();

    static Path temporary() {
        try {
            return Files.createTempDirectory("mortis-guest-it-");
        } catch (Exception e) {
            throw new RuntimeException(e);
        }
    }

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry p) {
        p.add("spring.datasource.url", postgres::getJdbcUrl);
        p.add("spring.datasource.username", postgres::getUsername);
        p.add("spring.datasource.password", postgres::getPassword);
        p.add("mortis.portraits.directory", files::toString);
    }

    @LocalServerPort
    int port;

    @Autowired
    JdbcTemplate jdbc;

    @Autowired
    ObjectMapper json;

    @Autowired
    CharacterService characters;

    @Autowired
    PortraitService portraits;

    @Autowired
    GuestCleanup cleanup;

    @Autowired
    SecurityIT.FakeProvider provider;

    UUID published;
    static final String HOME = "203.0.113.7", OFFICE = "198.51.100.9";

    @BeforeEach
    void seed() {
        TestDatabase.reset(jdbc, "guest_daily_usage", "guest_network_keys");
        jdbc.update("DELETE FROM app_users WHERE role='GUEST'");
        provider.calls.set(0);
        var admin = jdbc.queryForObject("SELECT initial_admin_id FROM installation_state WHERE singleton", UUID.class);
        published = as(new CurrentUser.Identity(admin, "ADMIN", 0, "fixture"), () -> {
            var id = characters
                    .create(new CharacterRequest("Luna", "Quiet", "moon", "Kind", "Be brief"))
                    .id();
            for (String expression : List.of("DEFAULT", "HAPPY"))
                portraits.upload(
                        id,
                        expression,
                        new MockMultipartFile("file", "private.png", "image/png", ChatImageIT.png(600, 900)));
            characters.publish(id);
            return id;
        });
    }

    static <T> T as(CurrentUser.Identity identity, java.util.function.Supplier<T> task) {
        var result = new AtomicReference<T>();
        CurrentUser.runAs(identity, () -> result.set(task.get()));
        return result.get();
    }

    final class Client {
        final CookieManager cookies = new CookieManager(null, CookiePolicy.ACCEPT_ALL);
        final HttpClient http = HttpClient.newBuilder().cookieHandler(cookies).build();
        final String address;
        String csrf;

        Client(String address) {
            this.address = address;
        }

        HttpResponse<String> call(String method, String path, Object body) throws Exception {
            var request = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + path))
                    .timeout(Duration.ofSeconds(20))
                    .header("Content-Type", "application/json")
                    .header("X-Mortis-Client-IP", address)
                    .method(
                            method,
                            body == null
                                    ? HttpRequest.BodyPublishers.noBody()
                                    : HttpRequest.BodyPublishers.ofString(json.writeValueAsString(body)));
            if (csrf != null) request.header("X-CSRF-TOKEN", csrf);
            return http.send(request.build(), HttpResponse.BodyHandlers.ofString());
        }

        JsonNode read(String method, String path, Object body, int status) throws Exception {
            var response = call(method, path, body);
            assertThat(response.statusCode()).as(path + " " + response.body()).isEqualTo(status);
            return json.readTree(response.body());
        }

        void csrf() throws Exception {
            csrf = read("GET", "/api/auth/csrf", null, 200).path("token").asText();
        }

        HttpResponse<String> enter() throws Exception {
            csrf();
            var response = call("POST", "/api/auth/guest", null);
            if (response.statusCode() == 200) csrf();
            return response;
        }

        JsonNode chat() throws Exception {
            return read("POST", "/api/v1/public-characters/" + published + "/chats", Map.of("title", "Luna"), 200);
        }

        String say(String conversation, String text) throws Exception {
            return call(
                            "POST",
                            "/api/v1/conversations/" + conversation + "/generate",
                            Map.of("requestId", UUID.randomUUID(), "content", text))
                    .body();
        }

        int remaining() throws Exception {
            return read("GET", "/api/auth/me", null, 200)
                    .path("guestReplies")
                    .path("remaining")
                    .asInt();
        }
    }

    Client guest(String address) throws Exception {
        var client = new Client(address);
        assertThat(client.enter().statusCode()).isEqualTo(200);
        return client;
    }

    @Test
    void visitorsReadPublicCharactersButNothingElseWithoutAGuestAccount() throws Exception {
        var visitor = new Client(HOME);
        assertThat(visitor.read("GET", "/api/auth/guest", null, 200)
                        .path("enabled")
                        .asBoolean())
                .isTrue();
        var card = visitor.read("GET", "/api/v1/public-characters", null, 200)
                .path("items")
                .path(0);
        assertThat(card.path("mine").asBoolean()).isFalse();
        assertThat(visitor.read("GET", "/api/v1/public-characters/" + published, null, 200)
                        .path("mine")
                        .asBoolean())
                .isFalse();
        assertThat(visitor.call("GET", "/api/v1/public-characters/" + published + "/portraits/DEFAULT", null)
                        .statusCode())
                .isEqualTo(200);
        assertThat(visitor.call("GET", "/api/v1/characters", null).statusCode()).isEqualTo(401);
        visitor.csrf();
        assertThat(visitor.call("POST", "/api/v1/public-characters/" + published + "/chats", Map.of("title", "x"))
                        .statusCode())
                .isEqualTo(401);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM app_users WHERE role='GUEST'", Integer.class))
                .isZero();
    }

    @Test
    void aGuestGetsALastingSessionAndReturnsToTheSameChat() throws Exception {
        var client = new Client(HOME);
        client.csrf();
        var entered = client.call("POST", "/api/auth/guest", null);
        var account = json.readTree(entered.body());
        assertThat(account.path("role").asText()).isEqualTo("GUEST");
        assertThat(account.path("email").isNull()).isTrue();
        assertThat(entered.headers().allValues("Set-Cookie"))
                .anyMatch(value -> value.startsWith("MORTIS_SESSION=") && value.contains("Max-Age="));
        client.csrf();
        String id = account.path("id").asText();
        assertThat(jdbc.queryForObject(
                        "SELECT max_inactive_interval FROM spring_session WHERE principal_name=?", Integer.class, id))
                .isEqualTo(30 * 24 * 3600);
        // Entering again keeps the account.
        assertThat(client.read("POST", "/api/auth/guest", null, 200).path("id").asText())
                .isEqualTo(id);

        var first = client.chat();
        assertThat(client.chat()).isEqualTo(first);
        String character = first.path("characterId").asText();
        var copied = client.read("GET", "/api/v1/characters/" + character + "/portraits", null, 200);
        assertThat(copied.path("portraits").size()).isEqualTo(1);
        assertThat(copied.path("portraits").path(0).path("expression").asText()).isEqualTo("DEFAULT");
        assertThat(client.say(first.path("conversationId").asText(), "Hello")).contains("event:completed");
    }

    @Test
    void signingInFromAGuestSessionRestoresTheNormalSessionLength() throws Exception {
        var client = guest(HOME);
        var login = client.call(
                "POST",
                "/api/auth/login",
                Map.of("email", "operator@example.test", "password", "disposable-test-passphrase"));
        assertThat(login.statusCode()).isEqualTo(200);
        assertThat(login.headers().allValues("Set-Cookie"))
                .anyMatch(value -> value.startsWith("MORTIS_SESSION="))
                .noneMatch(value -> value.contains("Max-Age="));
        String admin = json.readTree(login.body()).path("id").asText();
        assertThat(jdbc.queryForList(
                        "SELECT max_inactive_interval FROM spring_session WHERE principal_name=?",
                        Integer.class,
                        admin))
                .containsOnly(1800);
    }

    @Test
    void guestsCannotPublishUploadImportOrStartUncountedAiWork() throws Exception {
        var client = guest(HOME);
        var chat = client.chat();
        String character = "/api/v1/characters/" + chat.path("characterId").asText();
        String conversation =
                "/api/v1/conversations/" + chat.path("conversationId").asText();
        var request = Map.of("requestId", UUID.randomUUID());
        for (var denied : List.of(
                List.of("PUT", character + "/publication"),
                List.of("POST", character + "/portraits/DEFAULT"),
                List.of("DELETE", character + "/portraits/DEFAULT"),
                List.of("POST", character + "/memory-extractions"),
                List.of("POST", character + "/memory-embeddings/backfill"),
                List.of("POST", character + "/state/evaluations"),
                List.of("POST", conversation + "/images"),
                List.of("POST", conversation + "/messages"),
                List.of("POST", conversation + "/summary-generations"),
                List.of("POST", "/api/v1/imports/legacy"),
                List.of("POST", "/api/v1/gallery"),
                List.of("POST", "/api/auth/password"),
                List.of("DELETE", "/api/admin/public-characters/" + published)))
            assertThat(client.read(denied.get(0), denied.get(1), request, 403)
                            .path("code")
                            .asText())
                    .as(denied.toString())
                    .isEqualTo("forbidden");

        var state = client.read("GET", character + "/state", null, 200);
        var input = new LinkedHashMap<String, Object>();
        input.put("familiarity", 0);
        input.put("trust", 50);
        input.put("stage", state.path("relationship").path("stage").asText());
        input.put("mood", "NEUTRAL");
        input.put("intensity", 0);
        input.put("mode", "LLM_ASSISTED");
        input.put("relationshipVersion", 0);
        input.put("emotionVersion", 0);
        input.put("settingsVersion", 0);
        assertThat(client.read("PUT", character + "/state", input, 400)
                        .path("code")
                        .asText())
                .isEqualTo("invalid_reference");
        assertThat(client.call(
                                "PUT",
                                character,
                                Map.of(
                                        "name",
                                        "My Luna",
                                        "description",
                                        "",
                                        "avatar",
                                        "moon",
                                        "personality",
                                        "",
                                        "systemPrompt",
                                        ""))
                        .statusCode())
                .isEqualTo(200);
    }

    @Test
    void guestsKeepALimitedNumberOfCharacters() throws Exception {
        var client = guest(HOME);
        client.chat();
        var mine = Map.of("name", "Mine", "description", "", "avatar", "", "personality", "", "systemPrompt", "");
        assertThat(client.call("POST", "/api/v1/characters", mine).statusCode()).isEqualTo(201);
        assertThat(client.read("POST", "/api/v1/characters", mine, 409)
                        .path("code")
                        .asText())
                .isEqualTo("guest_storage_limit");
        assertThat(client.read("POST", "/api/v1/public-characters/" + published + "/copies", null, 409)
                        .path("code")
                        .asText())
                .isEqualTo("guest_storage_limit");
    }

    @Test
    void repliesAreLimitedPerGuestPerNetworkAndForAllGuests() throws Exception {
        var first = guest(HOME);
        String chat = first.chat().path("conversationId").asText();
        assertThat(first.remaining()).isEqualTo(2);
        for (String text : List.of("One", "Two"))
            assertThat(first.say(chat, text)).contains("event:completed");
        assertThat(first.remaining()).isZero();
        assertThat(first.say(chat, "Three")).contains("\"code\":\"dailyLimit\"", "\"userPersisted\":false");

        // A second guest on the same network shares its three replies.
        var second = guest(HOME);
        String other = second.chat().path("conversationId").asText();
        assertThat(second.say(other, "One")).contains("event:completed");
        assertThat(second.say(other, "Two")).contains("\"code\":\"guestLimit\"");
        // A refused reply is not counted.
        assertThat(second.remaining()).isEqualTo(1);

        // Another network still has room until all guests together have used four.
        var third = guest(OFFICE);
        String elsewhere = third.chat().path("conversationId").asText();
        assertThat(third.say(elsewhere, "One")).contains("event:completed");
        assertThat(third.say(elsewhere, "Two")).contains("\"code\":\"guestLimit\"");
        assertThat(provider.calls).hasValue(4);

        assertThat(new Client(HOME).enter().statusCode()).isEqualTo(429);
        assertThat(jdbc.queryForList("SELECT bucket FROM guest_daily_usage", String.class))
                .noneMatch(bucket -> bucket.contains("203") && bucket.contains("."));
        jdbc.update("UPDATE guest_daily_usage SET usage_date=usage_date-1");
        jdbc.update("UPDATE guest_network_keys SET usage_date=usage_date-1");
        cleanup.run();
        assertThat(jdbc.queryForObject(
                        "SELECT (SELECT count(*) FROM guest_daily_usage)+(SELECT count(*) FROM guest_network_keys)",
                        Integer.class))
                .isZero();
        assertThat(third.say(elsewhere, "Tomorrow")).contains("event:completed");
    }

    @Test
    void anAbandonedGuestIsDeletedWithEverythingItOwned() throws Exception {
        var gone = guest(HOME);
        var chat = gone.chat();
        gone.say(chat.path("conversationId").asText(), "Hello");
        var active = guest(OFFICE);
        active.chat();
        jdbc.update("UPDATE app_users SET created_at=created_at-interval '31 days' WHERE role='GUEST'");
        assertThat(cleanup.run()).isZero();
        String id = gone.read("GET", "/api/auth/me", null, 200).path("id").asText();
        jdbc.update("UPDATE spring_session SET expiry_time=0 WHERE principal_name=?", id);
        assertThat(cleanup.run()).isEqualTo(1);
        var guest = UUID.fromString(id);
        for (String query : List.of(
                "SELECT count(*) FROM app_users WHERE id=?",
                "SELECT count(*) FROM characters WHERE owner_id=?",
                "SELECT count(*) FROM conversations WHERE owner_id=?",
                "SELECT count(*) FROM daily_message_usage WHERE user_id=?"))
            assertThat(jdbc.queryForObject(query, Integer.class, guest)).isZero();
        assertThat(active.read("GET", "/api/v1/characters", null, 200).size()).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM characters WHERE id=?", Integer.class, published))
                .isEqualTo(1);
    }
}
