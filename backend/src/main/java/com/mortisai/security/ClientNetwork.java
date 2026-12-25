package com.mortisai.security;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.*;
import java.io.IOException;
import java.net.*;
import java.util.HexFormat;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

/**
 * The network a request comes from, for rate limits only: an IPv4 address or an IPv6 /64, which one household or
 * attacker holds as a whole. The frontend server reports the browser's address in {@link #HEADER}; it is believed only
 * when configured, because then nothing but that server can reach this one.
 */
@Component
public class ClientNetwork extends OncePerRequestFilter {
    public static final String HEADER = "X-Mortis-Client-IP";
    private static final ThreadLocal<String> CURRENT = new ThreadLocal<>();
    private final boolean trusted;

    public ClientNetwork(@Value("${mortis.security.trust-client-ip-header:false}") boolean trusted) {
        this.trusted = trusted;
    }

    /** Never null; requests without a known network share one bucket. */
    public static String current() {
        var network = CURRENT.get();
        return network == null ? "unknown" : network;
    }

    /** Carries the caller's network to another thread. */
    public static Runnable task(Runnable task) {
        String network = current();
        return () -> runAs(network, task);
    }

    static void runAs(String network, Runnable task) {
        var previous = CURRENT.get();
        try {
            CURRENT.set(network);
            task.run();
        } finally {
            if (previous == null) CURRENT.remove();
            else CURRENT.set(previous);
        }
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        CURRENT.set(network(request));
        try {
            chain.doFilter(request, response);
        } finally {
            CURRENT.remove();
        }
    }

    String network(HttpServletRequest request) {
        String reported = trusted ? parse(request.getHeader(HEADER)) : null;
        if (reported != null) return reported;
        String peer = parse(request.getRemoteAddr());
        return peer == null ? "unknown" : peer;
    }

    static String parse(String address) {
        if (address == null || address.length() > 45) return null;
        try {
            // Literals only: this never resolves a name.
            byte[] bytes = InetAddress.ofLiteral(address).getAddress();
            return bytes.length == 4
                    ? InetAddress.getByAddress(bytes).getHostAddress()
                    : HexFormat.of().formatHex(bytes, 0, 8) + "/64";
        } catch (IllegalArgumentException | UnknownHostException invalid) {
            return null;
        }
    }
}
