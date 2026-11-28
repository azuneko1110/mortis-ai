package com.mortisai.generation;

import static org.assertj.core.api.Assertions.*;

import com.mortisai.memory.MemoryCandidates;
import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

class MemoryStructuredProviderTest {
    @Test
    void bothAdaptersUseDocumentedSchemaConfigurationWithoutChangingChatPayloads() throws Exception {
        var json = JsonMapper.builder().build();
        var captured = new AtomicReference<String>();
        var auth = new AtomicReference<String>();
        var server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/v1/responses", exchange -> {
            captured.set(new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
            auth.set(exchange.getRequestHeaders().getFirst("Authorization"));
            exchange.getResponseHeaders().set("Content-Type", "text/event-stream");
            exchange.sendResponseHeaders(200, 0);
            exchange.getResponseBody()
                    .write(
                            ("data: {\"type\":\"response.output_text.delta\",\"delta\":\"{\\\"memories\\\":[]}\"}\n\ndata: {\"type\":\"response.completed\",\"response\":{\"status\":\"completed\"}}\n\n")
                                    .getBytes(StandardCharsets.UTF_8));
            exchange.close();
        });
        server.start();
        try {
            String base = "http://127.0.0.1:" + server.getAddress().getPort() + "/v1";
            var providers = List.<LlmProvider>of(
                    new OpenAiLlmProvider(
                            new LlmSettings("openai-fixture", "gpt-4.1-mini", base, 5, 20, 32000, 1024), json),
                    new XaiGrokLlmProvider(new XaiSettings("xai-fixture", "grok-4.7", base, 5, 1024), json));
            for (var provider : providers) {
                var context = new ConversationContextBuilder.Context(List.of(
                        new ConversationContextBuilder.Turn("system", "Extract grounded JSON"),
                        new ConversationContextBuilder.Turn("user", "[]")));
                assertThat(provider.extract(context, new Cancellation(), MemoryCandidates.schema()))
                        .isEqualTo("{\"memories\":[]}");
                var request = json.readTree(captured.get());
                assertThat(request.path("text").path("format").path("type").asText())
                        .isEqualTo("json_schema");
                assertThat(request.path("text").path("format").path("strict").asBoolean())
                        .isTrue();
                assertThat(request.path("max_output_tokens").asInt()).isEqualTo(768);
                assertThat(request.path("store").asBoolean()).isFalse();
                assertThat(auth.get()).endsWith("-fixture");
            }
        } finally {
            server.stop(0);
        }
    }
}
