package com.mortisai.characterstate;

import jakarta.validation.constraints.*;
import java.time.*;
import java.util.UUID;

public final class CharacterState {
    private CharacterState() {}

    public enum Stage {
        STRANGER,
        ACQUAINTANCE,
        FAMILIAR,
        CLOSE
    }

    public enum Mood {
        NEUTRAL,
        HAPPY,
        SAD,
        WORRIED,
        FRUSTRATED,
        CALM
    }

    /** How a character in romance shows its feelings; AUTO follows the personality description. */
    public enum RomanceStyle {
        AUTO,
        TSUNDERE,
        DIRECT,
        RESERVED,
        CLINGY
    }

    public enum Mode {
        OFF,
        MANUAL,
        LLM_ASSISTED
    }

    /** How readily the character opens up romantically; NEVER keeps the relationship a friendship. */
    public enum Disposition {
        OPEN,
        SLOW,
        NEVER
    }

    public enum RomanceStatus {
        NONE,
        INTERESTED,
        DATING
    }

    /** The application's answer to a user confession, decided before the reply is generated. */
    public enum ConfessionOutcome {
        ACCEPT,
        NOT_YET,
        DECLINE
    }

    /** Wait after a confession that was not accepted before the user can confess again. */
    public static final Duration CONFESSION_COOLDOWN = Duration.ofHours(72);
    /** How far below the acceptance threshold a confession still earns NOT_YET instead of DECLINE. */
    public static final int NOT_YET_MARGIN = 20;
    /** Affection after a break-up: below the feelings threshold, so they fade and must grow again. */
    public static final int BREAKUP_AFFECTION = 20;

    /** Affection at which developing feelings start to show, once the stage is at least FAMILIAR. */
    public static final int INTEREST_AFFECTION = 30;
    /** Automatic affection never passes this for a NEVER character: fond, but only as a friend. */
    public static final int NEVER_AFFECTION_CAP = 40;

    public record Relationship(int familiarity, int trust, Stage stage, Instant updatedAt, long version) {}

    /**
     * Opt-in fictional romance track, guarded by the relationship version. {@code confessionAvailableAt} is when the
     * confession cooldown ends, or null when the user may confess now (cooldown is not a guarantee of eligibility).
     */
    public record Romance(
            boolean enabled,
            Disposition disposition,
            int affection,
            RomanceStatus status,
            Instant confessionAvailableAt,
            RomanceStyle style) {
        public static final Romance DISABLED = new Romance(false, Disposition.SLOW, 0, RomanceStatus.NONE);

        public Romance {
            if (style == null) style = RomanceStyle.AUTO;
        }

        public Romance(boolean enabled, Disposition disposition, int affection, RomanceStatus status) {
            this(enabled, disposition, affection, status, null, RomanceStyle.AUTO);
        }

        public Romance(
                boolean enabled,
                Disposition disposition,
                int affection,
                RomanceStatus status,
                Instant confessionAvailableAt) {
            this(enabled, disposition, affection, status, confessionAvailableAt, RomanceStyle.AUTO);
        }

        public Romance withStyle(RomanceStyle value) {
            return new Romance(enabled, disposition, affection, status, confessionAvailableAt, value);
        }
    }

    public record Emotion(Mood mood, int intensity, Instant updatedAt, long version) {}

    public record Settings(
            Mode mode, long version, boolean basicProgressionEnabled, boolean basicProgressionEffective) {
        public Settings(Mode mode, long version) {
            this(mode, version, false, false);
        }
    }

    public record View(
            UUID characterId, Relationship relationship, Emotion emotion, Settings settings, Romance romance) {
        public View(UUID characterId, Relationship relationship, Emotion emotion, Settings settings) {
            this(characterId, relationship, emotion, settings, Romance.DISABLED);
        }
    }

