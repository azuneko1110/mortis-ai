import com.sun.net.httpserver.HttpServer;
import java.net.*;
import java.net.http.HttpHeaders;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.*;
import java.util.concurrent.atomic.*;

/** Run directly with the JDK. All dispatch fixtures use loopback and synthetic credentials. */
public final class JavaXaiDiagnosticTest {
    static final String SECRET = "xai-SYNTHETIC_SECRET_NEVER_RETAIN";
    static final String PRIVATE = "SYNTHETIC_PRIVATE_PROMPT_USER_TEXT_PROVIDER_CONTENT";
    static final String ID = "12345678-1234-1234-1234-123456789abc";
    static int cases;

    static void check(boolean condition) {
        if (!condition) throw new AssertionError("Offline diagnostic check failed.");
    }

    static void refuses(Action action) throws Exception {
        boolean refused = false;
        try {
            action.run();
        } catch (Exception expected) {
            refused = true;
        }
        check(refused);
    }

    interface Action {
        void run() throws Exception;
    }

    static Path approval(Path root, String name, boolean approved) throws Exception {
        var value = JavaXaiDiagnostic.template(root.resolve(name));
        value.put("approved", approved);
        for (String flag : JavaXaiDiagnostic.flags()) value.put(flag, approved);
        Path file = root.resolve(name + ".approval.json");
        JavaXaiDiagnostic.writeNew(file, value);
        return file;
    }

