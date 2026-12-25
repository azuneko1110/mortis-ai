package com.mortisai.security;

import static org.assertj.core.api.Assertions.*;

import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;

class ClientNetworkTest {
    private static MockHttpServletRequest request(String reported) {
        var request = new MockHttpServletRequest();
        request.setRemoteAddr("172.18.0.4");
        if (reported != null) request.addHeader(ClientNetwork.HEADER, reported);
        return request;
    }

    @Test
    void believesTheReportedAddressOnlyWhenConfigured() {
        assertThat(new ClientNetwork(false).network(request("203.0.113.7"))).isEqualTo("172.18.0.4");
        var trusting = new ClientNetwork(true);
        assertThat(trusting.network(request("203.0.113.7"))).isEqualTo("203.0.113.7");
        for (String invalid : new String[] {null, "", "localhost", "203.0.113.7, 198.51.100.2", "203.0.113.999"})
            assertThat(trusting.network(request(invalid))).isEqualTo("172.18.0.4");
    }

    @Test
    void groupsIpv6AddressesByTheirSlash64() {
        assertThat(ClientNetwork.parse("2001:db8:1:2::1"))
                .isEqualTo(ClientNetwork.parse("2001:db8:1:2:ffff::9"))
                .isNotEqualTo(ClientNetwork.parse("2001:db8:1:3::1"));
        assertThat(ClientNetwork.parse("::ffff:203.0.113.7")).isEqualTo("203.0.113.7");
    }

    @Test
    void carriesTheNetworkToAnotherThreadAndRestoresIt() throws Exception {
        var seen = new AtomicReference<String>();
        ClientNetwork.runAs("203.0.113.7", () -> {
            var task = ClientNetwork.task(() -> seen.set(ClientNetwork.current()));
            try {
                Thread.ofVirtual().start(task).join();
            } catch (InterruptedException e) {
                throw new IllegalStateException(e);
            }
        });
        assertThat(seen).hasValue("203.0.113.7");
        assertThat(ClientNetwork.current()).isEqualTo("unknown");
    }
}
