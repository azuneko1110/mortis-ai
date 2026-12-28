package com.mortisai.generation;

import static com.mortisai.characterstate.CharacterState.*;
import static org.assertj.core.api.Assertions.*;

import com.mortisai.ResponseSourceFixture;
import com.mortisai.character.*;
import com.mortisai.character.Character;
import com.mortisai.characterstate.CharacterState;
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
import tools.jackson.core.json.JsonWriteFeature;
import tools.jackson.databind.json.JsonMapper;

/** Request/transport regression only: fixture output is not evidence of model compliance. */
class ExpressionContractProviderTest {
    @ParameterizedTest(name = "{0}")
    @MethodSource("com.mortisai.ResponseSourceFixture#cases")
    void bothAdaptersReturnExactSourceAcrossDeltaBoundaries(ResponseSourceFixture fixture) throws Exception {
        // Escape isolated UTF-16 halves in JSON before encoding the SSE frame as UTF-8.
        var json = JsonMapper.builder().build();
        var wireJson = json.writer().with(JsonWriteFeature.ESCAPE_NON_ASCII);
        var wire = new AtomicReference<byte[]>();
        var server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/v1/responses", exchange -> {
            try (exchange) {
                byte[] body = wire.get();
                exchange.getResponseHeaders().set("Content-Type", "text/event-stream");
                exchange.sendResponseHeaders(200, body.length);
                exchange.getResponseBody().write(body);
            }
        });
        server.start();
        try {
            String url = "http://127.0.0.1:" + server.getAddress().getPort() + "/v1";
            var providers = List.of(
                    new OpenAiLlmProvider(new LlmSettings("fixture", "fixture", url, 5, 20, 32000, 1024), json),
                    new XaiGrokLlmProvider(new XaiSettings("fixture", "fixture", url, 5, 1024), json));
            var context = new ConversationContextBuilder.Context(
                    List.of(new ConversationContextBuilder.Turn("user", "Hello")));
            for (var chunks : List.of(List.of(fixture.source()), fixture.utf16Chunks())) {
                var frames = new StringBuilder();
                for (String chunk : chunks) {
                    frames.append("data: ")
                            .append(wireJson.writeValueAsString(
                                    Map.of("type", "response.output_text.delta", "delta", chunk)))
                            .append("\r\n\r\n");
                }
                frames.append(
                        "data: {\"type\":\"response.completed\",\"response\":{\"status\":\"completed\"}}\r\n\r\n");
                wire.set(frames.toString().getBytes(StandardCharsets.UTF_8));
                for (LlmProvider provider : providers) {
                    var received = new ArrayList<String>();
                    String accumulated = provider.generate(context, new Cancellation(), received::add);
                    assertThat(received).isEqualTo(chunks);
                    assertThat(String.join("", received)).isEqualTo(fixture.source());
                    assertThat(accumulated).isEqualTo(fixture.source());
                }
            }
        } finally {
            server.stop(0);
        }
    }

    static Stream<Arguments> replies() {
        String header = "[[mortis-expression:v1]]\n";
        return Stream.of(
                Arguments.of(ExpressionStyle.DIALOGUE, false, header + "[dialogue]谢谢。[/dialogue]"),
                Arguments.of(
                        ExpressionStyle.ROLEPLAY, false, header + "[action]她收好吉他。[/action][dialogue]谢谢。[/dialogue]"),
                Arguments.of(
                        ExpressionStyle.LIGHT_NOVEL,
                        false,
                        header + "[narration]窗外的光落在琴盒上。[/narration][dialogue]谢谢。[/dialogue][action]她搭好背带。[/action]"),
                Arguments.of(
                        ExpressionStyle.LIGHT_NOVEL,
                        true,
                        header + "[thought]也许还能再练一次。[/thought][dialogue]再试试。[/dialogue]"),
                // Validation is deliberately deferred; do not repair, discard, or reclassify deltas.
                Arguments.of(ExpressionStyle.ROLEPLAY, false, header + "[action]Unclosed"),
                Arguments.of(ExpressionStyle.ROLEPLAY, false, "[action]Bare label\n[dialogue]Hello"),
                Arguments.of(ExpressionStyle.DIALOGUE, false, "Legacy plain dialogue"),
                Arguments.of(ExpressionStyle.ROLEPLAY, false, "*Legacy narration*\n\nHello"));
    }

    @ParameterizedTest
    @MethodSource("replies")
    void bothWireFormatsPreserveCharacterGuidanceAndTypedHistory(
            ExpressionStyle style, boolean monologue, String output) throws Exception {
        var json = JsonMapper.builder().build();
        String persona = switch (style) {
            case DIALOGUE -> "Reserved teacher who explains technical ideas precisely";
            case ROLEPLAY -> "Expressive and energetic drummer";
            case LIGHT_NOVEL -> "Observant storyteller";
        };
        var character = new Character("Kai", "", null, persona, "Speak in the user’s language", Instant.EPOCH);
        boolean quiet = style == ExpressionStyle.DIALOGUE;
        character.setResponseLength(quiet ? ResponseLength.SHORT : ResponseLength.DETAILED);
        character.setInitiative(quiet ? InitiativeLevel.LOW : InitiativeLevel.HIGH);
        var stage = quiet ? Stage.STRANGER : Stage.FAMILIAR;
        var state = CharacterState.context(new View(
                character.getId(),
                new Relationship(quiet ? 0 : 50, quiet ? 0 : 50, stage, Instant.EPOCH, 0),
                new Emotion(Mood.CALM, 20, Instant.EPOCH, 0),
                new Settings(Mode.MANUAL, 0)));
        character.setExpressionStyle(style);
        character.setInternalMonologueEnabled(monologue);
        character.setExampleDialogues(List.of(new ExampleDialogue("EXAMPLE_USER_KEEP", "EXAMPLE_ASSISTANT_KEEP")));
        var settings = new LlmSettings("", "fixture", "http://127.0.0.1/v1", 5, 3, 16000, 64);
        var context = new ConversationContextBuilder(settings)
                .build(
                        character,
                        List.of(
                                message("OLD_DROP", MessageRole.USER),
                                message("HISTORY_USER_KEEP", MessageRole.USER),
                                message("*Historical narration*\n\nHISTORY_ASSISTANT_KEEP", MessageRole.ASSISTANT),
                                message("Just dialogue, please.", MessageRole.USER)),
                        "MEMORY_KEEP",
                        state)
                .withSummary("SUMMARY_KEEP")
                .withLore("LORE_KEEP");
        var before = List.copyOf(context.input());
        var captured = new AtomicReference<String>();
        var server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/v1/responses", exchange -> {
            captured.set(new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
            exchange.getResponseHeaders().set("Content-Type", "text/event-stream");
            exchange.sendResponseHeaders(200, 0);
            var data = new StringBuilder();
            for (int start = 0; start < output.length(); start += 3) {
                data.append("data: ")
                        .append(json.writeValueAsString(Map.of(
                                "type",
                                "response.output_text.delta",
                                "delta",
                                output.substring(start, Math.min(start + 3, output.length())))))
                        .append("\n\n");
            }
            data.append("data: {\"type\":\"response.completed\",\"response\":{\"status\":\"completed\"}}\n\n");
            exchange.getResponseBody().write(data.toString().getBytes(StandardCharsets.UTF_8));
            exchange.close();
        });
        server.start();
        try {
            String url = "http://127.0.0.1:" + server.getAddress().getPort() + "/v1";
            for (LlmProvider provider : List.of(
                    new OpenAiLlmProvider(new LlmSettings("fixture-only", "fixture", url, 5, 3, 16000, 1024), json),
                    new XaiGrokLlmProvider(new XaiSettings("fixture-only", "fixture", url, 5, 1024), json))) {
                var deltas = new ArrayList<String>();
                assertThat(provider.generate(context, new Cancellation(), deltas::add))
                        .isEqualTo(output);
                assertThat(deltas).hasSizeGreaterThan(1);
                assertThat(String.join("", deltas)).isEqualTo(output);
                var request = json.readTree(captured.get());
                assertThat(request.has("text")).isFalse();
                var actual = new ArrayList<ConversationContextBuilder.Turn>();
                for (var t : request.required("input")) {
                    actual.add(new ConversationContextBuilder.Turn(
                            t.required("role").asString(), t.required("content").asString()));
                }
                if (provider instanceof OpenAiLlmProvider)
                    assertThat(actual)
                            .isEqualTo(before.stream()
                                    .map(t -> new ConversationContextBuilder.Turn(t.role(), t.content()))
                                    .toList());
                else {
                    assertThat(actual.getFirst().content())
                            .contains("Application constraints:", "Character guidance, subordinate");
                    assertThat(actual.subList(1, actual.size()))
                            .isEqualTo(before.stream()
                                    .filter(t -> !Set.of("system", "developer").contains(t.role()))
                                    .toList());
                }
                String instructions = actual.stream()
                        .filter(t -> Set.of("system", "developer").contains(t.role()))
                        .map(ConversationContextBuilder.Turn::content)
                        .collect(java.util.stream.Collectors.joining("\n"));
                assertThat(instructions)
                        .contains(
                                "Kai",
                                persona,
                                "Speak in the user’s language",
                                "style=" + style,
                                "length=" + character.getResponseLength(),
                                "Character initiative (" + character.getInitiative() + ")",
                                "Relationship stage: " + stage,
                                "Mood: CALM",
                                "Respect boundaries",
                                "flat, matching tag pairs");
                if (monologue) assertThat(instructions).contains("[thought]fictional thought[/thought]");
                else
                    assertThat(instructions).contains("Omit fictional thoughts").doesNotContain("[thought]");
                assertThat(request.toString())
                        .contains(
                                "EXAMPLE_USER_KEEP",
                                "EXAMPLE_ASSISTANT_KEEP",
                                "MEMORY_KEEP",
                                "SUMMARY_KEEP",
                                "LORE_KEEP");
                assertThat(actual)
                        .extracting(ConversationContextBuilder.Turn::content)
                        .doesNotContain("OLD_DROP")
                        .endsWith(
                                "HISTORY_USER_KEEP",
                                "[[mortis-expression:v1]]\n[narration]Historical narration[/narration][dialogue]\n\nHISTORY_ASSISTANT_KEEP[/dialogue]",
                                "Just dialogue, please.");
            }
            assertThat(context.input()).isEqualTo(before);
        } finally {
            server.stop(0);
        }
    }

    private static MessageResponse message(String text, MessageRole role) {
        return new MessageResponse(UUID.randomUUID(), UUID.randomUUID(), role, text, Instant.EPOCH);
    }
}
