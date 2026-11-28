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

/** Closed test-only plans. No caller-supplied cases, counts, prompts or provider settings. */
public enum ExpressionEvaluationPlan {
    EXPRESSION_STYLE_AB_V1(List.of("D-old", "D-new", "R-new", "R-old", "L-old", "L-new")),
    LIGHT_NOVEL_TAG_CLOSURE_AB_V1(List.of("L-baseline", "L-candidate"));

    public static final String BASELINE_REVISION = "fc0e11c4f5b01c0d63f2c7975b612b554c671a64";
    public static final String CANDIDATE_REVISION = "677ff6a5487632cac79df40e61449e0154616256";
    public static final String ORIGINAL_REVISION = "a8e2c45efbe625aab63a58871e7ba15f8ee51e64";
    private static final JsonMapper JSON = JsonMapper.builder().build();
    private final List<String> ids;

    ExpressionEvaluationPlan(List<String> ids) {
        this.ids = ids;
    }

    public List<String> caseOrder() {
        return ids;
    }

    public int maxAttempts() {
        return ids.size();
    }

    public static ExpressionEvaluationPlan parse(String id) {
        try {
            return valueOf(id);
        } catch (RuntimeException error) {
            throw new IllegalArgumentException("Explicit supported expression plan required");
        }
    }

    public Map<String, String> guidanceRevisions(String reviewedRevision) {
        return this == EXPRESSION_STYLE_AB_V1
                ? Map.of("previous", ORIGINAL_REVISION, "updated", reviewedRevision)
                : Map.of("baseline", BASELINE_REVISION, "candidate", CANDIDATE_REVISION);
    }

    public List<ExpressionEvaluationCases.Case> cases() {
        if (this == EXPRESSION_STYLE_AB_V1) {
            var cases = ExpressionEvaluationCases.cases();
            if (!cases.stream().map(ExpressionEvaluationCases.Case::id).toList().equals(ids))
                throw new IllegalStateException("Six-case fixture order changed");
            return cases;
        }
        var fixture = ExpressionEvaluationCases.fixture();
        var persona = fixture.path("persona");
        var character = new Character(
                persona.path("name").asText(),
                persona.path("description").asText(),
                null,
                persona.path("personality").asText(),
                persona.path("systemPrompt").asText(),
                Instant.EPOCH);
        character.setExpressionStyle(ExpressionStyle.LIGHT_NOVEL);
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
        String current = ExpressionGuidance.forCharacter(character);
        String system = context.input().getFirst().content();
        int first = system.indexOf(current);
        if (first < 0 || system.indexOf(current, first + current.length()) >= 0)
            throw new IllegalStateException("Expression guidance boundary changed");
        var result = new ArrayList<ExpressionEvaluationCases.Case>();
        for (int i = 0; i < 2; i++) {
            var turns = new ArrayList<>(context.input());
            String frozen = i == 0
                    ? LightNovelBaselineGuidance.forCharacter(character)
                    : LightNovelCandidateGuidance.forCharacter(character);
            turns.set(
                    0,
                    new ConversationContextBuilder.Turn(
                            "system",
                            system.substring(0, first) + frozen + system.substring(first + current.length())));
            result.add(new ExpressionEvaluationCases.Case(
                    ids.get(i),
                    i == 0 ? "baseline" : "candidate",
                    ExpressionStyle.LIGHT_NOVEL,
                    new ConversationContextBuilder.Context(
                            List.copyOf(turns),
                            context.memoryIndex(),
                            context.historyCharacters(),
                            context.prefixSize())));
        }
        return List.copyOf(result);
    }
    /** Same wire object checked by the observer; the production adapter remains unchanged. */
    public static Map<String, Object> request(ConversationContextBuilder.Context context) {
        var input = new ArrayList<ConversationContextBuilder.Turn>();
        var system = new StringBuilder();
        for (var turn : context.input()) {
            if (turn.role().equals("system"))
                system.append("Application constraints:\n")
                        .append(turn.content())
                        .append("\n\n");
            else if (turn.role().equals("developer"))
                system.append("Character guidance, subordinate to application constraints:\n")
                        .append(turn.content())
                        .append("\n\n");
            else input.add(turn);
        }
        input.addFirst(new ConversationContextBuilder.Turn("system", system.toString()));
        return Map.of(
                "model",
                "grok-4.7",
                "input",
                input,
                "stream",
                true,
                "store",
                false,
                "max_output_tokens",
                1024,
                "tools",
                List.of());
    }

    public Map<String, String> requestSha256() {
        var hashes = new LinkedHashMap<String, String>();
        for (var item : cases()) hashes.put(item.id(), fingerprint(JSON.valueToTree(request(item.context()))));
        return Collections.unmodifiableMap(hashes);
    }

    public String fixtureHash() {
        return ExpressionEvaluationCases.fixtureHash();
    }

    public String planHash() {
        if (this == EXPRESSION_STYLE_AB_V1)
            return ExpressionEvaluationCases.planHash(); // Preserve the existing six-case fingerprint.
        return fingerprint(JSON.valueToTree(Map.of(
                "planId",
                name(),
                "cases",
                cases(),
                "fixtureSha256",
                fixtureHash(),
                "guidanceRevisions",
                guidanceRevisions("unused"),
                "requestSha256",
                requestSha256())));
    }
    /** Canonical JSON: recursively sorted object keys, array order retained, UTF-8, no whitespace. */
    public static String fingerprint(JsonNode value) {
        try {
            return HexFormat.of()
                    .formatHex(MessageDigest.getInstance("SHA-256")
                            .digest(JSON.writeValueAsString(sorted(value)).getBytes(StandardCharsets.UTF_8)));
        } catch (java.security.NoSuchAlgorithmException error) {
            throw new IllegalStateException("SHA-256 unavailable");
        }
    }

    private static JsonNode sorted(JsonNode value) {
        if (value.isObject()) {
            var node = JSON.createObjectNode();
            var fields = new TreeMap<String, JsonNode>();
            value.properties().forEach(e -> fields.put(e.getKey(), e.getValue()));
            fields.forEach((key, item) -> node.set(key, sorted(item)));
            return node;
        }
        if (value.isArray()) {
            var node = JSON.createArrayNode();
            value.forEach(item -> node.add(sorted(item)));
            return node;
        }
        return value;
    }
}
