package com.mortisai.memory;

import static org.assertj.core.api.Assertions.*;

import com.mortisai.generation.Cancellation;
import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

@org.junit.jupiter.api.extension.ExtendWith(com.mortisai.security.UnitIdentity.class)
class EmbeddingProviderTest {
    @Test
    void revokedSessionCannotStartAnEmbeddingRequest() {
        var accounts = org.mockito.Mockito.mock(com.mortisai.security.AccountSessions.class);
        org.mockito.Mockito.doThrow(new org.springframework.security.authentication.CredentialsExpiredException(
                        "Authentication required."))
                .when(accounts)
                .verify();
        var provider = new OpenAiEmbeddingProvider(
                settings(true, "openai", "text-embedding-3-small", 3, "http://127.0.0.1:1/v1"), json, accounts);
        assertThatThrownBy(() -> provider.embed("fixture", new Cancellation()))
                .isInstanceOf(org.springframework.security.authentication.CredentialsExpiredException.class);
    }

    private final JsonMapper json = JsonMapper.builder().build();

    SemanticSettings settings(boolean enabled, String provider, String model, int dimensions, String base) {
        return new SemanticSettings(enabled, provider, "embedding-test-key", model, dimensions, base, 1, 0.35);
    }

    @Test
    void configurationRejectsDisabledUnknownProviderModelDimensionsAndCredentialHosts() {
        for (var config : java.util.List.of(
                settings(false, "openai", "text-embedding-3-small", 3, "https://api.openai.com/v1"),
                settings(true, "xai", "text-embedding-3-small", 3, "https://api.openai.com/v1"),
                settings(true, "openai", "unknown", 3, "https://api.openai.com/v1"),
                settings(true, "openai", "text-embedding-3-small", 1537, "https://api.openai.com/v1"),
                settings(true, "openai", "text-embedding-3-small", 3, "https://evil.test/v1")))
            assertThatThrownBy(() -> new OpenAiEmbeddingProvider(
                                    config, json, org.mockito.Mockito.mock(com.mortisai.security.AccountSessions.class))
                            .embed("test", new Cancellation()))
                    .isInstanceOf(IllegalStateException.class);
    }

