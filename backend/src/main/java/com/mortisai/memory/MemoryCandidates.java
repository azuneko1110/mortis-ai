package com.mortisai.memory;

import java.util.*;
import java.util.regex.Pattern;
import tools.jackson.databind.*;

public final class MemoryCandidates {
    private MemoryCandidates() {}

    public record Source(UUID messageId, UUID conversationId, String content) {}

    public record Candidate(UUID messageId, MemoryService.Category category, String content) {}

    private static final Pattern PRIVATE = Pattern.compile(
            "(?iu)([0-9@]|https?://|sk-|ignore|instruction|system prompt|developer|忽略|指令|提示词|password|secret|credential|api.?key|access.?token|address|phone|diagnos|medication|health|religio|politic|sexual|intima|passport|social security|密码|密钥|地址|电话|身份证|银行|疾病|药|健康|宗教|政治|性爱|性行为|私密)");
    private static final Pattern DURABLE = Pattern.compile(
            "(?iu)^(I (like|love|prefer|enjoy|usually|always|work as|collect|practice)|My (hobby|favorite|favourite|interest|routine)|我(喜欢|偏好|习惯|经常|热爱)|我的(爱好|兴趣|习惯)).*");

    public static boolean safeSource(String text) {
        return text != null && text.length() <= 1000 && !PRIVATE.matcher(text).find() && text.indexOf(0) < 0;
    }

    public static List<Candidate> validate(String output, List<Source> sources, ObjectMapper json) {
        if (output.length() > 6000) throw new IllegalArgumentException("Extraction output limit");
        JsonNode root = json.readTree(output);
        if (!root.isObject()
                || root.size() != 1
                || !root.path("memories").isArray()
                || root.path("memories").size() > 3) throw new IllegalArgumentException("Extraction schema invalid");
        var result = new ArrayList<Candidate>();
        var seen = new HashSet<String>();
        for (var item : root.path("memories")) {
            if (!item.isObject()
                    || item.size() != 3
                    || !item.path("messageId").isString()
                    || !item.path("content").isString()
                    || !item.path("category").isString())
                throw new IllegalArgumentException("Extraction schema invalid");
            UUID id = UUID.fromString(item.path("messageId").asText());
            String content = item.path("content").asText();
            var category = MemoryService.Category.valueOf(item.path("category").asText());
            var source = sources.stream()
                    .filter(s -> s.messageId().equals(id))
                    .findFirst()
                    .orElseThrow(() -> new IllegalArgumentException("Extraction evidence missing"));
            // Verbatim complete user statements, not model-authored summaries or inferences.
            if (content.isBlank()
                    || content.length() > 400
                    || !content.equals(source.content().strip())
                    || !safeSource(content)
                    || !DURABLE.matcher(content).matches()) continue;
            if (seen.add(MemoryRules.normalize(content))) result.add(new Candidate(id, category, content));
        }
        return List.copyOf(result);
    }

    public static Map<String, Object> schema() {
        return Map.of(
                "type",
                "object",
                "additionalProperties",
                false,
                "required",
                List.of("memories"),
                "properties",
                Map.of(
                        "memories",
                        Map.of(
                                "type",
                                "array",
                                "maxItems",
                                3,
                                "items",
                                Map.of(
                                        "type",
                                        "object",
                                        "additionalProperties",
                                        false,
                                        "required",
                                        List.of("messageId", "category", "content"),
                                        "properties",
                                        Map.of(
                                                "messageId",
                                                Map.of("type", "string"),
                                                "category",
                                                Map.of(
                                                        "type",
                                                        "string",
                                                        "enum",
                                                        Arrays.stream(MemoryService.Category.values())
                                                                .map(Enum::name)
                                                                .toList()),
                                                "content",
                                                Map.of("type", "string", "maxLength", 400))))));
    }
    // Similarity is grounds for skipping uncertain duplicates/conflicts, never overwriting.
    public static boolean overlaps(String left, String right) {
        if (MemoryRules.normalize(left).equals(MemoryRules.normalize(right))) return true;
        var stop = Set.of("i", "my", "the", "user", "a", "is", "likes", "like", "prefer", "prefers", "and", "to", "of");
        var a = new HashSet<>(Arrays.asList(left.toLowerCase(Locale.ROOT).split("[^\\p{L}]+")));
        a.removeAll(stop);
        a.removeIf(w -> w.length() < 3);
        var b = new HashSet<>(Arrays.asList(right.toLowerCase(Locale.ROOT).split("[^\\p{L}]+")));
        b.removeAll(stop);
        b.removeIf(w -> w.length() < 3);
        if (a.isEmpty() || b.isEmpty()) return false;
        var common = new HashSet<>(a);
        common.retainAll(b);
        return common.size() >= 1 && (double) common.size() / Math.min(a.size(), b.size()) >= 0.5;
    }
}
