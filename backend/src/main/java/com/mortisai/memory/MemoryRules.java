package com.mortisai.memory;

import java.text.Normalizer;
import java.util.*;

// Intentionally narrow: exact explicit interests, no free-form personal data or model guesses.
public final class MemoryRules {
    private MemoryRules() {}

    private static final Map<String, String> INTERESTS = Map.ofEntries(
            Map.entry("heavy metal", "heavy metal music"),
            Map.entry("metal", "heavy metal music"),
            Map.entry("重金属", "heavy metal music"),
            Map.entry("jazz", "jazz music"),
            Map.entry("爵士乐", "jazz music"),
            Map.entry("classical music", "classical music"),
            Map.entry("古典音乐", "classical music"),
            Map.entry("reading", "reading"),
            Map.entry("阅读", "reading"),
            Map.entry("painting", "painting"),
            Map.entry("绘画", "painting"),
            Map.entry("video games", "video games"),
            Map.entry("电子游戏", "video games"));

    public static Optional<String> preference(String input) {
        String text = Normalizer.normalize(input, Normalizer.Form.NFKC)
                .strip()
                .toLowerCase(Locale.ROOT)
                .replaceAll("[.!。！]+$", "");
        String interest;
        if (text.startsWith("i like ")) interest = text.substring(7);
        else if (text.startsWith("my favorite music genre is ")) interest = text.substring(27);
        else if (text.startsWith("我喜欢")) interest = text.substring(3).strip();
        else return Optional.empty();
        return Optional.ofNullable(INTERESTS.get(interest)).map(value -> "User likes " + value + ".");
    }

    public static String normalize(String content) {
        return Normalizer.normalize(preference(content).orElse(content), Normalizer.Form.NFKC)
                .toLowerCase(Locale.ROOT)
                .replaceAll("[\\p{P}\\s]+", "");
    }
}
