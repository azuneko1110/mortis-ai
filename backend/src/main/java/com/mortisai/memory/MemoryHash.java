package com.mortisai.memory;

import java.nio.charset.StandardCharsets;
import java.security.*;
import java.util.HexFormat;

public final class MemoryHash {
    private MemoryHash() {}

    public static String hash(String value) {
        try {
            return HexFormat.of()
                    .formatHex(MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 required", e);
        }
    }

    public static String content(String category, String content) {
        return hash(category + "\n" + content);
    }
}
