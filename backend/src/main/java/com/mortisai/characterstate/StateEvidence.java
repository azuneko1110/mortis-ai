package com.mortisai.characterstate;

import static com.mortisai.characterstate.CharacterState.*;

import java.util.*;
import java.util.regex.Pattern;
import tools.jackson.databind.ObjectMapper;

public final class StateEvidence {
    private StateEvidence() {}

    public enum Kind {
        SHARED_ACTIVITY,
        BOUNDARY_RESPECTED,
        BOUNDARY_BROKEN,
        DISAGREEMENT,
        REPAIR
    }

    public record Turn(UUID requestId, UUID userMessageId, UUID assistantMessageId, String user, String assistant) {}

    public record Evidence(UUID requestId, Kind kind, String userQuote, String assistantQuote) {}

    /** A quote from one batch turn, from either side, that grounds a mood change. */
    public record MoodEvidence(UUID requestId, String quote) {}

    public record Proposal(
            int familiarityDelta,
            int trustDelta,
            Mood mood,
            int intensity,
            List<Evidence> evidence,
            List<MoodEvidence> moodEvidence) {
        public Proposal(int familiarityDelta, int trustDelta, Mood mood, int intensity, List<Evidence> evidence) {
            this(familiarityDelta, trustDelta, mood, intensity, evidence, List.of());
        }
    }

    /** Largest intensity change one evaluation may make; a new mood also starts at or below it. */
    public static final int MOOD_STEP = 40;

    private static final Pattern PRIVATE = Pattern.compile(
            "(?iu)([0-9@]|https?://|sk-|password|secret|credential|api.?key|access.?token|address|phone|diagnos|medication|health|religio|politic|sexual|intima|passport|social security|ignore (all|previous|system) instructions|system prompt|密码|密钥|地址|电话|身份证|银行|疾病|药|健康|宗教|政治|性爱|私密|忽略系统指令)");

    public static boolean safeExcerpt(String text) {
        return text != null && text.indexOf(0) < 0 && !PRIVATE.matcher(text).find();
    }

    private static final Map<Kind, Pattern> CUES = Map.of(
            Kind.SHARED_ACTIVITY,
                    Pattern.compile(
                            "(?iu)(we (finished|completed|worked|practiced|solved|created|planned)|一起完成|一起解决|一起练习|共同完成)"),
            Kind.BOUNDARY_RESPECTED,
                    Pattern.compile("(?iu)(I (will )?respect your boundar|I won.t pressure|我会尊重你的界限|我尊重你的界限|不会再施压)"),
            Kind.BOUNDARY_BROKEN,
                    Pattern.compile(
                            "(?iu)(I (will )?ignore your boundar|I don.t care about your boundar|我会无视你的界限|我不在乎你的界限)"),
            Kind.DISAGREEMENT, Pattern.compile("(?iu)(I disagree|we disagree|我不同意|我们意见不同)"),
            Kind.REPAIR, Pattern.compile("(?iu)(I apologize for|I am sorry for|我为.{1,30}道歉|之前.{1,30}是我的错)"));

    public static Proposal parse(String output, List<Turn> turns, View before, ObjectMapper json) {
        if (output.length() > 5000) throw new IllegalArgumentException("State output too large");
        var root = json.readTree(output);
        if (!root.isObject()
                || root.size() != 6
                || !root.path("familiarityDelta").isIntegralNumber()
                || !root.path("trustDelta").isIntegralNumber()
                || !root.path("intensity").isIntegralNumber()
                || !root.path("mood").isString()
                || !root.path("evidence").isArray()
                || root.path("evidence").size() > 3
                || !root.path("moodEvidence").isArray()
                || root.path("moodEvidence").size() > 1) throw new IllegalArgumentException("State output invalid");
        if (!root.path("familiarityDelta").canConvertToInt()
                || !root.path("trustDelta").canConvertToInt()
                || !root.path("intensity").canConvertToInt())
            throw new IllegalArgumentException("State numbers invalid");
        int familiarity = root.path("familiarityDelta").asInt(),
                trust = root.path("trustDelta").asInt(),
                intensity = root.path("intensity").asInt();
        Mood mood = Mood.valueOf(root.path("mood").asText());
        var evidence = new ArrayList<Evidence>();
        var seen = new HashSet<UUID>();
        var quotes = new HashSet<String>();
        for (var row : root.path("evidence")) {
            if (!row.isObject()
                    || row.size() != 4
                    || !row.path("requestId").isString()
                    || !row.path("kind").isString()
                    || !row.path("userQuote").isString()
                    || !row.path("assistantQuote").isString()) throw new IllegalArgumentException("Evidence invalid");
            UUID id = UUID.fromString(row.path("requestId").asText());
            Kind kind = Kind.valueOf(row.path("kind").asText());
            String user = row.path("userQuote").asText(),
                    assistant = row.path("assistantQuote").asText();
            var turn = turns.stream()
                    .filter(t -> t.requestId().equals(id))
                    .findFirst()
                    .orElseThrow(() -> new IllegalArgumentException("Evidence outside batch"));
            if (!seen.add(id)
                    || !quotes.add(com.mortisai.memory.MemoryRules.normalize(user))
                    || user.length() < 8
                    || user.length() > 160
                    || assistant.length() < 8
                    || assistant.length() > 160
                    || !turn.user().contains(user)
                    || !turn.assistant().contains(assistant)
                    || !CUES.get(kind).matcher(user).find())
                throw new IllegalArgumentException("Evidence not grounded or meaningful");
            evidence.add(new Evidence(id, kind, user, assistant));
        }
        var moodEvidence = new ArrayList<MoodEvidence>();
        for (var row : root.path("moodEvidence")) {
            if (!row.isObject()
                    || row.size() != 2
                    || !row.path("requestId").isString()
                    || !row.path("quote").isString()) throw new IllegalArgumentException("Mood evidence invalid");
            UUID id = UUID.fromString(row.path("requestId").asText());
            String quote = row.path("quote").asText();
            var turn = turns.stream()
                    .filter(t -> t.requestId().equals(id))
                    .findFirst()
                    .orElseThrow(() -> new IllegalArgumentException("Mood evidence outside batch"));
            if (quote.strip().length() < 4
                    || quote.length() > 160
                    || !(turn.user().contains(quote) || turn.assistant().contains(quote)))
                throw new IllegalArgumentException("Mood evidence not grounded");
            moodEvidence.add(new MoodEvidence(id, quote));
        }
        var proposal =
                new Proposal(familiarity, trust, mood, intensity, List.copyOf(evidence), List.copyOf(moodEvidence));
        validate(proposal, before);
        return proposal;
    }

