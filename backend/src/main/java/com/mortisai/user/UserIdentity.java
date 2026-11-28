package com.mortisai.user;

import java.util.Locale;
import java.util.regex.Pattern;

/** Deliberately ASCII email addresses; no provider-specific transformations. */
public final class UserIdentity {
    private static final Pattern EMAIL = Pattern.compile(
            "[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\\.[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+)*@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+");

    private UserIdentity() {}

    public static String email(String value) {
        if (value == null) throw new IllegalArgumentException("A valid email is required.");
        String email = value.strip();
        int at = email.indexOf('@');
        if (email.length() > 254 || at > 64 || !EMAIL.matcher(email).matches())
            throw new IllegalArgumentException("A valid email is required.");
        return email;
    }

    public static String normalizeEmail(String value) {
        return email(value).toLowerCase(Locale.ROOT);
    }

    public static String displayName(String value) {
        if (value == null
                || value.isBlank()
                || value.strip().length() > 80
                || value.codePoints().anyMatch(Character::isISOControl))
            throw new IllegalArgumentException("A display name of 1–80 characters is required.");
        return value.strip();
    }
}
