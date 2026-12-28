package com.mortisai.security;

import java.time.Clock;
import java.util.HashMap;
import java.util.Map;
import org.springframework.stereotype.Component;

/** Bounded, single-instance login-attempt windows; no credentials or raw emails retained. */
@Component
public class LoginLimiter {
    /** Attempts per minute. */
    static final int PER_NETWORK = 30, PER_ACCOUNT_AND_NETWORK = 6, PER_ACCOUNT = 30;

    private static final int MAX_WINDOWS = 8192;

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

    /**
     * The tight limit applies to one account from one network, so somebody who only knows an email address cannot keep
     * its owner from signing in. The wider account limit still bounds guessing spread over many networks.
     */
    public synchronized boolean allow(String address, String normalized) {
        long now = clock.millis();
        windows.values().removeIf(w -> w.until <= now);
        String hash = com.mortisai.memory.MemoryHash.hash(normalized);
        String ip = "ip:" + address, account = "account:" + hash, source = "source:" + address + ":" + hash;
        if (windows.size() > MAX_WINDOWS
                || count(ip) >= PER_NETWORK
                || count(source) >= PER_ACCOUNT_AND_NETWORK
                || count(account) >= PER_ACCOUNT) return false;
        increment(ip, now);
        increment(source, now);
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
