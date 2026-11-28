package com.mortisai.generation;

import static org.assertj.core.api.Assertions.*;

import com.sun.net.httpserver.HttpServer;
import java.io.*;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.*;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

class OpenAiLlmProviderTest {
    @Test
    void parserHandlesUnicodeCrLfCommentsAndMultilineData() throws Exception {
        String source = ": keepalive\r\ndata: {\"text\":\r\ndata: \"你好 🌙\"}\r\n\r\n";
        var data = new ArrayList<String>();
        ResponsesApiTransport.readEvents(
                new ByteArrayInputStream(source.getBytes(StandardCharsets.UTF_8)), data::add, () -> false);
        assertThat(data).containsExactly("{\"text\":\n\"你好 🌙\"}");
    }

    @Test
    void splitUtf8CodePointsDecodeExactlyAndMalformedSequencesFail() throws Exception {
        byte[] wire = "data: 雨❤️🌙�\n\n".getBytes(StandardCharsets.UTF_8);
        var split = new ByteArrayInputStream(wire) {
            @Override
            public synchronized int read(byte[] bytes, int offset, int length) {
                return super.read(bytes, offset, Math.min(1, length));
            }
        };
        var frames = new ArrayList<String>();
        ResponsesApiTransport.readEvents(split, frames::add, () -> false);
        assertThat(frames).containsExactly("雨❤️🌙�");
        assertThatThrownBy(() -> ResponsesApiTransport.readEvents(
                        new ByteArrayInputStream(new byte[] {(byte) 0xc3, 0x28}), frames::add, () -> false))
                .isInstanceOf(java.nio.charset.MalformedInputException.class);
    }

    @Test
    void missingKeyFailsOnlyWhenGenerationIsRequested() {
        var provider =
                new OpenAiLlmProvider(settings("", 8080), JsonMapper.builder().build());
        assertThatThrownBy(provider::checkConfiguration)
                .isInstanceOfSatisfying(
                        GenerationFailure.class, e -> assertThat(e.code()).isEqualTo("configuration"));
    }

    @Test
    void requestUsesDocumentedResponsesApiAndReturnsStreamedText() throws Exception {
        var server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        var json = JsonMapper.builder().build();
        server.createContext("/v1/responses", exchange -> {
            var body = json.readTree(exchange.getRequestBody().readAllBytes());
            assertThat(body.path("stream").asBoolean()).isTrue();
            assertThat(body.path("store").asBoolean()).isFalse();
            assertThat(body.path("max_output_tokens").asInt()).isEqualTo(64);
            byte[] data = ("data: {\"type\":\"response.output_text.delta\",\"delta\":\"你好\"}\n\n"
                            + "data: {\"type\":\"response.completed\",\"response\":{\"status\":\"completed\"}}\n\n")
                    .getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().set("Content-Type", "text/event-stream");
            exchange.sendResponseHeaders(200, data.length);
            exchange.getResponseBody().write(data);
            exchange.close();
        });
        server.start();
        try {
            var provider = new OpenAiLlmProvider(
                    settings("test-key", server.getAddress().getPort()), json);
            var deltas = new ArrayList<String>();
            assertThat(provider.generate(
                            new ConversationContextBuilder.Context(
                                    List.of(new ConversationContextBuilder.Turn("user", "Hello"))),
                            new Cancellation(),
                            deltas::add))
                    .isEqualTo("你好");
            assertThat(deltas).containsExactly("你好");
        } finally {
            server.stop(0);
        }
    }

    @Test
    void providerStatusesAreSanitizedAndIncompleteStreamsNeverComplete() throws Exception {
        for (int status : new int[] {401, 429, 500, 200}) {
            var server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
            server.createContext("/v1/responses", exchange -> {
                exchange.getResponseHeaders().set("Content-Type", "text/event-stream");
                exchange.sendResponseHeaders(status, 0);
                exchange.getResponseBody()
                        .write("data: {\"type\":\"response.output_text.delta\",\"delta\":\"partial\"}\n\n"
                                .getBytes(StandardCharsets.UTF_8));
                exchange.close();
            });
            server.start();
            try {
                var provider = new OpenAiLlmProvider(
                        settings("test-key", server.getAddress().getPort()),
                        JsonMapper.builder().build());
                assertThatThrownBy(() -> provider.generate(
                                new ConversationContextBuilder.Context(List.of()), new Cancellation(), part -> {}))
                        .isInstanceOfSatisfying(
                                GenerationFailure.class,
                                e -> assertThat(e.code())
                                        .isEqualTo(
                                                switch (status) {
                                                    case 401 -> "authentication";
                                                    case 429 -> "rateLimited";
                                                    case 500 -> "providerUnavailable";
                                                    default -> "interrupted";
                                                }));
            } finally {
                server.stop(0);
            }
        }
    }

    @Test
    void providerErrorsDistinguishQuotaAccessAndRequestFailuresFromBackendConnectivity() {
        assertThat(OpenAiLlmProvider.classifyError(429, "insufficient_quota")).isEqualTo("quotaExceeded");
        assertThat(OpenAiLlmProvider.classifyError(0, "credit_balance_exhausted"))
                .isEqualTo("quotaExceeded");
        assertThat(OpenAiLlmProvider.classifyError(404, "model_not_found")).isEqualTo("modelUnavailable");
        assertThat(OpenAiLlmProvider.classifyError(403, "")).isEqualTo("permissionDenied");
        assertThat(OpenAiLlmProvider.classifyError(400, "")).isEqualTo("providerRequest");
        assertThat(OpenAiLlmProvider.classifyError(503, "private unrecognized content"))
                .isEqualTo("providerUnavailable");
    }

    @Test
    void httpQuotaErrorBodyAndStreamFailureUseTheSameSafeClassification() throws Exception {
        for (boolean streaming : new boolean[] {false, true}) {
            var server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
            server.createContext("/v1/responses", exchange -> {
                String payload = streaming
                        ? "data: {\"type\":\"response.failed\",\"response\":{\"error\":{\"code\":\"insufficient_quota\",\"message\":\"private details\"}}}\n\n"
                        : "{\"error\":{\"code\":\"insufficient_quota\",\"message\":\"private details\"}}";
                exchange.getResponseHeaders().set("Content-Type", streaming ? "text/event-stream" : "application/json");
                exchange.sendResponseHeaders(streaming ? 200 : 429, 0);
                exchange.getResponseBody().write(payload.getBytes(StandardCharsets.UTF_8));
                exchange.close();
            });
            server.start();
            try {
                var provider = new OpenAiLlmProvider(
                        settings("test-key", server.getAddress().getPort()),
                        JsonMapper.builder().build());
                assertThatThrownBy(() -> provider.generate(
                                new ConversationContextBuilder.Context(List.of()), new Cancellation(), part -> {}))
                        .isInstanceOfSatisfying(GenerationFailure.class, e -> {
                            assertThat(e.code()).isEqualTo("quotaExceeded");
                            assertThat(e.getMessage()).doesNotContain("private details");
                        });
            } finally {
                server.stop(0);
            }
        }
    }

    private LlmSettings settings(String key, int port) {
        return new LlmSettings(key, "test", "http://127.0.0.1:" + port + "/v1", 5, 20, 32000, 64);
    }
}
