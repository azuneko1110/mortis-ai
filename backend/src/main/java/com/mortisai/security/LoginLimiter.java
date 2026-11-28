package com.mortisai.security;

import java.time.Clock;
import java.util.HashMap;
import java.util.Map;
import org.springframework.stereotype.Component;

/** Bounded, single-instance login-attempt windows; no credentials or raw emails retained. */
@Component
public class LoginLimiter {
    private record Window(long until, int count) {}

    private final Map<String, Window> windows = new HashMap<>();
    private final java.util.concurrent.Semaphore verifications = new java.util.concurrent.Semaphore(2);
    private final Clock clock;

    public LoginLimiter(Clock clock) {
        this.clock = clock;
    }

    public boolean beginVerification() {
        return verifications.tryAcquire();
    }

    public void endVerification() {
        verifications.release();
    }

    public synchronized boolean allow(String address, String normalized) {
        long now = clock.millis();
        windows.values().removeIf(w -> w.until <= now);
        String ip = "ip:" + address, account = "account:" + com.mortisai.memory.MemoryHash.hash(normalized);
        if (windows.size() > 2048 || count(ip) >= 30 || count(account) >= 6) return false;
        increment(ip, now);
        increment(account, now);
        return true;
    }

    private int count(String key) {
        return windows.containsKey(key) ? windows.get(key).count : 0;
    }

    private void increment(String key, long now) {
        var before = windows.get(key);
        windows.put(
                key, new Window(before == null ? now + 60000 : before.until, before == null ? 1 : before.count + 1));
    }
}
