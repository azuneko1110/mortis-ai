package com.mortisai.generation;

import static org.assertj.core.api.Assertions.*;

import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;
import tools.jackson.databind.json.JsonMapper;

class XaiGrokLlmProviderTest {
    private final JsonMapper json = JsonMapper.builder().build();
    private final ConversationContextBuilder.Context context = new ConversationContextBuilder.Context(List.of(
            new ConversationContextBuilder.Turn("system", "Application boundaries"),
            new ConversationContextBuilder.Turn("developer", "Luna: gentle companion"),
            new ConversationContextBuilder.Turn("user", "Earlier"),
            new ConversationContextBuilder.Turn("assistant", "Previous answer"),
            new ConversationContextBuilder.Turn("user", "Current")));

    @Test
    void requestUsesXaiCredentialsSupportedFieldsAndVisibleTextOnly() throws Exception {
        var captured = new AtomicReference<String>();
        var authorization = new AtomicReference<String>();
        var server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/v1/responses", exchange -> {
            captured.set(new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
            authorization.set(exchange.getRequestHeaders().getFirst("Authorization"));
            String data = event("{\"type\":\"response.reasoning_text.delta\",\"delta\":\"PRIVATE_REASONING\"}")
                    + event("{\"type\":\"response.output_text.delta\",\"delta\":\"你好 🌙\"}")
                    + event(
                            "{\"type\":\"response.completed\",\"response\":{\"status\":\"completed\",\"output\":[{\"type\":\"reasoning\",\"encrypted_content\":\"PRIVATE_ENCRYPTED\"}]}}")
                    + "data: [DONE]\n\n";
            exchange.getResponseHeaders().set("Content-Type", "text/event-stream");
            exchange.sendResponseHeaders(200, 0);
            // Split even inside a multi-byte Unicode code point.
            for (byte value : data.getBytes(StandardCharsets.UTF_8))
                exchange.getResponseBody().write(new byte[] {value});
            exchange.close();
        });
        server.start();
        try {
            var deltas = new ArrayList<String>();
            assertThat(provider(server).generate(context, new Cancellation(), deltas::add))
                    .isEqualTo("你好 🌙");
            assertThat(deltas).containsExactly("你好 🌙");
            assertThat(authorization.get()).isEqualTo("Bearer xai-test-only");
            var body = json.readTree(captured.get());
            assertThat(body.path("model").asText()).isEqualTo("grok-4.7");
            assertThat(body.path("stream").asBoolean()).isTrue();
            assertThat(body.path("store").asBoolean()).isFalse();
            assertThat(body.path("max_output_tokens").asInt()).isEqualTo(64);
            assertThat(body.path("tools").size()).isZero();
            assertThat(body.properties())
                    .extracting(Map.Entry::getKey)
                    .containsExactlyInAnyOrder("model", "input", "stream", "store", "max_output_tokens", "tools");
            assertThat(body.path("input").get(0).path("role").asText()).isEqualTo("system");
            assertThat(body.path("input").get(0).path("content").asText())
                    .contains("Application boundaries", "Luna", "subordinate");
            assertThat(body.path("input").size()).isEqualTo(4);
            assertThat(body.path("input").get(3).path("content").asText()).isEqualTo("Current");
            assertThat(context.input()).hasSize(5);
        } finally {
            server.stop(0);
        }
    }

    @Test
    void httpFailuresAreDistinctAndNeverExposeRawProviderPayloads() throws Exception {
        int[] statuses = {401, 403, 429, 402, 404, 400, 503, 403};
        String[] expected = {
            "authentication",
            "permissionDenied",
            "rateLimited",
            "quotaExceeded",
            "modelUnavailable",
            "providerRequest",
            "providerUnavailable",
            "permissionDenied"
        };
        for (int i = 0; i < statuses.length; i++) {
            int status = statuses[i];
            String kind = expected[i];
            boolean empty = i == statuses.length - 1;
            var server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
            server.createContext("/v1/responses", exchange -> {
                exchange.sendResponseHeaders(status, 0);
                if (!empty)
                    exchange.getResponseBody()
                            .write("{\"code\":\"unknown\",\"error\":\"PRIVATE_KEY_OR_PROMPT\"}"
                                    .getBytes(StandardCharsets.UTF_8));
                exchange.close();
            });
            server.start();
            try {
                assertThatThrownBy(() -> provider(server).generate(context, new Cancellation(), part -> {}))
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
    void creditErrorsSupportTopLevelStringAndNestedObjectShapes() {
        assertThat(XaiGrokLlmProvider.errorKind(
                        403,
                        json.readTree(
                                "{\"code\":\"PERMISSION_DENIED\",\"error\":\"Your team does not have any credits.\"}")))
                .isEqualTo("quotaExceeded");
        assertThat(XaiGrokLlmProvider.errorKind(0, json.readTree("{\"error\":{\"code\":\"insufficient_credits\"}}")))
                .isEqualTo("quotaExceeded");
        assertThat(XaiGrokLlmProvider.errorKind(0, json.readTree("{\"code\":\"RESOURCE_EXHAUSTED\"}")))
                .isEqualTo("rateLimited");
    }

    @Test
    void failedIncompleteMalformedAndPrematureStreamsAreNotSuccessfulResponses() throws Exception {
        String[] streams = {
            event("{\"type\":\"response.failed\",\"response\":{\"error\":{\"code\":\"PERMISSION_DENIED\"}}}"),
            event("{\"type\":\"error\",\"code\":\"RESOURCE_EXHAUSTED\"}"),
            event("{\"type\":\"response.incomplete\"}"),
            event("{broken"),
            event("{\"type\":\"response.output_text.delta\",\"delta\":\"partial\"}") + "data: [DONE]\n\n"
        };
        String[] expected = {"permissionDenied", "rateLimited", "outputLimit", "unexpected", "interrupted"};
        for (int i = 0; i < streams.length; i++) {
            String data = streams[i], kind = expected[i];
            var server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
            server.createContext("/v1/responses", exchange -> {
                exchange.getResponseHeaders().set("Content-Type", "text/event-stream");
                exchange.sendResponseHeaders(200, 0);
                exchange.getResponseBody().write(data.getBytes(StandardCharsets.UTF_8));
                exchange.close();
            });
            server.start();
            try {
                assertThatThrownBy(() -> provider(server).generate(context, new Cancellation(), part -> {}))
                        .isInstanceOfSatisfying(
                                GenerationFailure.class,
                                e -> assertThat(e.code()).isEqualTo(kind));
            } finally {
                server.stop(0);
            }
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
            server.createContext("/v1/responses", exchange -> {
                exchange.getResponseHeaders().set("Content-Type", "text/event-stream");
                exchange.sendResponseHeaders(200, 0);
                exchange.getResponseBody()
                        .write(event("{\"type\":\"response.output_text.delta\",\"delta\":\"partial\"}")
                                .getBytes(StandardCharsets.UTF_8));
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
            assertThatThrownBy(() -> result.get(3, TimeUnit.SECONDS)).hasCauseInstanceOf(GenerationFailure.class);
            release.countDown();
            server.stop(0);
        } finally {
            release.countDown();
            server.stop(0);
        }
    }

    @Test
    @Timeout(15)
    void headerTimeoutIsMappedToTheApplicationTimeoutCode() throws Exception {
        var release = new CountDownLatch(1);
        var server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            server.setExecutor(executor);
            server.createContext("/v1/responses", exchange -> {
                try {
                    release.await(10, TimeUnit.SECONDS);
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                } finally {
                    exchange.close();
                }
            });
            server.start();
            try {
                assertThatThrownBy(() -> provider(server).generate(context, new Cancellation(), part -> {}))
                        .isInstanceOfSatisfying(
                                GenerationFailure.class,
                                e -> assertThat(e.code()).isEqualTo("timeout"));
            } finally {
                release.countDown();
                server.stop(0);
            }
        }
    }

    private XaiGrokLlmProvider provider(HttpServer server) {
        return new XaiGrokLlmProvider(
                new XaiSettings(
                        "xai-test-only",
                        "grok-4.7",
                        "http://127.0.0.1:" + server.getAddress().getPort() + "/v1",
                        5,
                        64),
                json);
    }

    private static String event(String json) {
        return "data: " + json + "\n\n";
    }
}