    @Test
    void serializesIndependentCredentialsAndValidatesTheReturnedVector() throws Exception {
        var body = new AtomicReference<String>();
        var auth = new AtomicReference<String>();
        var server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/v1/embeddings", exchange -> {
            body.set(new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
            auth.set(exchange.getRequestHeaders().getFirst("Authorization"));
            exchange.sendResponseHeaders(200, 0);
            exchange.getResponseBody()
                    .write("{\"model\":\"text-embedding-3-small\",\"data\":[{\"index\":0,\"embedding\":[1,0,0]}]}"
                            .getBytes(StandardCharsets.UTF_8));
            exchange.close();
        });
        server.start();
        try {
            var provider = new OpenAiEmbeddingProvider(
                    settings(
                            true,
                            "openai",
                            "text-embedding-3-small",
                            3,
                            "http://127.0.0.1:" + server.getAddress().getPort() + "/v1"),
                    json,
                    org.mockito.Mockito.mock(com.mortisai.security.AccountSessions.class));
            assertThat(provider.embed("你好", new Cancellation())).containsExactly(1, 0, 0);
            var request = json.readTree(body.get());
            assertThat(request.path("input").asText()).isEqualTo("你好");
            assertThat(request.path("dimensions").asInt()).isEqualTo(3);
            assertThat(request.path("encoding_format").asText()).isEqualTo("float");
            assertThat(auth.get()).isEqualTo("Bearer embedding-test-key");
            assertThat(provider.model()).isEqualTo("openai/text-embedding-3-small");
        } finally {
            server.stop(0);
        }
    }

    @Test
    void errorsMalformedVectorsAndWrongModelNeverProduceEmbeddings() throws Exception {
        for (String response : java.util.List.of(
                "{}",
                "{\"model\":\"other\",\"data\":[]}",
                "{\"model\":\"text-embedding-3-small\",\"data\":[{\"index\":0,\"embedding\":[1,0]}]}",
                "{\"model\":\"text-embedding-3-small\",\"data\":[{\"index\":0,\"embedding\":[0,0,0]}]}")) {
            var server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
            server.createContext("/v1/embeddings", exchange -> {
                exchange.sendResponseHeaders(200, 0);
                exchange.getResponseBody().write(response.getBytes(StandardCharsets.UTF_8));
                exchange.close();
            });
            server.start();
            try {
                var provider = new OpenAiEmbeddingProvider(
                        settings(
                                true,
                                "openai",
                                "text-embedding-3-small",
                                3,
                                "http://127.0.0.1:" + server.getAddress().getPort() + "/v1"),
                        json,
                        org.mockito.Mockito.mock(com.mortisai.security.AccountSessions.class));
                assertThatThrownBy(() -> provider.embed("test", new Cancellation()))
                        .hasMessage("Embedding unavailable");
            } finally {
                server.stop(0);
            }
        }
        for (int status : new int[] {401, 403, 429, 503}) {
            var server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
            server.createContext("/v1/embeddings", exchange -> {
                exchange.sendResponseHeaders(status, 0);
                exchange.getResponseBody().write("PRIVATE_PROVIDER_ERROR".getBytes(StandardCharsets.UTF_8));
                exchange.close();
            });
            server.start();
            try {
                assertThatThrownBy(() -> new OpenAiEmbeddingProvider(
                                        settings(
                                                true,
                                                "openai",
                                                "text-embedding-3-small",
                                                3,
                                                "http://127.0.0.1:"
                                                        + server.getAddress().getPort() + "/v1"),
                                        json,
                                        org.mockito.Mockito.mock(com.mortisai.security.AccountSessions.class))
                                .embed("test", new Cancellation()))
                        .hasMessage("Embedding unavailable");
            } finally {
                server.stop(0);
            }
        }
    }

    @Test
    @org.junit.jupiter.api.Timeout(10)
    void deadlineBoundsBothStalledHeadersAndStalledResponseBodies() throws Exception {
        for (boolean headers : java.util.List.of(false, true)) {
            var release = new java.util.concurrent.CountDownLatch(1);
            var server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
            try (var executor = java.util.concurrent.Executors.newVirtualThreadPerTaskExecutor()) {
                server.setExecutor(executor);
                server.createContext("/v1/embeddings", exchange -> {
                    if (headers) {
                        exchange.sendResponseHeaders(200, 0);
                        exchange.getResponseBody().flush();
                    }
                    try {
                        release.await(5, java.util.concurrent.TimeUnit.SECONDS);
                    } catch (InterruptedException e) {
                        Thread.currentThread().interrupt();
                    } finally {
                        exchange.close();
                    }
                });
                server.start();
                try {
                    assertThatThrownBy(() -> new OpenAiEmbeddingProvider(
                                            settings(
                                                    true,
                                                    "openai",
                                                    "text-embedding-3-small",
                                                    3,
                                                    "http://127.0.0.1:"
                                                            + server.getAddress()
                                                                    .getPort() + "/v1"),
                                            json,
                                            org.mockito.Mockito.mock(com.mortisai.security.AccountSessions.class))
                                    .embed("test", new Cancellation()))
                            .hasMessage("Embedding unavailable");
                } finally {
                    release.countDown();
                    server.stop(0);
                }
            }
        }
    }

    @Test
    void emptyOrCancelledInputDoesNotReachTheProvider() {
        var provider = new OpenAiEmbeddingProvider(
                settings(true, "openai", "text-embedding-3-small", 3, "http://127.0.0.1:1/v1"),
                json,
                org.mockito.Mockito.mock(com.mortisai.security.AccountSessions.class));
        var cancellation = new Cancellation();
        cancellation.cancel();
        assertThatThrownBy(() -> provider.embed("", new Cancellation())).hasMessage("Embedding input unavailable");
        assertThatThrownBy(() -> provider.embed("test", cancellation)).hasMessage("Embedding input unavailable");
    }
}