    public record Versions(
            @NotNull @PositiveOrZero Long relationshipVersion,
            @NotNull @PositiveOrZero Long emotionVersion,
            @NotNull @PositiveOrZero Long settingsVersion) {}

    public record Input(
            @NotNull @Min(0) @Max(100) Integer familiarity,
            @NotNull @Min(0) @Max(100) Integer trust,
            @NotNull Stage stage,
            @NotNull Mood mood,
            @NotNull @Min(0) @Max(100) Integer intensity,
            @NotNull Mode mode,
            @NotNull @PositiveOrZero Long relationshipVersion,
            @NotNull @PositiveOrZero Long emotionVersion,
            @NotNull @PositiveOrZero Long settingsVersion,
            Boolean basicProgressionEnabled,
            Boolean romanceEnabled,
            Disposition romanceDisposition,
            @Min(0) @Max(100) Integer affection,
            RomanceStyle romanceStyle) {
        /** Romance fields are optional: an absent field preserves the saved value for older clients. */
        public Input(
                Integer familiarity,
                Integer trust,
                Stage stage,
                Mood mood,
                Integer intensity,
                Mode mode,
                Long relationshipVersion,
                Long emotionVersion,
                Long settingsVersion,
                Boolean basicProgressionEnabled,
                Boolean romanceEnabled,
                Disposition romanceDisposition,
                Integer affection) {
            this(
                    familiarity,
                    trust,
                    stage,
                    mood,
                    intensity,
                    mode,
                    relationshipVersion,
                    emotionVersion,
                    settingsVersion,
                    basicProgressionEnabled,
                    romanceEnabled,
                    romanceDisposition,
                    affection,
                    null);
        }

        public Input(
                Integer familiarity,
                Integer trust,
                Stage stage,
                Mood mood,
                Integer intensity,
                Mode mode,
                Long relationshipVersion,
                Long emotionVersion,
                Long settingsVersion,
                Boolean basicProgressionEnabled) {
            this(
                    familiarity,
                    trust,
                    stage,
                    mood,
                    intensity,
                    mode,
                    relationshipVersion,
                    emotionVersion,
                    settingsVersion,
                    basicProgressionEnabled,
                    null,
                    null,
                    null);
        }

        public Input(
                Integer familiarity,
                Integer trust,
                Stage stage,
                Mood mood,
                Integer intensity,
                Mode mode,
                Long relationshipVersion,
                Long emotionVersion,
                Long settingsVersion) {
            this(
                    familiarity,
                    trust,
                    stage,
                    mood,
                    intensity,
                    mode,
                    relationshipVersion,
                    emotionVersion,
                    settingsVersion,
                    null,
                    null,
                    null,
                    null);
        }
    }

    /** The relationship a new character starts with. The stage may be any whose minimum scores are met. */
    public record InitialRelationship(
            @NotNull Stage stage,
            @NotNull @Min(0) @Max(100) Integer familiarity,
            @NotNull @Min(0) @Max(100) Integer trust,
            @NotNull @Min(0) @Max(100) Integer affection) {}

    public static Emotion decay(Emotion value, Instant now) {
        long steps = Math.max(0, Duration.between(value.updatedAt(), now).toMinutes()) / 30;
        int intensity = (int) Math.max(0, value.intensity() - Math.min(100, steps * 5));
        return new Emotion(intensity == 0 ? Mood.NEUTRAL : value.mood(), intensity, value.updatedAt(), value.version());
    }

    public static void validate(int familiarity, int trust, Stage stage, Mood mood, int intensity) {
        if (familiarity < 0
                || familiarity > 100
                || trust < 0
                || trust > 100
                || stage == null
                || mood == null
                || intensity < 0
                || intensity > 100
                || (mood == Mood.NEUTRAL) != (intensity == 0))
            throw new IllegalArgumentException("Invalid fictional state");
    }

    public record PromotionMinimum(int familiarity, int trust) {}

