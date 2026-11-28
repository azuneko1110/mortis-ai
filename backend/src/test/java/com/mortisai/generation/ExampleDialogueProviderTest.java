package com.mortisai.generation;

import static org.assertj.core.api.Assertions.*;

import com.mortisai.character.ExampleDialogue;
import com.mortisai.message.MessageRole;
import com.mortisai.message.dto.MessageResponse;
import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

class ExampleDialogueProviderTest {
    @Test
    void bothProvidersKeepExamplesBelowInstructionsAndBeforeRealHistoryDuringStreaming() throws Exception {
        var captured = new AtomicReference<String>();
        var server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/v1/responses", exchange -> {
            captured.set(new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
            exchange.getResponseHeaders().set("Content-Type", "text/event-stream");
            exchange.sendResponseHeaders(200, 0);
            exchange.getResponseBody()
                    .write(("data: {\"type\":\"response.output_text.delta\",\"delta\":\"Reply\"}\n\n"
                                    + "data: {\"type\":\"response.completed\",\"response\":{\"status\":\"completed\"}}\n\n")
                            .getBytes(StandardCharsets.UTF_8));
            exchange.close();
        });
        server.start();
        try {
            var json = new JsonMapper();
            var settings = new LlmSettings(
                    "fixture",
                    "fixture",
                    "http://127.0.0.1:" + server.getAddress().getPort() + "/v1",
                    5,
                    20,
                    32000,
                    1024);
            var card = new com.mortisai.character.Character("Luna", "", null, "", "", Instant.now());
            card.setExampleDialogues(List.of(new ExampleDialogue("Example question", "Example reply")));
            var context = new ConversationContextBuilder(settings)
                    .build(
                            card,
                            List.of(new MessageResponse(
                                    UUID.randomUUID(),
                                    UUID.randomUUID(),
                                    MessageRole.USER,
                                    "Actual question",
                                    Instant.now())));
            var providers = List.<LlmProvider>of(
                    new OpenAiLlmProvider(settings, json),
                    new XaiGrokLlmProvider(new XaiSettings("fixture", "fixture", settings.baseUrl, 5, 1024), json));
            for (var provider : providers) {
                var deltas = new ArrayList<String>();
                assertThat(provider.generate(context, new Cancellation(), deltas::add))
                        .isEqualTo("Reply");
                assertThat(deltas).containsExactly("Reply");
                var turns = json.readTree(captured.get()).path("input");
                assertThat(turns.get(turns.size() - 2).path("role").asText()).isEqualTo("user");
                assertThat(turns.get(turns.size() - 2).path("content").asText())
                        .isEqualTo(context.input().get(2).content());
                assertThat(turns.get(turns.size() - 1).path("content").asText()).isEqualTo("Actual question");
                assertThat(turns.get(0).path("content").asText())
                        .contains("did not happen in this chat")
                        .doesNotContain("Example reply");
            }
        } finally {
            server.stop(0);
        }
    }
}
