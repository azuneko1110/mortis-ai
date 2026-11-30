package com.mortisai.characterevent;

import static com.mortisai.characterevent.CharacterEvent.*;

import java.util.*;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/**
 * Output contract for one model-written scene. Everything here is untrusted text: it is bounded, filtered and
 * rebuilt into authored-content records, and it can never name a choice ID, reward or promotion.
 */
public final class GeneratedScene {
    static final int MAX_OUTPUT = 20000;
    static final int TITLE_MIN = 2, TITLE_MAX = 24;
    static final int SCENE_MIN_BLOCKS = 2, SCENE_MAX_BLOCKS = 6;
    static final int OUTCOME_MIN_BLOCKS = 1, OUTCOME_MAX_BLOCKS = 4;
    static final int BLOCK_MAX = 400, CHOICE_MAX = 120, RECALL_MAX = 160;

    /** Markup, links and the chat expression marker are never rendered from scenes. */
    private static final List<String> MARKUP = List.of("[[", "<", "](", "http", "mortis-expression");

    /** Words that would break the fiction by naming the progression system. */
    private static final List<String> SYSTEM_WORDS = List.of(
            "familiarity",
            "trust score",
            "trust level",
            "affinity",
            "level up",
            "promotion",
            "relationship stage",
            "milestone",
            "好感度",
            "信任度",
            "熟悉度",
            "亲密度",
            "升级",
            "升阶",
            "关系阶段");

    public record Parsed(Content scene, Map<String, Content> outcomes, Map<String, String> recall) {}

    /** Why a model output was rejected; stored as the scene's failure code. */
    public static final class Invalid extends RuntimeException {
        Invalid(String message) {
            super(message, null, false, false);
        }
    }

    private GeneratedScene() {}

    public static Map<String, Object> schema(List<String> slots) {
        var block = Map.of(
                "type",
                "object",
                "additionalProperties",
                false,
                "required",
                List.of("type", "text"),
                "properties",
                Map.of(
                        "type",
                        Map.of("type", "string", "enum", List.of("narration", "dialogue")),
                        "text",
                        Map.of("type", "string", "maxLength", BLOCK_MAX)));
        var outcomeBlocks =
                Map.of("type", "array", "minItems", OUTCOME_MIN_BLOCKS, "maxItems", OUTCOME_MAX_BLOCKS, "items", block);
        return Map.of(
                "type",
                "object",
                "additionalProperties",
                false,
                "required",
                List.of("title", "scene", "choices", "outcomes", "recall"),
                "properties",
                Map.of(
                        "title",
                        Map.of("type", "string", "maxLength", TITLE_MAX),
                        "scene",
                        Map.of(
                                "type",
                                "array",
                                "minItems",
                                SCENE_MIN_BLOCKS,
                                "maxItems",
                                SCENE_MAX_BLOCKS,
                                "items",
                                block),
                        "choices",
                        slotted(slots, Map.of("type", "string", "maxLength", CHOICE_MAX)),
                        "outcomes",
                        slotted(slots, outcomeBlocks),
                        "recall",
                        slotted(slots, Map.of("type", "string", "maxLength", RECALL_MAX))));
    }

    private static Map<String, Object> slotted(List<String> slots, Map<String, ?> value) {
        var properties = new LinkedHashMap<String, Object>();
        slots.forEach(slot -> properties.put(slot, value));
        return Map.of("type", "object", "additionalProperties", false, "required", slots, "properties", properties);
    }

    public static Parsed parse(String output, List<String> slots, String language, ObjectMapper json) {
        if (output == null || output.length() > MAX_OUTPUT) throw new Invalid("too-large");
        JsonNode root;
        try {
            root = json.readTree(output);
        } catch (RuntimeException e) {
            throw new Invalid("not-json");
        }
        exactly(root, List.of("title", "scene", "choices", "outcomes", "recall"));
        var title = text(root.path("title"), TITLE_MAX);
        if (title.codePointCount(0, title.length()) < TITLE_MIN || title.contains("\n")) throw new Invalid("title");
        var scene = blocks(root.path("scene"), SCENE_MIN_BLOCKS, SCENE_MAX_BLOCKS);
        exactly(root.path("choices"), slots);
        exactly(root.path("outcomes"), slots);
        exactly(root.path("recall"), slots);
        var choices = new LinkedHashMap<String, String>();
        var outcomes = new LinkedHashMap<String, Content>();
        var recall = new LinkedHashMap<String, String>();
        var distinct = new HashSet<String>();
        for (var slot : slots) {
            var choice = text(root.path("choices").path(slot), CHOICE_MAX);
            if (choice.contains("\n") || !distinct.add(normalize(choice))) throw new Invalid("choices");
            choices.put(slot, choice);
            outcomes.put(
                    slot,
                    content(
                            language,
                            title,
                            blocks(root.path("outcomes").path(slot), OUTCOME_MIN_BLOCKS, OUTCOME_MAX_BLOCKS),
                            Map.of()));
            var line = text(root.path("recall").path(slot), RECALL_MAX);
            if (line.contains("\n") || line.contains("\r")) throw new Invalid("recall");
            recall.put(slot, line);
        }
        try {
            return new Parsed(content(language, title, scene, choices), outcomes, recall);
        } catch (IllegalArgumentException e) {
            throw new Invalid("bounds");
        }
    }

    private static Content content(String language, String title, List<Block> blocks, Map<String, String> choices) {
        try {
            return new Content(language, Map.of(language, new LocalizedContent(title, blocks, choices)));
        } catch (IllegalArgumentException e) {
            throw new Invalid("bounds");
        }
    }

    private static List<Block> blocks(JsonNode node, int min, int max) {
        if (!node.isArray() || node.size() < min || node.size() > max) throw new Invalid("blocks");
        var result = new ArrayList<Block>();
        for (var item : node) {
            exactly(item, List.of("type", "text"));
            var text = text(item.path("text"), BLOCK_MAX);
            switch (item.path("type").isString() ? item.path("type").asString() : "") {
                case "narration" -> result.add(Block.narration(text));
                case "dialogue" -> result.add(Block.dialogue(text));
                default -> throw new Invalid("block-type");
            }
        }
        return result;
    }

    private static void exactly(JsonNode node, List<String> keys) {
        if (!node.isObject() || node.size() != keys.size()) throw new Invalid("shape");
        for (var key : keys) if (!node.has(key)) throw new Invalid("shape");
    }

    private static String text(JsonNode node, int max) {
        if (!node.isString()) throw new Invalid("shape");
        var value = node.asString().strip();
        if (value.isEmpty() || value.length() > max) throw new Invalid("length");
        for (int i = 0; i < value.length(); i++) {
            char c = value.charAt(i);
            if (Character.isISOControl(c) && c != '\n') throw new Invalid("control");
        }
        var lower = value.toLowerCase(Locale.ROOT);
        for (var marker : MARKUP) if (lower.contains(marker)) throw new Invalid("markup");
        for (var word : SYSTEM_WORDS) if (lower.contains(word)) throw new Invalid("system-word");
        return value;
    }

    private static String normalize(String value) {
        return value.toLowerCase(Locale.ROOT).replaceAll("[\\s\\p{Punct}，。！？、…「」]", "");
    }
}
