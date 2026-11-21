package com.mortisai.generation;

import com.mortisai.character.Character;
import com.mortisai.character.*;
import com.mortisai.message.MessageRole;
import com.mortisai.message.dto.MessageResponse;
import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.atomic.AtomicReference;
import java.util.stream.Stream;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.*;
import tools.jackson.databind.json.JsonMapper;
import static org.assertj.core.api.Assertions.*;

/** Request/transport regression only: fixture output is not evidence of model compliance. */
class ExpressionContractProviderTest {
    static Stream<Arguments> replies() {
        String header = "[[mortis-expression:v1]]\n";
        return Stream.of(
                Arguments.of(ExpressionStyle.DIALOGUE, false, header + "[dialogue]谢谢。[/dialogue]"),
                Arguments.of(ExpressionStyle.ROLEPLAY, false, header + "[action]她收好吉他。[/action][dialogue]谢谢。[/dialogue]"),
                Arguments.of(ExpressionStyle.LIGHT_NOVEL, false, header + "[narration]窗外的光落在琴盒上。[/narration][dialogue]谢谢。[/dialogue][action]她搭好背带。[/action]"),
                Arguments.of(ExpressionStyle.LIGHT_NOVEL, true, header + "[thought]也许还能再练一次。[/thought][dialogue]再试试。[/dialogue]"),
                // Validation is deliberately deferred; do not repair, discard, or reclassify deltas.
                Arguments.of(ExpressionStyle.ROLEPLAY, false, header + "[action]Unclosed"),
                Arguments.of(ExpressionStyle.ROLEPLAY, false, "[action]Bare label\n[dialogue]Hello"),
                Arguments.of(ExpressionStyle.DIALOGUE, false, "Legacy plain dialogue"),
                Arguments.of(ExpressionStyle.ROLEPLAY, false, "*Legacy narration*\n\nHello"));
    }

    @ParameterizedTest @MethodSource("replies")
    void canonicalGuidanceReachesXaiWithoutChangingRawStreamingOrHistory(
            ExpressionStyle style, boolean monologue, String output) throws Exception {
        var json = JsonMapper.builder().build();
        var character = new Character("Quiet", "", null, "PERSONALITY_KEEP", "AUTHORED_KEEP", Instant.EPOCH);
        character.setExpressionStyle(style);
        character.setInternalMonologueEnabled(monologue);
        character.setExampleDialogues(List.of(new ExampleDialogue("EXAMPLE_USER_KEEP", "EXAMPLE_ASSISTANT_KEEP")));
        var settings = new LlmSettings("", "fixture", "http://127.0.0.1/v1", 5, 3, 16000, 64);
        var context = new ConversationContextBuilder(settings).build(character, List.of(
                message("OLD_DROP", MessageRole.USER),
                message("HISTORY_USER_KEEP", MessageRole.USER),
                message("*Historical narration*\n\nHISTORY_ASSISTANT_KEEP", MessageRole.ASSISTANT),
                message("Just dialogue, please.", MessageRole.USER)), "MEMORY_KEEP", "STATE_KEEP", "EVENT_KEEP");
        var before = List.copyOf(context.input());
        var captured = new AtomicReference<String>();
        var server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/v1/responses", exchange -> {
            captured.set(new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
            exchange.getResponseHeaders().set("Content-Type", "text/event-stream");
            exchange.sendResponseHeaders(200, 0);
            var data = new StringBuilder();
            for (int start = 0; start < output.length(); start += 3) {
                data.append("data: ").append(json.writeValueAsString(Map.of(
                        "type", "response.output_text.delta",
                        "delta", output.substring(start, Math.min(start + 3, output.length()))))).append("\n\n");
            }
            data.append("data: {\"type\":\"response.completed\",\"response\":{\"status\":\"completed\"}}\n\n");
            exchange.getResponseBody().write(data.toString().getBytes(StandardCharsets.UTF_8));
            exchange.close();
        });
        server.start();
        try {
            var provider = new XaiGrokLlmProvider(new XaiSettings("fixture-only", "grok-4.7",
                    "http://127.0.0.1:" + server.getAddress().getPort() + "/v1", 5, 1024), json);
            var deltas = new ArrayList<String>();
            assertThat(provider.generate(context, new Cancellation(), deltas::add)).isEqualTo(output);
            assertThat(deltas).hasSizeGreaterThan(1);
            assertThat(String.join("", deltas)).isEqualTo(output);
            assertThat(context.input()).isEqualTo(before);
            var request = json.readTree(captured.get());
            assertThat(request.path("text").isMissingNode()).isTrue();
            String system = request.path("input").get(0).path("content").asText();
            assertThat(system).contains("style=" + style, "mandatory application constraint",
                    "Use dialogue segments even for dialogue-only replies", "[[mortis-expression:v1]]",
                    "PERSONALITY_KEEP", "AUTHORED_KEEP", "STATE_KEEP", "EVENT_KEEP");
            assertThat(system).doesNotContain("Plain text is also valid");
            if (monologue) assertThat(system).contains("[thought]fictional text[/thought]");
            else assertThat(system).contains("Omit thought segments").doesNotContain("[thought]");
            var actual = new ArrayList<ConversationContextBuilder.Turn>();
            for (var turn : request.path("input")) {
                actual.add(new ConversationContextBuilder.Turn(turn.path("role").asText(), turn.path("content").asText()));
            }
            assertThat(actual.subList(1, actual.size())).isEqualTo(
                    before.stream().filter(turn -> !Set.of("system", "developer").contains(turn.role())).toList());
            assertThat(actual).extracting(ConversationContextBuilder.Turn::content)
                    .doesNotContain("OLD_DROP").endsWith("HISTORY_USER_KEEP",
                            "*Historical narration*\n\nHISTORY_ASSISTANT_KEEP", "Just dialogue, please.");
        } finally {
            server.stop(0);
        }
    }

    private static MessageResponse message(String text, MessageRole role) {
        return new MessageResponse(UUID.randomUUID(), UUID.randomUUID(), role, text, Instant.EPOCH);
    }
}