    public static PromotionMinimum promotionMinimum(Stage stage) {
        return switch (stage) {
            case STRANGER -> new PromotionMinimum(0, 0);
            case ACQUAINTANCE -> new PromotionMinimum(10, 5);
            case FAMILIAR -> new PromotionMinimum(35, 25);
            case CLOSE -> new PromotionMinimum(70, 60);
        };
    }

    /**
     * The stage after an automatic score change: one step up when the next stage's minimum is met, otherwise
     * unchanged. Automatic changes never demote; manual edits use {@link #transition} instead.
     */
    public static Stage promoted(Stage stage, int familiarity, int trust) {
        if (stage == Stage.CLOSE) return stage;
        var next = Stage.values()[stage.ordinal() + 1];
        var minimum = promotionMinimum(next);
        return familiarity >= minimum.familiarity() && trust >= minimum.trust() ? next : stage;
    }

    public static void transition(Stage before, Stage after, int familiarity, int trust) {
        if (Math.abs(before.ordinal() - after.ordinal()) > 1)
            throw new IllegalArgumentException("Stages change one step at a time");
        if (after.ordinal() <= before.ordinal()) return;
        requireMinimum(after, familiarity, trust);
    }

    /** Rejects a stage whose minimum scores are not met, whatever the stage before it. */
    public static void requireMinimum(Stage stage, int familiarity, int trust) {
        var minimum = promotionMinimum(stage);
        if (familiarity < minimum.familiarity() || trust < minimum.trust())
            throw new IllegalArgumentException("Stage requires sufficient familiarity and trust");
    }

    /**
     * The romance status implied by the current values. Developing feelings appear and fade with affection and stage;
     * disabling romance or choosing NEVER always clears the status, even DATING. DATING is only entered by an explicit
     * outcome, never derived.
     */
    public static RomanceStatus romanceStatus(
            RomanceStatus current, boolean enabled, Disposition disposition, Stage stage, int affection) {
        if (!enabled || disposition == Disposition.NEVER) return RomanceStatus.NONE;
        if (current == RomanceStatus.DATING) return current;
        return stage.compareTo(Stage.FAMILIAR) >= 0 && affection >= INTEREST_AFFECTION
                ? RomanceStatus.INTERESTED
                : RomanceStatus.NONE;
    }

    /** Affection one credited interaction adds: only with romance enabled and from the FAMILIAR stage on. */
    public static int affectionGain(Romance romance, Stage stage) {
        if (!romance.enabled() || stage.compareTo(Stage.FAMILIAR) < 0) return 0;
        int cap = romance.disposition() == Disposition.NEVER ? NEVER_AFFECTION_CAP : 100;
        return romance.affection() < cap ? 1 : 0;
    }

    /** Minimum affection to accept a confession at the CLOSE stage, or -1 when the character never accepts. */
    public static int acceptAffection(Disposition disposition) {
        return switch (disposition) {
            case OPEN -> 60;
            case SLOW -> 75;
            case NEVER -> -1;
        };
    }

    /**
     * Decides a confession from saved values only, never from dialogue: ACCEPT at CLOSE with enough affection,
     * NOT_YET when feelings are near the threshold from FAMILIAR on, otherwise a kind DECLINE.
     */
    public static ConfessionOutcome confessionOutcome(Romance romance, Stage stage) {
        int threshold = acceptAffection(romance.disposition());
        if (threshold < 0) return ConfessionOutcome.DECLINE;
        if (stage == Stage.CLOSE && romance.affection() >= threshold) return ConfessionOutcome.ACCEPT;
        if (stage.compareTo(Stage.FAMILIAR) >= 0 && romance.affection() >= threshold - NOT_YET_MARGIN)
            return ConfessionOutcome.NOT_YET;
        return ConfessionOutcome.DECLINE;
    }

    public static String context(View state) {
        return context(state, null);
    }

    /** Character context, plus a one-turn directive when the latest user message is a decided confession. */
    public static String context(View state, ConfessionOutcome confession) {
        return baseContext(state) + confession(confession);
    }

