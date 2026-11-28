package com.mortisai.characterevent;

import java.text.Normalizer;
import java.time.Duration;
import java.util.*;
import java.util.regex.Pattern;
import org.springframework.stereotype.Component;

/** Bounded keyword participation, not semantic interest detection or permission to start. */
@Component
public class EventInvitationPolicy {
    public static final Duration WINDOW = Duration.ofHours(24),
            DISMISS_COOLDOWN = Duration.ofHours(24),
            LIFETIME = Duration.ofHours(24),
            POLL = Duration.ofSeconds(1);
    public static final int CONTEXT_LIMIT = 2048, BATCH = 16;

    public record Trigger(Set<String> topics, Set<String> activities, int minimumLetters) {
        public Trigger {
            topics = Set.copyOf(topics);
            activities = Set.copyOf(activities);
            if (topics.isEmpty()
                    || activities.isEmpty()
                    || topics.size() > 32
                    || activities.size() > 32
                    || minimumLetters < 12
                    || minimumLetters > 128) throw new IllegalArgumentException("Invalid invitation trigger bounds.");
            for (var terms : List.of(topics, activities))
                for (var term : terms)
                    if (term == null || term.isBlank() || term.length() > 48 || !term.equals(normalize(term)))
                        throw new IllegalArgumentException("Invitation terms must be bounded normalized text.");
        }
    }

    static String normalize(String value) {
        if (value == null) return "";
        String bounded = value.codePoints()
                .limit(CONTEXT_LIMIT)
                .collect(StringBuilder::new, StringBuilder::appendCodePoint, StringBuilder::append)
                .toString();
        return Normalizer.normalize(bounded, Normalizer.Form.NFKC)
                .toLowerCase(Locale.ROOT)
                .replaceAll("[\\p{Cf}]", "")
                .replaceAll("\\s+", " ")
                .strip();
    }

    public boolean matches(Trigger trigger, String user) {
        String text = normalize(user);
        if (text.codePoints().filter(Character::isLetter).count() < trigger.minimumLetters()) return false;
        return trigger.topics().stream().anyMatch(term -> contains(text, term))
                && trigger.activities().stream().anyMatch(term -> contains(text, term));
    }

    private boolean contains(String text, String term) {
        if (term.matches("[a-z ]+"))
            return Pattern.compile("(?<![a-z])" + Pattern.quote(term) + "(?![a-z])")
                    .matcher(text)
                    .find();
        return text.contains(term);
    }
}
