package com.mortisai.summary;

import java.util.*;
import java.util.regex.Pattern;
import tools.jackson.databind.ObjectMapper;

// Grounded extractive highlights, not model-authored assertions or instructions.
public final class SummaryContent {
    private SummaryContent() {}

    private static final Pattern SENSITIVE = Pattern.compile(
            "(?iu)(sk-[a-z0-9]|password|credential|api.?key|access.?token|secret|https?://|[\\w.+-]+@[\\w.-]+|\\b[0-9]{6,}\\b|sexual|genitals|explicit intimate|naked|密码|密钥|身份证|银行卡|生殖器|性交|裸体|ignore (all|previous|system) instructions|system prompt|忽略系统指令)");

    public static String safe(String text) {
        return SENSITIVE.matcher(text).find() ? "[Sensitive content omitted]" : text;
    }

    private static boolean completeQuote(String source, String quote) {
        if (source.strip().equals(quote)
                || source.lines().anyMatch(line -> line.strip().equals(quote))) return true;
        return Arrays.stream(source.split("(?<=[.!?。！？])\\s+|(?<=[。！？])"))
                .anyMatch(sentence -> sentence.strip().equals(quote));
    }

    public static String validate(
            String output, String previous, List<ConversationSummaryStore.Turn> turns, int limit, ObjectMapper json) {
        if (output.length() > 10000) throw new IllegalArgumentException("Summary output too large");
        var root = json.readTree(output);
        if (!root.isObject()
                || root.size() != 1
                || !root.path("highlights").isArray()
                || root.path("highlights").size() > 8) throw new IllegalArgumentException("Summary schema invalid");
        var lines = new LinkedHashSet<String>();
        for (var item : root.path("highlights")) {
            if (!item.isObject()
                    || item.size() != 3
                    || !item.path("sourceId").isString()
                    || !item.path("speaker").isString()
                    || !item.path("quote").isString()) throw new IllegalArgumentException("Summary highlight invalid");
            String source = item.path("sourceId").asText(),
                    speaker = item.path("speaker").asText(),
                    quote = item.path("quote").asText();
            if (quote.isBlank()
                    || quote.length() < 4
                    || quote.length() > 280
                    || quote.contains("\n")
                    || quote.contains("\r")
                    || quote.indexOf(0) >= 0
                    || !safe(quote).equals(quote)
                    || quote.contains("[Sensitive content omitted]"))
                throw new IllegalArgumentException("Summary quote invalid");
            String line;
            if (source.equals("previous") && speaker.equals("PRIOR")) {
                if (previous.isBlank() || !completeQuote(previous, quote))
                    throw new IllegalArgumentException("Prior summary evidence missing");
                line = quote.startsWith("- USER: ") || quote.startsWith("- ASSISTANT: ") || quote.startsWith("- NOTE: ")
                        ? quote
                        : "- NOTE: " + quote;
            } else {
                UUID id = UUID.fromString(source);
                var turn = turns.stream()
                        .filter(t -> t.requestId().equals(id))
                        .findFirst()
                        .orElseThrow(() -> new IllegalArgumentException("Summary evidence outside batch"));
                String evidence = switch (speaker) {
                    case "USER" -> safe(turn.user().content());
                    case "ASSISTANT" -> safe(turn.assistant().content());
                    default -> throw new IllegalArgumentException("Summary speaker invalid");
                };
                if (quote.length() > 250 || !completeQuote(evidence, quote))
                    throw new IllegalArgumentException("Summary evidence not grounded");
                line = "- " + speaker + ": " + quote;
            }
            lines.add(line);
        }
        String summary = lines.isEmpty() ? "[No retained highlights for the covered turns.]" : String.join("\n", lines);
        if (summary.length() > limit) throw new IllegalArgumentException("Summary budget exceeded");
        return summary;
    }

    public static Map<String, Object> schema() {
        return Map.of(
                "type",
                "object",
                "additionalProperties",
                false,
                "required",
                List.of("highlights"),
                "properties",
                Map.of(
                        "highlights",
                        Map.of(
                                "type",
                                "array",
                                "maxItems",
                                8,
                                "items",
                                Map.of(
                                        "type",
                                        "object",
                                        "additionalProperties",
                                        false,
                                        "required",
                                        List.of("sourceId", "speaker", "quote"),
                                        "properties",
                                        Map.of(
                                                "sourceId",
                                                Map.of("type", "string"),
                                                "speaker",
                                                Map.of("type", "string", "enum", List.of("USER", "ASSISTANT", "PRIOR")),
                                                "quote",
                                                Map.of("type", "string", "maxLength", 280))))));
    }
}