    private static String confession(ConfessionOutcome outcome) {
        if (outcome == null) return "";
        String portrayal = switch (outcome) {
            case ACCEPT ->
                "ACCEPT. Accept it in the character's own voice and pace; this begins the fictional relationship.";
            case NOT_YET ->
                "NOT_YET. Show the feelings are real and welcome, but say it is not the right time yet."
                        + " Leave warm hope without promising anything.";
            case DECLINE ->
                "DECLINE. Decline gently and sincerely, value the bond, and keep the friendship;"
                        + " do not hint that persistence will change the answer.";
        };
        return "\nThe user's latest message is a romantic confession. The application has decided the answer: "
                + portrayal
                + " This decision overrides the general confession guidance above; never mention the decision, scores or rules.";
    }

    private static String baseContext(View state) {
        var relationship = state.relationship();
        var emotion = state.emotion();
        String guidance = switch (relationship.stage()) {
            case STRANGER ->
                "Keep the social distance natural to this character: polite or neutral address, few personal questions."
                        + " Avoid presuming familiarity, deep trust or intimacy.";
            case ACQUAINTANCE ->
                "Everyday exchanges may feel easier: small talk and mild humor fit."
                        + " Explore established interests while keeping personal matters guarded.";
            case FAMILIAR ->
                "Everyday personal stories may come more easily; casual address and gentle teasing fit if in character."
                        + " Occasionally revisit a shared interest when it fits.";
            case CLOSE ->
                "Personal feelings or vulnerability may come more freely, as may care about things the user shared before."
                        + " Keep independent preferences and room to disagree.";
        };
        return "\n\nFictional portrayal state (subordinate to stable personality and application rules):"
                + "\nRelationship stage: " + relationship.stage() + "; familiarity: " + relationship.familiarity()
                + "/100; trust: " + relationship.trust() + "/100. Mood: " + emotion.mood() + "; intensity: "
                + emotion.intensity() + "/100."
                + "\nUse this recorded stage regardless of dialogue; it bounds how close you act. " + guidance
                + "\nWithin this stage, familiarity shapes conversational ease; trust independently shapes willingness to confide."
                + "\nEase (familiarity " + band(relationship.familiarity()) + "): " + ease(relationship.familiarity())
                + "\nConfiding (trust " + band(relationship.trust()) + "): " + confiding(relationship.trust())
                + "\nShow all of this in the character's own voice; a reserved persona shows closeness subtly."
                + " Mood colors this moment only. Ground shared experiences in supplied history or memories."
                + " Never grant rewards or change stage in dialogue."
                + " These are fictional cues, not consciousness or a psychological assessment of the user."
                + romance(state.romance(), emotion.mood());
    }