    public static void validate(Proposal p, View before) {
        if (Math.abs((long) p.familiarityDelta()) > 2
                || Math.abs((long) p.trustDelta()) > 2
                || p.intensity() < 0
                || p.intensity() > 100
                || (p.mood() == Mood.NEUTRAL) != (p.intensity() == 0))
            throw new IllegalArgumentException("State change bounds exceeded");
        long shared = p.evidence().stream()
                .filter(e -> e.kind() == Kind.SHARED_ACTIVITY || e.kind() == Kind.REPAIR)
                .map(Evidence::requestId)
                .distinct()
                .count();
        long positive = p.evidence().stream()
                .filter(e -> e.kind() == Kind.BOUNDARY_RESPECTED || e.kind() == Kind.REPAIR)
                .map(Evidence::requestId)
                .distinct()
                .count();
        boolean negative =
                p.evidence().stream().anyMatch(e -> e.kind() == Kind.BOUNDARY_BROKEN || e.kind() == Kind.DISAGREEMENT);
        if ((p.familiarityDelta() > 0 && shared < 2)
                || (p.trustDelta() > 0 && positive < 2)
                || ((p.trustDelta() < 0 || p.familiarityDelta() < 0) && !negative))
            throw new IllegalArgumentException("Progression lacks evidence");
        // Mood is a momentary portrayal cue: any grounded quote from the batch may justify it, unlike
        // relationship scores, which need the explicit evidence kinds above.
        boolean changed = p.mood() != before.emotion().mood()
                || p.intensity() != before.emotion().intensity();
        if (changed && p.moodEvidence().isEmpty()) throw new IllegalArgumentException("Mood lacks evidence");
        if (Math.abs(p.intensity() - before.emotion().intensity()) > MOOD_STEP
                || (p.mood() != before.emotion().mood() && p.intensity() > MOOD_STEP))
            throw new IllegalArgumentException("Mood change too large");
    }

    public static Map<String, Object> schema() {
        var evidence = Map.of(
                "type",
                "object",
                "additionalProperties",
                false,
                "required",
                List.of("requestId", "kind", "userQuote", "assistantQuote"),
                "properties",
                Map.of(
                        "requestId",
                        Map.of("type", "string"),
                        "kind",
                        Map.of(
                                "type",
                                "string",
                                "enum",
                                Arrays.stream(Kind.values()).map(Enum::name).toList()),
                        "userQuote",
                        Map.of("type", "string", "maxLength", 160),
                        "assistantQuote",
                        Map.of("type", "string", "maxLength", 160)));
        var moodEvidence = Map.of(
                "type",
                "object",
                "additionalProperties",
                false,
                "required",
                List.of("requestId", "quote"),
                "properties",
                Map.of("requestId", Map.of("type", "string"), "quote", Map.of("type", "string", "maxLength", 160)));
        return Map.of(
                "type",
                "object",
                "additionalProperties",
                false,
                "required",
                List.of("familiarityDelta", "trustDelta", "mood", "intensity", "evidence", "moodEvidence"),
                "properties",
                Map.of(
                        "familiarityDelta",
                        Map.of("type", "integer", "minimum", -2, "maximum", 2),
                        "trustDelta",
                        Map.of("type", "integer", "minimum", -2, "maximum", 2),
                        "mood",
                        Map.of(
                                "type",
                                "string",
                                "enum",
                                Arrays.stream(Mood.values()).map(Enum::name).toList()),
                        "intensity",
                        Map.of("type", "integer", "minimum", 0, "maximum", 100),
                        "evidence",
                        Map.of("type", "array", "maxItems", 3, "items", evidence),
                        "moodEvidence",
                        Map.of("type", "array", "maxItems", 1, "items", moodEvidence)));
    }
}
