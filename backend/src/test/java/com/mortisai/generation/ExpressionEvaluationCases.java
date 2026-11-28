package com.mortisai.generation;

import com.mortisai.character.*;
import com.mortisai.character.Character;
import com.mortisai.message.MessageRole;
import com.mortisai.message.dto.MessageResponse;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Instant;
import java.util.*;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** Uses production context assembly; swaps only the ExpressionGuidance substring for A/B. */
public final class ExpressionEvaluationCases {
    private ExpressionEvaluationCases() {}

    public record Case(String id, String guidance, ExpressionStyle style, ConversationContextBuilder.Context context) {}

    public static JsonNode fixture() {
        try (var input = ExpressionEvaluationCases.class.getResourceAsStream("/expression/evaluation-v1.json")) {
            return new JsonMapper().readTree(Objects.requireNonNull(input));
        } catch (java.io.IOException e) {
            throw new IllegalStateException("Missing evaluation fixture");
        }
    }

    public static List<Case> cases() {
        var fixture = fixture();
        var persona = fixture.path("persona");
        var result = new ArrayList<Case>();
        for (var row : fixture.path("order")) {
            var character = new Character(
                    persona.path("name").asText(),
                    persona.path("description").asText(),
                    null,
                    persona.path("personality").asText(),
                    persona.path("systemPrompt").asText(),
                    Instant.EPOCH);
            var style = ExpressionStyle.valueOf(row.path("style").asText());
            character.setExpressionStyle(style);
            character.setResponseLength(ResponseLength.MEDIUM);
            character.setInitiative(InitiativeLevel.MEDIUM);
            character.setInternalMonologueEnabled(false);
            var message = new MessageResponse(
                    new UUID(0, 1),
                    new UUID(0, 2),
                    MessageRole.USER,
                    fixture.path("userPrompt").asText(),
                    Instant.EPOCH);
            var context = new ConversationContextBuilder(
                            new LlmSettings("", "fixture", "http://127.0.0.1/v1", 120, 20, 32000, 1024))
                    .build(character, List.of(message));
            if (row.path("guidance").asText().equals("previous")) {
                String current = ExpressionGuidance.forCharacter(character);
                var turns = new ArrayList<>(context.input());
                var system = turns.getFirst();
                int first = system.content().indexOf(current);
                if (first < 0 || system.content().indexOf(current, first + current.length()) >= 0)
                    throw new IllegalStateException("Expression guidance boundary changed");
                turns.set(
                        0,
                        new ConversationContextBuilder.Turn(
                                system.role(),
                                system.content().substring(0, first)
                                        + PreviousExpressionGuidance.forCharacter(character)
                                        + system.content().substring(first + current.length())));
                context = new ConversationContextBuilder.Context(
                        List.copyOf(turns), context.memoryIndex(), context.historyCharacters(), context.prefixSize());
            }
            result.add(new Case(row.path("id").asText(), row.path("guidance").asText(), style, context));
        }
        if (result.size() != 6 || result.stream().map(Case::id).distinct().count() != 6)
            throw new IllegalStateException("Expected exactly six unique cases");
        return List.copyOf(result);
    }

    public static String planHash() {
        try {
            byte[] data = new JsonMapper().writeValueAsString(cases()).getBytes(StandardCharsets.UTF_8);
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(data));
        } catch (java.security.NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    public static String fixtureHash() {
        try (var input = ExpressionEvaluationCases.class.getResourceAsStream("/expression/evaluation-v1.json")) {
            return HexFormat.of()
                    .formatHex(MessageDigest.getInstance("SHA-256")
                            .digest(Objects.requireNonNull(input).readAllBytes()));
        } catch (java.io.IOException | java.security.NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }
}
