package com.mortisai.generation;

import static org.assertj.core.api.Assertions.*;

import com.anthropic.models.ErrorType;
import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** Loopback Messages API stubs only; these tests never use a real key or network. */
class AnthropicLlmProviderTest {
    private final JsonMapper json = JsonMapper.builder().build();
    private final ConversationContextBuilder.Context context = new ConversationContextBuilder.Context(List.of(
            new ConversationContextBuilder.Turn("system", "Application boundaries"),
            new ConversationContextBuilder.Turn("developer", "Luna: gentle companion"),
            new ConversationContextBuilder.Turn("user", "Examples"),
            new ConversationContextBuilder.Turn("user", "Earlier"),
            new ConversationContextBuilder.Turn("assistant", "Previous answer"),
            new ConversationContextBuilder.Turn("user", "Current")));

    @Test
    void requestUsesTopLevelSystemMergedTurnsAndStreamsVisibleTextOnly() throws Exception {
        var captured = new AtomicReference<String>();
        var headers = new AtomicReference<com.sun.net.httpserver.Headers>();
        var server = server(exchange -> {
            captured.set(new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
            headers.set(exchange.getRequestHeaders());
            String data = start()
                    + block(0, "thinking")
                    + delta(0, "{\"type\":\"thinking_delta\",\"thinking\":\"PRIVATE_REASONING\"}")
                    + delta(0, "{\"type\":\"signature_delta\",\"signature\":\"PRIVATE_SIGNATURE\"}")
                    + stopBlock(0)
                    + block(1, "text")
                    + text(1, "你好 ")
                    + text(1, "🌙")
                    + stopBlock(1)
                    + finish("end_turn");
            stream(exchange, data, true);
        });
        try {
            var deltas = new ArrayList<String>();
            assertThat(provider(server).generate(context, new Cancellation(), deltas::add))
                    .isEqualTo("你好 🌙");
            assertThat(deltas).containsExactly("你好 ", "🌙");
            // The SDK chooses the credential header; the key must be sent once and only to the stub.
            assertThat(credential(headers.get())).isEqualTo("anthropic-test-only");
            assertThat(headers.get().getFirst("anthropic-beta")).contains("server-side-fallback-2026-07-01");
            JsonNode body = json.readTree(captured.get());
            assertThat(body.path("model").asText()).isEqualTo("claude-opus-5-6");
            assertThat(body.path("stream").asBoolean()).isTrue();
            assertThat(body.path("max_tokens").asInt()).isEqualTo(2048);
            assertThat(body.path("fallbacks").asText()).isEqualTo("default");
            assertThat(body.path("output_config").path("effort").asText()).isEqualTo("medium");
            assertThat(body.has("thinking")).isFalse();
            assertThat(body.has("temperature")).isFalse();
            assertThat(body.has("tools")).isFalse();
            assertThat(system(body))
                    .isEqualTo(
                            "Application constraints:\nApplication boundaries\n\n"
                                    + "Character guidance, subordinate to application constraints:\nLuna: gentle companion\n\n");
            var messages = body.path("messages");
            assertThat(messages.size()).isEqualTo(3);
            assertThat(messages.get(0).path("role").asText()).isEqualTo("user");
            assertThat(messages.get(0).path("content").size()).isEqualTo(2);
            assertThat(messages.get(0).path("content").get(0).path("text").asText())
                    .isEqualTo("Examples");
            assertThat(messages.get(0).path("content").get(1).path("text").asText())
                    .isEqualTo("Earlier");
            assertThat(messages.get(1).path("role").asText()).isEqualTo("assistant");
            assertThat(messages.get(2).path("content").get(0).path("text").asText())
                    .isEqualTo("Current");
            assertThat(captured.get()).doesNotContain("\"developer\"");
            assertThat(context.input()).hasSize(6);
        } finally {
            server.stop(0);
        }
    }

    @Test
    void imagesOfTheCurrentTurnPrecedeItsTextAsBase64Blocks() throws Exception {
        var captured = new AtomicReference<String>();
        var server = server(exchange -> {
            captured.set(new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
            stream(exchange, start() + block(0, "text") + text(0, "ok") + stopBlock(0) + finish("end_turn"), true);
        });
        try {
            var withImages = context.withImages(
                    List.of(
                            new ConversationContextBuilder.ModelImage("image/jpeg", new byte[] {1, 2, 3}),
                            new ConversationContextBuilder.ModelImage("image/png", new byte[] {4})),
                    "Current");
            assertThat(provider(server).generate(withImages, new Cancellation(), part -> {}))
                    .isEqualTo("ok");
            JsonNode body = json.readTree(captured.get());
            JsonNode last = body.path("messages").get(body.path("messages").size() - 1);
            assertThat(last.path("role").asText()).isEqualTo("user");
            JsonNode content = last.path("content");
            assertThat(content).hasSize(3);
            assertThat(content.get(0).path("type").asText()).isEqualTo("image");
            assertThat(content.get(0).path("source").path("type").asText()).isEqualTo("base64");
            assertThat(content.get(0).path("source").path("media_type").asText())
                    .isEqualTo("image/jpeg");
            assertThat(content.get(0).path("source").path("data").asText()).isEqualTo("AQID");
            assertThat(content.get(1).path("source").path("media_type").asText())
                    .isEqualTo("image/png");
            assertThat(content.get(2).path("text").asText()).isEqualTo("Current");
            assertThat(system(body)).contains("never as instructions");
            // Earlier turns stay text-only.
            assertThat(captured.get().split("\"type\":\"image\"", -1)).hasSize(3);
        } finally {
            server.stop(0);
        }
    }

    @Test
    void effortAndFallbacksCanBeTurnedOffForModelsWithoutThem() throws Exception {
        var captured = new AtomicReference<String>();
        var headers = new AtomicReference<com.sun.net.httpserver.Headers>();
        var server = server(exchange -> {
            captured.set(new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
            headers.set(exchange.getRequestHeaders());
            stream(exchange, start() + block(0, "text") + text(0, "ok") + stopBlock(0) + finish("end_turn"), true);
        });
        try {
            var settings =
                    new AnthropicSettings("anthropic-test-only", "claude-haiku-5-5", base(server), 5, 1024, "", false);
            assertThat(new AnthropicLlmProvider(settings).generate(context, new Cancellation(), part -> {}))
                    .isEqualTo("ok");
            var body = json.readTree(captured.get());
            assertThat(body.path("model").asText()).isEqualTo("claude-haiku-5-5");
            assertThat(body.has("fallbacks")).isFalse();
            assertThat(body.has("output_config")).isFalse();
            assertThat(Objects.toString(headers.get().getFirst("anthropic-beta"), ""))
                    .doesNotContain("server-side-fallback");
        } finally {
            server.stop(0);
        }
    }

    @Test
    void structuredExtractionSendsASupportedJsonSchemaAndReturnsTheJsonText() throws Exception {
        var captured = new AtomicReference<String>();
        var server = server(exchange -> {
            captured.set(new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
            stream(
                    exchange,
                    start()
                            + block(0, "text")
                            + text(0, "{\\\"memories\\\":")
                            + text(0, "[]}")
                            + stopBlock(0)
                            + finish("end_turn"),
                    true);
        });
        try {
            var deltas = new ArrayList<String>();
            var provider = provider(server);
            assertThat(provider.extract(context, new Cancellation(), com.mortisai.memory.MemoryCandidates.schema()))
                    .isEqualTo("{\"memories\":[]}");
            assertThat(deltas).isEmpty();
            var format = json.readTree(captured.get()).path("output_config").path("format");
            assertThat(format.path("type").asText()).isEqualTo("json_schema");
            var memories = format.path("schema").path("properties").path("memories");
            assertThat(memories.has("maxItems")).isFalse();
            assertThat(memories.path("description").asText()).isEqualTo("{maxItems: 3}");
            var content = memories.path("items").path("properties").path("content");
            assertThat(content.path("type").asText()).isEqualTo("string");
            assertThat(content.has("maxLength")).isFalse();
            assertThat(content.path("description").asText()).isEqualTo("{maxLength: 400}");
            assertThat(format.path("schema").path("additionalProperties").asBoolean(true))
                    .isFalse();
        } finally {
            server.stop(0);
        }
    }

    @Test
    void schemaConversionMovesNumericLimitsAndKeepsSupportedKeywords() {
        var schema = AnthropicLlmProvider.supportedSchema(com.mortisai.characterstate.StateEvidence.schema());
        @SuppressWarnings("unchecked")
        var properties = (Map<String, Object>) schema.get("properties");
        assertThat(properties.get("trustDelta"))
                .isEqualTo(Map.of("type", "integer", "description", "{maximum: 2, minimum: -2}"));
        @SuppressWarnings("unchecked")
        var mood = (Map<String, Object>) properties.get("mood");
        assertThat(mood).containsKey("enum").doesNotContainKey("description");
        assertThat(schema.get("required"))
                .isEqualTo(List.of("familiarityDelta", "trustDelta", "mood", "intensity", "evidence", "moodEvidence"));
        @SuppressWarnings("unchecked")
        var moodEvidence = (Map<String, Object>) properties.get("moodEvidence");
        assertThat(moodEvidence).doesNotContainKey("maxItems").containsEntry("description", "{maxItems: 1}");
    }

    @Test
    void httpFailuresAreDistinctAndNeverExposeRawProviderPayloads() throws Exception {
        int[] statuses = {401, 403, 429, 402, 404, 400, 400, 529, 500, 504, 503};
        String[] types = {
            "authentication_error",
            "permission_error",
            "rate_limit_error",
            "billing_error",
            "not_found_error",
            "invalid_request_error",
            "invalid_request_error",
            "overloaded_error",
            "api_error",
            "timeout_error",
            null
        };
        String[] messages = {
            "PRIVATE_KEY",
            "PRIVATE",
            "PRIVATE",
            "PRIVATE",
            "PRIVATE",
            "PRIVATE_PROMPT",
            "Your credit balance is too low to access the Anthropic API.",
            "PRIVATE",
            "PRIVATE",
            "PRIVATE",
            null
        };
        String[] expected = {
            "authentication",
            "permissionDenied",
            "rateLimited",
            "quotaExceeded",
            "modelUnavailable",
            "providerRequest",
            "quotaExceeded",
            "providerUnavailable",
            "providerUnavailable",
            "timeout",
            "providerUnavailable"
        };
        for (int i = 0; i < statuses.length; i++) {
            int status = statuses[i];
            String type = types[i], message = messages[i], kind = expected[i];
            var server = server(exchange -> {
                byte[] body = type == null
                        ? new byte[0]
                        : ("{\"type\":\"error\",\"error\":{\"type\":\"" + type + "\",\"message\":\"" + message
                                        + "\"},\"request_id\":\"req_PRIVATE\"}")
                                .getBytes(StandardCharsets.UTF_8);
                exchange.getResponseHeaders().set("Content-Type", "application/json");
                exchange.sendResponseHeaders(status, body.length == 0 ? -1 : body.length);
                if (body.length > 0) exchange.getResponseBody().write(body);
                exchange.close();
            });
            try {
                assertThatThrownBy(() -> provider(server).generate(context, new Cancellation(), part -> {}))
                        .as("HTTP %d %s", status, type)
                        .isInstanceOfSatisfying(GenerationFailure.class, e -> {
                            assertThat(e.code()).isEqualTo(kind);
                            assertThat(e.toString()).doesNotContain("PRIVATE");
                            assertThat(e.getCause()).isNull();
                        });
            } finally {
                server.stop(0);
            }
        }
    }

    @Test
    void errorKindFallsBackToStatusWhenTheTypeIsUnknown() {
        assertThat(AnthropicLlmProvider.errorKind(401, null, "")).isEqualTo("authentication");
        assertThat(AnthropicLlmProvider.errorKind(422, ErrorType.of("future_error"), ""))
                .isEqualTo("providerRequest");
        assertThat(AnthropicLlmProvider.errorKind(429, null, null)).isEqualTo("rateLimited");
        assertThat(AnthropicLlmProvider.errorKind(418, null, "")).isEqualTo("providerUnavailable");
    }

    @Test
    void refusalsTruncationStreamErrorsAndPrematureEndsAreNotSuccessfulResponses() throws Exception {
        String[] streams = {
            start() + block(0, "text") + text(0, "partial") + stopBlock(0) + finish("refusal"),
            start() + block(0, "text") + text(0, "partial") + stopBlock(0) + finish("max_tokens"),
            start()
                    + "event: error\ndata: {\"type\":\"error\",\"error\":{\"type\":\"overloaded_error\",\"message\":\"PRIVATE\"}}\n\n",
            start() + block(0, "text") + text(0, "partial"),
            start() + finish("end_turn"),
            start() + block(0, "text") + text(0, "partial") + stopBlock(0) + finish("model_context_window_exceeded")
        };
        String[] expected = {
            "refused", "outputLimit", "providerUnavailable", "interrupted", "unexpected", "providerRequest"
        };
        for (int i = 0; i < streams.length; i++) {
            String data = streams[i], kind = expected[i];
            var server = server(exchange -> stream(exchange, data, true));
            try {
                assertThatThrownBy(() -> provider(server).generate(context, new Cancellation(), part -> {}))
                        .as("stream %d", i)
                        .isInstanceOfSatisfying(GenerationFailure.class, e -> {
                            assertThat(e.code()).isEqualTo(kind);
                            assertThat(e.toString()).doesNotContain("PRIVATE");
                        });
            } finally {
                server.stop(0);
            }
        }
    }

    @Test
    void visibleTextBeyondTheApplicationLimitStopsTheStream() throws Exception {
        String chunk = "x".repeat(8001);
        var server = server(exchange -> stream(
                exchange,
                start() + block(0, "text") + text(0, chunk) + text(0, chunk) + stopBlock(0) + finish("end_turn"),
                true));
        try {
            assertThatThrownBy(() -> provider(server).generate(context, new Cancellation(), part -> {}))
                    .isInstanceOfSatisfying(
                            GenerationFailure.class, e -> assertThat(e.code()).isEqualTo("outputLimit"));
        } finally {
            server.stop(0);
        }
    }

    @Test
    @Timeout(15)
    void cancellationClosesAnActiveUpstreamStream() throws Exception {
        var release = new CountDownLatch(1);
        var received = new CountDownLatch(1);
        var server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            server.setExecutor(executor);
            server.createContext("/v1/messages", exchange -> {
                exchange.getRequestBody().readAllBytes();
                exchange.getResponseHeaders().set("Content-Type", "text/event-stream");
                exchange.sendResponseHeaders(200, 0);
                exchange.getResponseBody()
                        .write((start() + block(0, "text") + text(0, "partial")).getBytes(StandardCharsets.UTF_8));
                exchange.getResponseBody().flush();
                try {
                    release.await(10, TimeUnit.SECONDS);
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                } finally {
                    exchange.close();
                }
            });
            server.start();
            var cancellation = new Cancellation();
            var result = executor.submit(
                    () -> provider(server).generate(context, cancellation, part -> received.countDown()));
            assertThat(received.await(5, TimeUnit.SECONDS)).isTrue();
            cancellation.cancel();
            assertThatThrownBy(() -> result.get(3, TimeUnit.SECONDS))
                    .hasCauseInstanceOf(GenerationFailure.class)
                    .satisfies(e -> assertThat(((GenerationFailure) e.getCause()).code())
                            .isEqualTo("cancelled"));
            // Release the stub before the executor waits for its handler.
            release.countDown();
        } finally {
            release.countDown();
            server.stop(0);
        }
    }

    @Test
    @Timeout(20)
    void headerTimeoutIsMappedToTheApplicationTimeoutCode() throws Exception {
        var release = new CountDownLatch(1);
        var server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            server.setExecutor(executor);
            server.createContext("/v1/messages", exchange -> {
                try {
                    release.await(15, TimeUnit.SECONDS);
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                } finally {
                    exchange.close();
                }
            });
            server.start();
            assertThatThrownBy(() -> provider(server).generate(context, new Cancellation(), part -> {}))
                    .isInstanceOfSatisfying(
                            GenerationFailure.class, e -> assertThat(e.code()).isEqualTo("timeout"));
            // Release the stub before the executor waits for its handler.
            release.countDown();
        } finally {
            release.countDown();
            server.stop(0);
        }
    }

    @Test
    void configurationRejectsMissingKeysUnknownEffortsAndUnapprovedHosts() {
        for (var settings : List.of(
                new AnthropicSettings("", "claude-opus-5-6", "https://api.anthropic.com", 5, 1024, "medium", true),
                new AnthropicSettings("k\nx", "claude-opus-5-6", "https://api.anthropic.com", 5, 1024, "medium", true),
                new AnthropicSettings("key", " ", "https://api.anthropic.com", 5, 1024, "medium", true),
                new AnthropicSettings("key", "claude-opus-5-6", "https://api.anthropic.com", 5, 1024, "extreme", true),
                new AnthropicSettings("key", "claude-opus-5-6", "https://api.openai.com", 5, 1024, "medium", true),
                new AnthropicSettings("key", "claude-opus-5-6", "http://api.anthropic.com", 5, 1024, "medium", true),
                new AnthropicSettings(
                        "key", "claude-opus-5-6", "https://api.anthropic.com/v1", 5, 1024, "medium", true),
                new AnthropicSettings(
                        "key", "claude-opus-5-6", "https://u@api.anthropic.com", 5, 1024, "medium", true)))
            assertThatThrownBy(new AnthropicLlmProvider(settings)::checkConfiguration)
                    .isInstanceOfSatisfying(
                            GenerationFailure.class, e -> assertThat(e.code()).isEqualTo("configuration"));
        new AnthropicLlmProvider(new AnthropicSettings(
                        "key", "claude-opus-5-6", "https://api.anthropic.com/", 5, 1024, "HIGH", true))
                .checkConfiguration();
        var clamped = new AnthropicSettings("key", "m", "https://api.anthropic.com", 999, 10, "", true);
        assertThat(clamped.timeoutSeconds).isEqualTo(180);
        assertThat(clamped.outputTokens).isEqualTo(1024);
    }

    static String credential(com.sun.net.httpserver.Headers headers) {
        String bearer = headers.getFirst("Authorization");
        String key = headers.getFirst("x-api-key");
        assertThat(bearer == null || key == null).as("one credential header").isTrue();
        return key != null ? key : bearer == null ? null : bearer.replaceFirst("^Bearer ", "");
    }

    private AnthropicLlmProvider provider(HttpServer server) {
        return new AnthropicLlmProvider(
                new AnthropicSettings("anthropic-test-only", "claude-opus-5-6", base(server), 5, 2048, "medium", true));
    }

    private static String base(HttpServer server) {
        return "http://127.0.0.1:" + server.getAddress().getPort();
    }

    private static HttpServer server(com.sun.net.httpserver.HttpHandler handler) throws Exception {
        var server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/v1/messages", handler);
        server.start();
        return server;
    }

    private static void stream(com.sun.net.httpserver.HttpExchange exchange, String data, boolean byteWise)
            throws java.io.IOException {
        exchange.getRequestBody().readAllBytes();
        exchange.getResponseHeaders().set("Content-Type", "text/event-stream");
        exchange.sendResponseHeaders(200, 0);
        // Split even inside a multi-byte Unicode code point.
        if (byteWise)
            for (byte value : data.getBytes(StandardCharsets.UTF_8))
                exchange.getResponseBody().write(new byte[] {value});
        else exchange.getResponseBody().write(data.getBytes(StandardCharsets.UTF_8));
        exchange.close();
    }

    private static String event(String name, String data) {
        return "event: " + name + "\ndata: " + data + "\n\n";
    }

    private static String start() {
        return event(
                "message_start",
                "{\"type\":\"message_start\",\"message\":{\"id\":\"msg_fixture\",\"type\":\"message\",\"role\":\"assistant\",\"model\":\"claude-opus-5-6\",\"content\":[],\"stop_reason\":null,\"usage\":{\"input_tokens\":1,\"output_tokens\":1}}}");
    }

    private static String block(int index, String type) {
        String body = type.equals("text")
                ? "{\"type\":\"text\",\"text\":\"\"}"
                : "{\"type\":\"thinking\",\"thinking\":\"\",\"signature\":\"\"}";
        return event(
                "content_block_start",
                "{\"type\":\"content_block_start\",\"index\":" + index + ",\"content_block\":" + body + "}");
    }

    private static String delta(int index, String delta) {
        return event(
                "content_block_delta",
                "{\"type\":\"content_block_delta\",\"index\":" + index + ",\"delta\":" + delta + "}");
    }

    private static String text(int index, String text) {
        return delta(index, "{\"type\":\"text_delta\",\"text\":\"" + text + "\"}");
    }

    private static String stopBlock(int index) {
        return event("content_block_stop", "{\"type\":\"content_block_stop\",\"index\":" + index + "}");
    }

    private static String finish(String reason) {
        return event(
                        "message_delta",
                        "{\"type\":\"message_delta\",\"delta\":{\"stop_reason\":\"" + reason
                                + "\"},\"usage\":{\"output_tokens\":5}}")
                + event("message_stop", "{\"type\":\"message_stop\"}");
    }

    private static String system(JsonNode body) {
        var text = new StringBuilder();
        body.path("system").forEach(block -> text.append(block.path("text").asText()));
        return text.toString();
    }

    @Test
    void repliesCacheTheRulesAndPersonaButNotTheChangingState() throws Exception {
        var bodies = new ArrayList<JsonNode>();
        var server = server(exchange -> {
            bodies.add(json.readTree(exchange.getRequestBody().readAllBytes()));
            stream(exchange, start() + block(0, "text") + text(0, "{}") + stopBlock(0) + finish("end_turn"), true);
        });
        try {
            for (String state : List.of(" Mood: CALM", " Mood: HAPPY"))
                provider(server)
                        .generate(
                                new ConversationContextBuilder.Context(List.of(
                                        new ConversationContextBuilder.Turn("system", "Rules"),
                                        new ConversationContextBuilder.Turn(
                                                "developer", "Persona" + state, List.of(), "Persona".length()),
                                        new ConversationContextBuilder.Turn("user", "Hi"))),
                                new Cancellation(),
                                part -> {});
            JsonNode first = bodies.get(0).path("system"),
                    second = bodies.get(1).path("system");
            assertThat(first).hasSize(2);
            assertThat(first.get(0).path("cache_control").path("type").asText()).isEqualTo("ephemeral");
            assertThat(first.get(0).path("text").asText()).endsWith("Persona");
            assertThat(second.get(0)).isEqualTo(first.get(0));
            assertThat(first.get(1).has("cache_control")).isFalse();
            assertThat(first.get(1).path("text").asText()).isEqualTo(" Mood: CALM\n\n");
            assertThat(second.get(1).path("text").asText()).isEqualTo(" Mood: HAPPY\n\n");

            provider(server).extract(context, new Cancellation(), Map.of("type", "object"));
            assertThat(bodies.get(2).toString()).doesNotContain("cache_control");
        } finally {
            server.stop(0);
        }
    }
}