    static String romance(Romance romance, Mood mood) {
        if (romance == null || !romance.enabled())
            return " Closeness never implies romance, exclusivity, sexual consent or obligations. Respect boundaries; avoid pressure or dependence.";
        String disposition = switch (romance.disposition()) {
            case OPEN -> "Romantically, this character opens up relatively readily.";
            case SLOW -> "Romantically, this character warms slowly and cautiously.";
            case NEVER ->
                "This character does not pursue romance with the user; meet romantic advances kindly, as a valued friend.";
        };
        String status = switch (romance.status()) {
            case NONE ->
                "No romantic feelings have developed yet; do not invent them. If the user confesses, respond kindly and honestly without returning feelings.";
            case INTERESTED ->
                "Undeclared romantic feelings are developing. Let them show subtly: noticing and remembering small things about the user,"
                        + " occasional shyness or warmth, lingering on shared moments, at most a faint, quickly hidden pang when the user"
                        + " mentions someone else. Do not confess or ask the user out."
                        + " If the user confesses, show the feelings are real but leave the answer open; never declare the relationship started.";
            case DATING ->
                "The user and this character are in a fictional romantic relationship. Affection, pet names and shared plans fit;"
                        + " keep the character's own views and room to disagree."
                        + " Occasional lighthearted jealousy, playful sulking, wanting attention or saying it missed the user are"
                        + " natural here when they fit the character: keep them brief and affectionate, make up warmly, and do not"
                        + " put them in every reply. " + expressiveness(romance.affection()) + moodCue(mood)
                        + " Physical affection such as holding hands, hugs and kisses may be described tenderly; for anything sexual,"
                        + " fade to black or cut to a later scene instead of describing it.";
        };
        String style = romance.status() == RomanceStatus.NONE || romance.disposition() == Disposition.NEVER
                ? ""
                : " " + style(romance.style());
        return "\nFictional romance (opt-in; affection: " + romance.affection() + "/100; status: " + romance.status()
                + "). " + disposition + " " + status + style
                + " Never change romance status in dialogue. Feelings are flavor, never control: never forbid or criticize the"
                + " user's real-life friends or relationships, demand proof of loyalty, guilt the user about time away,"
                + " threaten, give a lasting silent treatment, or make the user responsible for the character's feelings."
                + " Respect boundaries; avoid pressure or dependence.";
    }

    /** How this character shows romantic feelings; AUTO leaves it to the personality description. */
    static String style(RomanceStyle style) {
        return switch (style) {
            case AUTO -> "Express these feelings in the way this character's personality suggests.";
            case TSUNDERE ->
                "Romantic style: tsundere. Shows affection by denying it: teasing, flustered denials, jealousy it will not admit,"
                        + " care disguised as complaints, softening when caught off guard.";
            case DIRECT ->
                "Romantic style: direct. Says feelings plainly: openly says it misses the user, asks for attention or affection,"
                        + " and admits jealousy honestly and lightly.";
            case RESERVED ->
                "Romantic style: reserved. Rarely says feelings aloud; shows them through actions, remembered details and quiet"
                        + " gestures. Jealousy shows only as a brief pause or a pointed little question.";
            case CLINGY ->
                "Romantic style: affectionate and clingy. Loves attention: playful pouting, asking the user to stay a little"
                        + " longer, open delight when the user returns, but never guilt.";
        };
    }

    /** Affection tunes how openly a dating character shows these feelings. */
    static String expressiveness(int affection) {
        return affection >= 80
                ? "With affection this high, the character is at ease showing these feelings."
                : affection >= 60
                        ? "Show these feelings with some restraint."
                        : "Affection is still modest: show these feelings rarely and shyly.";
    }

    private static String moodCue(Mood mood) {
        return switch (mood) {
            case SAD, WORRIED -> " In this mood the character may seek a little comfort or reassurance from the user.";
            case FRUSTRATED -> " In this mood a short, playful sulk fits, but it should soften quickly.";
            case HAPPY -> " In this mood the character may be playful and openly affectionate.";
            case NEUTRAL, CALM -> "";
        };
    }

    /** Score bands that tune tone within the recorded stage; they never change the stage itself. */
    static String band(int score) {
        return score < 25 ? "low" : score < 60 ? "moderate" : "high";
    }

    static String ease(int familiarity) {
        return switch (band(familiarity)) {
            case "low" -> "phrasing stays careful and somewhat formal, with little shared shorthand.";
            case "moderate" -> "phrasing is relaxed; earlier topics from supplied history may come up naturally.";
            default ->
                "rhythm is easy and unguarded; in-jokes or picking up an earlier thread fit when history supports them.";
        };
    }

    static String confiding(int trust) {
        return switch (band(trust)) {
            case "low" -> "deflect or keep it brief when asked about own worries, past or weaknesses.";
            case "moderate" -> "share opinions and small personal details when asked; keep deeper worries vague.";
            default -> "may volunteer a real worry or uncertainty, and take the user's advice seriously.";
        };
    }
}
