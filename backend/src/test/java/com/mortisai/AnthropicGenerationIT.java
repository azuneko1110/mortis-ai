package com.mortisai;

import static org.assertj.core.api.Assertions.assertThat;

import com.mortisai.conversation.ConversationService;
import com.mortisai.conversation.dto.CreateConversationRequest;
import com.mortisai.generation.GenerationController;
import com.mortisai.message.MessageRole;
import com.mortisai.message.MessageService;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.Objects;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.resttestclient.TestRestTemplate;
import org.springframework.boot.resttestclient.autoconfigure.AutoConfigureTestRestTemplate;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.TestExecutionListeners;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;
import tools.jackson.databind.ObjectMapper;

/** Full application with LLM_PROVIDER=anthropic against a loopback Messages API stub; no real key. */
@Testcontainers
@AutoConfigureTestRestTemplate
@Import(AuthTestConfiguration.class)
@TestExecutionListeners(
        listeners = AuthenticatedFixture.class,
        mergeMode = TestExecutionListeners.MergeMode.MERGE_WITH_DEFAULTS)
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_CLASS)
@SpringBootTest(
        webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = {
            "mortis.security.cookie-secure=false",
            "mortis.progression.worker.enabled=false",
            "mortis.events.invitations.worker.enabled=false",
            "mortis.memory.semantic-enabled=false",
            "mortis.llm.provider=anthropic",
            "mortis.anthropic.api-key=anthropic-fixture-only",
            "mortis.anthropic.timeout-seconds=10"
        })
class AnthropicGenerationIT {
    @Container
    static final PostgreSQLContainer postgres = new PostgreSQLContainer(
            org.testcontainers.utility.DockerImageName.parse("pgvector/pgvector:0.8.7-pg17-trixie")
                    .asCompatibleSubstituteFor("postgres"));

    static final AtomicReference<String> body = new AtomicReference<>();
    static final AtomicReference<String> apiKey = new AtomicReference<>();
    static final AtomicInteger status = new AtomicInteger(200);
    static final HttpServer stub = start();

    static HttpServer start() {
        try {
            var server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
            server.createContext("/v1/messages", exchange -> {
                body.set(new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
                var headers = exchange.getRequestHeaders();
                // The SDK chooses the credential header; record whichever one carried the key.
                apiKey.set(
                        headers.getFirst("x-api-key") != null
                                ? headers.getFirst("x-api-key")
                                : Objects.toString(headers.getFirst("Authorization"), "")
                                        .replaceFirst("^Bearer ", ""));
                if (status.get() != 200) {
                    byte[] error =
                            "{\"type\":\"error\",\"error\":{\"type\":\"rate_limit_error\",\"message\":\"PRIVATE\"}}"
                                    .getBytes(StandardCharsets.UTF_8);
                    exchange.getResponseHeaders().set("Content-Type", "application/json");
                    exchange.sendResponseHeaders(status.get(), error.length);
                    exchange.getResponseBody().write(error);
                    exchange.close();
                    return;
                }
                String data = event(
                                "message_start",
                                "{\"type\":\"message_start\",\"message\":{\"id\":\"msg_fixture\",\"type\":\"message\",\"role\":\"assistant\",\"model\":\"claude-opus-5-5\",\"content\":[],\"stop_reason\":null,\"usage\":{\"input_tokens\":1,\"output_tokens\":1}}}")
                        + event(
                                "content_block_start",
                                "{\"type\":\"content_block_start\",\"index\":0,\"content_block\":{\"type\":\"text\",\"text\":\"\"}}")
                        + event(
                                "content_block_delta",
                                "{\"type\":\"content_block_delta\",\"index\":0,\"delta\":{\"type\":\"text_delta\",\"text\":\"Hello from \"}}")
                        + event(
                                "content_block_delta",
                                "{\"type\":\"content_block_delta\",\"index\":0,\"delta\":{\"type\":\"text_delta\",\"text\":\"Claude 🌙\"}}")
                        + event("content_block_stop", "{\"type\":\"content_block_stop\",\"index\":0}")
                        + event(
                                "message_delta",
                                "{\"type\":\"message_delta\",\"delta\":{\"stop_reason\":\"end_turn\"},\"usage\":{\"output_tokens\":5}}")
                        + event("message_stop", "{\"type\":\"message_stop\"}");
                exchange.getResponseHeaders().set("Content-Type", "text/event-stream");
                exchange.sendResponseHeaders(200, 0);
                exchange.getResponseBody().write(data.getBytes(StandardCharsets.UTF_8));
                exchange.close();
            });
            server.start();
            return server;
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    private static String event(String name, String json) {
        return "event: " + name + "\ndata: " + json + "\n\n";
    }

    @DynamicPropertySource
    static void properties(DynamicPropertyRegistry p) {
        p.add("spring.datasource.url", postgres::getJdbcUrl);
        p.add("spring.datasource.username", postgres::getUsername);
        p.add("spring.datasource.password", postgres::getPassword);
        p.add(
                "mortis.anthropic.base-url",
                () -> "http://127.0.0.1:" + stub.getAddress().getPort());
    }

    @AfterAll
    static void stop() {
        stub.stop(0);
    }

    @Autowired
    TestRestTemplate http;

    @Autowired
    JdbcTemplate jdbc;

    @Autowired
    ConversationService conversations;

    @Autowired
    MessageService messages;

    @Autowired
    ObjectMapper json;

    @BeforeEach
    void clean() {
        TestDatabase.reset(jdbc);
        status.set(200);
        body.set(null);
    }

    @Test
    void streamsAndPersistsAClaudeReplyWithTheSystemPromptAtTopLevel() {
        UUID conversation = conversations
                .create(new CreateConversationRequest("Claude", null))
                .id();
        var response = http.postForEntity(
                "/api/v1/conversations/" + conversation + "/generate",
                new GenerationController.Request(UUID.randomUUID(), "Hi there"),
                String.class);
        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(response.getBody()).contains("event:delta", "Hello from ", "event:completed");
        var saved = messages.list(conversation);
        assertThat(saved).extracting(m -> m.role()).containsExactly(MessageRole.USER, MessageRole.ASSISTANT);
        assertThat(saved.get(1).content()).isEqualTo("Hello from Claude 🌙");

        assertThat(apiKey.get()).isEqualTo("anthropic-fixture-only");
        var request = json.readTree(body.get());
        assertThat(request.path("model").asText()).isEqualTo("claude-opus-5-5");
        assertThat(request.path("stream").asBoolean()).isTrue();
        assertThat(request.path("system").asText()).contains("Application constraints:", "Mortis AI");
        assertThat(request.path("messages").size()).isEqualTo(1);
        assertThat(request.path("messages").get(0).path("role").asText()).isEqualTo("user");
        assertThat(request.path("messages").get(0).toString()).contains("Hi there");
    }

    @Test
    void providerRateLimitsReachTheBrowserAsTheSharedFailureCode() {
        status.set(429);
        UUID conversation = conversations
                .create(new CreateConversationRequest("Claude", null))
                .id();
        var response = http.postForEntity(
                "/api/v1/conversations/" + conversation + "/generate",
                new GenerationController.Request(UUID.randomUUID(), "Hi there"),
                String.class);
        assertThat(response.getBody()).contains("rateLimited").doesNotContain("PRIVATE");
    }
}
