package com.mortisai.progression;

import java.nio.charset.StandardCharsets;
import java.text.Normalizer;
import java.time.*;
import java.util.*;
import java.util.regex.Pattern;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.springframework.stereotype.Component;

/** Versioned participation heuristics, not semantic judgments about the user. */
@Component
public class ConversationProgressionPolicy {
    public static final int VERSION = 2,
            MIN_LETTERS = 12,
            MIN_DISTINCT = 5,
            TEXT_LIMIT = 512,
            SHINGLE_LIMIT = 64,
            HISTORY_LIMIT = 50,
            DAILY_CREDITS = 20,
            TRUST_PAIR = 2,
            EARLY_TRUST_CREDITS = 20,
            MAX_ATTEMPTS = 3,
            WORKER_BATCH = 16;
    public static final Duration COOLDOWN = Duration.ofSeconds(60),
            WINDOW = Duration.ofHours(24),
            RETENTION = Duration.ofDays(7),
            LEASE = Duration.ofSeconds(30),
            POLL = Duration.ofSeconds(1);
    public static final double NEAR_DUPLICATE = 0.80;
    private static final Pattern TRIVIAL = Pattern.compile(
            "(?:thankyouverymuch|hellothere|howareyou|thankyou|thanks|hello|okay|gotit|hey|hi|yes|no|ok|非常感谢|谢谢你|谢谢|您好|你好|好的|知道了|明白了)+");

    public record Facts(String reason, String fingerprint, List<String> shingles) {
        public Facts {
            shingles = List.copyOf(shingles);
        }
    }

    public record Prior(String fingerprint, List<String> shingles) {}

    public record Decision(String reason, boolean credited, int familiarity, int trust) {}

    public Facts prepare(String user, String assistant, byte[] key) {
        String text = normalize(user), reply = normalize(assistant);
        if (!participates(text) || !participates(reply)) return new Facts("CONTENT", null, List.of());
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(key, "HmacSHA256"));
            String fingerprint = digest(mac, text);
            var points = text.codePoints().toArray();
            var hashes = new TreeSet<String>();
            for (int i = 0; i + 2 < points.length; i++) {
                hashes.add(digest(mac, new String(points, i, 3)));
                if (hashes.size() > SHINGLE_LIMIT) hashes.pollLast();
            }
            return new Facts(null, fingerprint, List.copyOf(hashes));
        } catch (java.security.GeneralSecurityException error) {
            throw new IllegalStateException("Progression fingerprint unavailable.");
        }
    }

    private static String digest(Mac mac, String value) {
        return HexFormat.of().formatHex(mac.doFinal(value.getBytes(StandardCharsets.UTF_8)));
    }

    static String normalize(String value) {
        if (value == null) return "";
        var text = Normalizer.normalize(value, Normalizer.Form.NFKC).toLowerCase(Locale.ROOT);
        var out = new StringBuilder();
        text.codePoints().filter(Character::isLetter).limit(TEXT_LIMIT).forEach(out::appendCodePoint);
        return out.toString();
    }

    private static boolean participates(String text) {
        var points = text.codePoints().toArray();
        if (points.length < MIN_LETTERS
                || text.codePoints().distinct().count() < MIN_DISTINCT
                || TRIVIAL.matcher(text).matches()) return false;
        for (int period = 1; period <= Math.min(32, points.length / 2); period++) {
            if (points.length % period != 0) continue;
            boolean repeats = true;
            for (int i = period; i < points.length; i++)
                if (points[i] != points[i % period]) {
                    repeats = false;
                    break;
                }
            if (repeats) return false;
        }
        return true;
    }

    public boolean repeated(Facts facts, List<Prior> recent) {
        for (var previous : recent) {
            if (Objects.equals(facts.fingerprint(), previous.fingerprint())) return true;
            var union = new HashSet<>(facts.shingles());
            union.addAll(previous.shingles());
            var common = new HashSet<>(facts.shingles());
            common.retainAll(previous.shingles());
            if (!union.isEmpty() && (double) common.size() / union.size() >= NEAR_DUPLICATE) return true;
        }
        return false;
    }

    public Decision decide(
            Facts facts,
            List<Prior> recent,
            Instant completedAt,
            Instant lastCredit,
            int rollingCredits,
            long epochCredits) {
        if (facts.reason() != null) return new Decision(facts.reason(), false, 0, 0);
        if (repeated(facts, recent)) return new Decision("REPEAT", false, 0, 0);
        if (lastCredit != null && completedAt.isBefore(lastCredit)) return new Decision("CLOCK_ORDER", false, 0, 0);
        if (lastCredit != null && completedAt.isBefore(lastCredit.plus(COOLDOWN)))
            return new Decision("COOLDOWN", false, 0, 0);
        if (rollingCredits >= DAILY_CREDITS) return new Decision("ROLLING_LIMIT", false, 0, 0);
        return new Decision("CREDITED", true, 1, trustFor(epochCredits + 1));
    }

    /**
     * Trust earned by the given 1-based credit in the reset epoch: every credit during the early phase so first
     * impressions move quickly, then one per {@link #TRUST_PAIR} credits so closer stages stay earned.
     */
    static int trustFor(long credit) {
        if (credit <= EARLY_TRUST_CREDITS) return 1;
        return (credit - EARLY_TRUST_CREDITS) % TRUST_PAIR == 0 ? 1 : 0;
    }
}