    static void fixture(Path root, String name, int status, String body, String expectedKind) throws Exception {
        var calls = new AtomicInteger();
        var authMatches = new AtomicBoolean();
        var bytesMatch = new AtomicBoolean();
        var minimalHeaders = new AtomicBoolean();
        var server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/v1/responses", exchange -> {
            calls.incrementAndGet();
            authMatches.set(("Bearer xai-fixture-only")
                    .equals(exchange.getRequestHeaders().getFirst("Authorization")));
            bytesMatch.set(Arrays.equals(exchange.getRequestBody().readAllBytes(), JavaXaiDiagnostic.WIRE));
            minimalHeaders.set(exchange.getRequestHeaders().getFirst("Accept") == null
                    && "application/json".equals(exchange.getRequestHeaders().getFirst("Content-Type"))
                    && exchange.getRequestHeaders().getFirst("Upgrade") == null
                    && exchange.getProtocol().equals("HTTP/1.1"));
            exchange.getResponseHeaders().set("x-request-id", ID);
            exchange.getResponseHeaders().set("Authorization", SECRET);
            if (status == 302) exchange.getResponseHeaders().set("Location", "/must-not-follow");
            exchange.sendResponseHeaders(status, 0);
            exchange.getResponseBody().write(body.getBytes(StandardCharsets.UTF_8));
            exchange.close();
        });
        server.start();
        try {
            Path file = approval(root, name, true);
            URI endpoint = URI.create("http://127.0.0.1:" + server.getAddress().getPort() + "/v1/responses");
            var result = JavaXaiDiagnostic.mock(file, "xai-fixture-only", endpoint);
            check(calls.get() == 1 && authMatches.get() && bytesMatch.get() && minimalHeaders.get());
            check(result.get("attemptConsumed").equals(true)
                    && result.get("attempts").equals(1));
            check(result.get("httpStatus").equals(status)
                    && result.get("httpVersion").equals("HTTP_1_1"));
            check(result.get("bodyKind").equals(expectedKind));
            Path output = root.resolve(name);
            byte[] saved = Files.readAllBytes(output.resolve("result.json"));
            String text = new String(saved, StandardCharsets.UTF_8);
            check(!text.contains(SECRET) && !text.contains(PRIVATE) && !text.contains("Authorization"));
            check(Files.getPosixFilePermissions(output)
                    .equals(java.nio.file.attribute.PosixFilePermissions.fromString("rwx------")));
            check(Files.getPosixFilePermissions(output.resolve("result.json"))
                    .equals(java.nio.file.attribute.PosixFilePermissions.fromString("rw-------")));
            refuses(() -> JavaXaiDiagnostic.mock(file, "xai-fixture-only", endpoint));
            check(calls.get() == 1 && Arrays.equals(saved, Files.readAllBytes(output.resolve("result.json"))));
            if (status == 200 && name.equals("success")) {
                check(result.get("outcome").equals("completed"));
                check(result.get("reportedCostUsd").equals("0.0010060000"));
            } else check(result.get("outcome").equals(status == 200 ? "unexpected_response" : "http_rejection"));
            if (name.equals("known-error")) {
                var error = (Map<?, ?>) result.get("httpError");
                check(error.get("providerCode").equals("invalid_argument"));
                check(error.get("rejectedParameter").equals("max_output_tokens"));
                check(error.get("requestId").equals(ID));
                check(result.get("reportedCostAvailable").equals(false));
            }
            cases++;
        } finally {
            server.stop(0);
        }
    }

    public static void main(String[] args) throws Exception {
        Path root = Files.createTempDirectory("java-diagnostic-offline-").toRealPath();
        check(JavaXaiDiagnostic.hash(JavaXaiDiagnostic.WIRE).equals(JavaXaiDiagnostic.REQUEST_HASH));
        // Independent frozen bytes/hash from the successful Python request, not a reserialized object.
        check(JavaXaiDiagnostic.PAYLOAD.equals(
                "{\"model\":\"grok-4.7\",\"input\":\"Reply with exactly: OK\",\"max_output_tokens\":64}"));
        check(JavaXaiDiagnostic.REQUEST_HASH.equals(
                "b2ae171138f1be5686dae8b806031f4ada0aa4f9da11e4b5ddcf35bb85393755"));
        cases++;
        String success = "{\"model\":\"grok-4.7\",\"status\":\"completed\",\"output\":\"" + PRIVATE
                + "\",\"usage\":{\"input_tokens\":1247,\"output_tokens\":40,\"total_tokens\":1287,\"cost_in_usd_ticks\":10060000,"
                + "\"output_tokens_details\":{\"reasoning_tokens\":39,\"secret\":\"" + SECRET + "\"},\"unknown\":\""
                + PRIVATE + "\"}}";
        fixture(root, "success", 200, success, "object");
        fixture(
                root,
                "known-error",
                400,
                "{\"error\":{\"code\":\"INVALID_ARGUMENT\",\"param\":\"max_output_tokens\",\"message\":\"" + SECRET
                        + "\"},\"prompt\":\"" + PRIVATE + "\"}",
                "object");
        fixture(root, "unknown-error", 400, "{\"code\":\"" + SECRET + "\",\"param\":\"" + PRIVATE + "\"}", "object");
        fixture(root, "empty", 400, "", "empty");
        fixture(root, "malformed", 400, SECRET, "malformed");
        fixture(root, "array", 400, "[]", "non_object");
        fixture(root, "duplicate", 400, "{\"code\":\"invalid_argument\",\"code\":\"" + SECRET + "\"}", "malformed");
        fixture(root, "trailing", 400, "{}{}", "malformed");
        fixture(root, "oversized", 400, "{\"message\":\"" + PRIVATE.repeat(400) + "\"}", "oversized");
        fixture(root, "large-success", 200, " ".repeat(2 * 1024 * 1024 + 1), "oversized");
        fixture(root, "redirect", 302, "{}", "object");
        fixture(
                root,
                "wrong-model",
                200,
                "{\"model\":\"" + SECRET + "\",\"status\":\"completed\",\"output\":\"" + PRIVATE + "\"}",
                "object");
        fixture(root, "wrong-types", 200, "{\"model\":{},\"status\":123,\"usage\":\"" + SECRET + "\"}", "object");
        for (String invalid :
                Arrays.asList(null, "", "xai-", "wrong-prefix", SECRET + " ", SECRET + "\n", "xai-\u200b")) {
            refuses(() -> JavaXaiDiagnostic.credential(invalid));
            cases++;
        }
        Path unapproved = approval(root, "unapproved", false);
        refuses(() -> JavaXaiDiagnostic.live(unapproved));
        check(!Files.exists(root.resolve("unapproved")));
        cases++;
        var valid = JavaXaiDiagnostic.JSON.valueToTree(JavaXaiDiagnostic.template(root.resolve("invalid-fields")));
        var fields = new ArrayList<String>();
        valid.properties().forEach(entry -> fields.add(entry.getKey()));
        for (String field : fields) {
            var changed = (tools.jackson.databind.node.ObjectNode) valid.deepCopy();
            changed.put("approved", true);
            JavaXaiDiagnostic.flags().forEach(flag -> changed.put(flag, true));
            changed.remove(field);
            Path file = root.resolve("missing-" + field + ".json");
            JavaXaiDiagnostic.writeNew(file, changed);
            refuses(() -> JavaXaiDiagnostic.approved(file));
            cases++;
        }
        for (String field : List.of(
                "sourceSha256", "requestSha256", "sourceRevision", "classSha256", "dependencySha256", "maxAttempts")) {
            var changed = (tools.jackson.databind.node.ObjectNode) valid.deepCopy();
            changed.put("approved", true);
            JavaXaiDiagnostic.flags().forEach(flag -> changed.put(flag, true));
            changed.put(field, "wrong");
            Path file = root.resolve("changed-" + field + ".json");
            JavaXaiDiagnostic.writeNew(file, changed);
            refuses(() -> JavaXaiDiagnostic.approved(file));
            cases++;
        }
        for (String variation :
                List.of("true-as-number", "fractional-attempts", "unexpected-field", "mixed-cost-mode")) {
            var changed = (tools.jackson.databind.node.ObjectNode) valid.deepCopy();
            changed.put("approved", true);
            JavaXaiDiagnostic.flags().forEach(flag -> changed.put(flag, true));
            switch (variation) {
                case "true-as-number" -> changed.put("approved", 1);
                case "fractional-attempts" -> changed.put("maxAttempts", 1.5);
                case "unexpected-field" -> changed.put("retries", true);
                case "mixed-cost-mode" -> changed.put("mode", "strict-budget");
            }
            Path file = root.resolve(variation + ".json");
            JavaXaiDiagnostic.writeNew(file, changed);
            refuses(() -> JavaXaiDiagnostic.approved(file));
            cases++;
        }
        var headers = HttpHeaders.of(Map.of("x-request-id", List.of(SECRET)), (a, b) -> true);
        var safe = JavaXaiDiagnostic.diagnostics(
                400,
                JavaXaiDiagnostic.JSON.readTree("{\"code\":\"" + SECRET + "\",\"param\":\"" + PRIVATE + "\"}"),
                headers,
                "object");
        check(!safe.containsKey("requestId")
                && !safe.containsKey("providerCode")
                && !safe.containsKey("rejectedParameter"));
        cases++;
        var usage = JavaXaiDiagnostic.usage(JavaXaiDiagnostic.JSON.readTree(
                "{\"input_tokens\":true,\"total_tokens\":-1,\"output_tokens\":1.5,\"cost_in_usd_ticks\":\"" + SECRET
                        + "\"}"));
        check(usage.isEmpty());
        cases++;
        String oldFlag = System.getProperty("jdk.httpclient.disableRetryConnect");
        System.setProperty("jdk.httpclient.disableRetryConnect", "false");
        refuses(JavaXaiDiagnostic::runtimeGates);
        System.setProperty("jdk.httpclient.disableRetryConnect", oldFlag);
        cases++;
        System.setProperty("jdk.httpclient.HttpClient.log", "headers");
        refuses(JavaXaiDiagnostic::runtimeGates);
        System.clearProperty("jdk.httpclient.HttpClient.log");
        cases++;
        // Closed loopback port: a failed send still consumes the single allowance.
        int port;
        try (var socket = new java.net.ServerSocket(0, 0, InetAddress.getByName("127.0.0.1"))) {
            port = socket.getLocalPort();
        }
        Path failed = approval(root, "connect-failure", true);
        var failedResult = JavaXaiDiagnostic.mock(
                failed, "xai-fixture-only", URI.create("http://127.0.0.1:" + port + "/v1/responses"));
        check(failedResult.get("outcome").equals("transport_failure")
                && failedResult.get("attempts").equals(1));
        refuses(() -> JavaXaiDiagnostic.mock(
                failed, "xai-fixture-only", URI.create("http://127.0.0.1:" + port + "/v1/responses")));
        cases++;
        var disconnectCalls = new AtomicInteger();
        var disconnect = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        disconnect.createContext("/v1/responses", exchange -> {
            disconnectCalls.incrementAndGet();
            exchange.getRequestBody().readAllBytes();
            exchange.close();
        });
        disconnect.start();
        try {
            var result = JavaXaiDiagnostic.mock(
                    approval(root, "disconnect", true),
                    "xai-fixture-only",
                    URI.create("http://127.0.0.1:" + disconnect.getAddress().getPort() + "/v1/responses"));
            check(result.get("outcome").equals("transport_failure") && disconnectCalls.get() == 1);
            cases++;
        } finally {
            disconnect.stop(0);
        }
        // CLI has no endpoint override; fixture entry refuses live hosts and non-fixture keys.
        Path scope = approval(root, "scope", true);
        refuses(() -> JavaXaiDiagnostic.mock(scope, "xai-fixture-only", URI.create(JavaXaiDiagnostic.ENDPOINT)));
        refuses(() -> JavaXaiDiagnostic.mock(scope, SECRET, URI.create("http://127.0.0.1:1/v1/responses")));
        check(!Files.exists(root.resolve("scope")));
        cases++;
        System.out.println(
                "PASS: " + cases + " offline diagnostic cases; loopback fixtures only; no real credentials accessed.");
    }
}
