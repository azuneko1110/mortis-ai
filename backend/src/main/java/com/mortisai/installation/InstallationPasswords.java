package com.mortisai.installation;

import java.nio.CharBuffer;
import java.util.Map;
import org.springframework.security.crypto.argon2.Argon2PasswordEncoder;
import org.springframework.security.crypto.password.DelegatingPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;

public final class InstallationPasswords {
    private InstallationPasswords() {}

    public static PasswordEncoder encoder() {
        // Argon2id: 19 MiB, two iterations, one lane; versioned encoding for Phase 2B.
        return new DelegatingPasswordEncoder(
                "argon2", Map.of("argon2", new Argon2PasswordEncoder(16, 32, 1, 19456, 2)));
    }

    public static CharBuffer validated(char[] password) {
        if (password == null || password.length < 15 || password.length > 1024)
            throw new IllegalArgumentException("Password must contain 15–1024 characters.");
        for (char c : password)
            if (Character.isISOControl(c))
                throw new IllegalArgumentException("Password contains unsupported control characters.");
        return CharBuffer.wrap(password);
    }
}
