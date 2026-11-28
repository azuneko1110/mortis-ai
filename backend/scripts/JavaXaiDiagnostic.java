import java.io.*;
import java.net.URI;
import java.net.http.*;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.nio.file.attribute.PosixFilePermissions;
import java.security.MessageDigest;
import java.time.Duration;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.Flow;
import java.util.concurrent.atomic.AtomicInteger;
import tools.jackson.databind.*;
import tools.jackson.databind.json.JsonMapper;

/** Isolated tool: no application imports, Maven, Spring, database or expression evaluation. */
public final class JavaXaiDiagnostic {
    static final String ENDPOINT = "https://api.x.ai/v1/responses";
    static final String PAYLOAD =
            "{\"model\":\"grok-4.7\",\"input\":\"Reply with exactly: OK\",\"max_output_tokens\":64}";
    static final byte[] WIRE = PAYLOAD.getBytes(StandardCharsets.UTF_8);
    static final String REQUEST_HASH = "b2ae171138f1be5686dae8b806031f4ada0aa4f9da11e4b5ddcf35bb85393755";
    static final JsonMapper JSON = JsonMapper.builder()
            .enable(tools.jackson.core.StreamReadFeature.STRICT_DUPLICATE_DETECTION)
            .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
            .build();
    static final Set<String> CODES = Set.of(
            "unauthenticated",
            "invalid_api_key",
            "authentication_error",
            "permission_denied",
            "insufficient_permissions",
            "model_not_found",
            "model_not_available",
            "deadline_exceeded",
            "invalid_argument",
            "invalid_request_error",
            "resource_exhausted",
            "rate_limit_exceeded",
            "insufficient_credits",
            "insufficient_quota",
            "credit_balance_exhausted",
            "no_credits",
            "billing_hard_limit_reached");
    static final Set<String> PARAMETERS = Set.of("model", "input", "max_output_tokens");

    static void require(boolean condition) {
        if (!condition) throw new IllegalArgumentException("Diagnostic gate refused.");
    }

    static String hash(byte[] bytes) throws Exception {
        return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));
    }

    static String revision() throws Exception {
        var process = new ProcessBuilder("git", "rev-parse", "HEAD")
                .redirectError(ProcessBuilder.Redirect.DISCARD)
                .start();
        String revision = new String(process.getInputStream().readAllBytes(), StandardCharsets.UTF_8).strip();
        require(process.waitFor() == 0 && revision.matches("[0-9a-f]{40}"));
        return revision;
    }

    static Map<String, Object> template(Path output) throws Exception {
        require(hash(WIRE).equals(REQUEST_HASH));
        var classes = new TreeMap<String, String>();
        for (String name : List.of("JavaXaiDiagnostic.class", "JavaXaiDiagnostic$LimitedBody.class")) {
            try (var input = JavaXaiDiagnostic.class.getResourceAsStream("/" + name)) {
                require(input != null);
                classes.put(name, hash(input.readAllBytes()));
            }
        }
        var dependencies = new TreeMap<String, String>();
        for (String entry : System.getProperty("java.class.path").split(java.io.File.pathSeparator)) {
            Path file = Path.of(entry);
            if (entry.endsWith(".jar")) dependencies.put(file.getFileName().toString(), hash(Files.readAllBytes(file)));
        }
        require(dependencies.size() == 3);
        var approval = new LinkedHashMap<String, Object>();
        approval.put("approved", false);
        approval.put("mode", "informed-cost");
        approval.put("provider", "xai");
        approval.put("model", "grok-4.7");
        approval.put("endpoint", ENDPOINT);
        approval.put("maxAttempts", 1);
        approval.put("maxVisibleOutputTokens", 64);
        approval.put("httpVersion", "HTTP_1_1");
        approval.put("syntheticOnly", true);
        approval.put("keyName", "mortis-ai-test");
        for (String flag : flags()) approval.put(flag, false);
        approval.put("sourceRevision", revision());
        approval.put("sourceSha256", hash(Files.readAllBytes(Path.of("backend/scripts/JavaXaiDiagnostic.java"))));
        approval.put("classSha256", classes);
        approval.put("dependencySha256", dependencies);
        approval.put("requestSha256", REQUEST_HASH);
        approval.put("outputDirectory", output.toString());
        return approval;
    }

    static List<String> flags() {
        return List.of(
                "dedicatedNonProductionKey",
                "acknowledgeUncertainReasoningCharges",
                "acknowledgeNoGuaranteedUsdLimit",
                "acknowledgeProviderDefaultStorage");
    }

    static void privateOwned(Path path) throws Exception {
        require(!Files.isSymbolicLink(path)
                && Files.getOwner(path).equals(Files.getOwner(Path.of(System.getProperty("user.home")))));
        var permissions = Files.getPosixFilePermissions(path);
        require(permissions.stream()
                .noneMatch(p -> p.name().startsWith("GROUP_") || p.name().startsWith("OTHERS_")));
    }

    static Path approved(Path file) throws Exception {
        privateOwned(file);
        require(Files.size(file) <= 32768);
        var actual = JSON.readTree(Files.readAllBytes(file));
        require(actual.path("outputDirectory").isString());
        Path output = Path.of(actual.path("outputDirectory").asString(""));
        require(output.isAbsolute()
                && output.normalize().equals(output)
                && output.getParent().toRealPath().equals(output.getParent()));
        privateOwned(output.getParent());
        require(!Files.exists(output, LinkOption.NOFOLLOW_LINKS));
        var expected = template(output);
        expected.put("approved", true);
        for (String flag : flags()) expected.put(flag, true);
        require(actual.equals(JSON.valueToTree(expected)));
        return output;
    }

    static void runtimeGates() {
        require("true".equals(System.getProperty("jdk.httpclient.disableRetryConnect"))
                && "false".equals(System.getProperty("jdk.httpclient.enableAllMethodRetry"))
                && System.getProperty("jdk.httpclient.HttpClient.log", "").isBlank()
                && System.getProperty("javax.net.debug", "").isBlank());
    }

    static String credential(String key) {
        require(key != null
                && key.startsWith("xai-")
                && key.length() > 4
                && key.chars().allMatch(c -> c >= 33 && c <= 126));
        return key;
    }

    static void writeNew(Path file, Object value) throws Exception {
        // Create with private permissions before opening; never truncate an existing record.
        Files.createFile(file, PosixFilePermissions.asFileAttribute(PosixFilePermissions.fromString("rw-------")));
        Files.writeString(
                file, JSON.writerWithDefaultPrettyPrinter().writeValueAsString(value) + "\n", StandardOpenOption.WRITE);
    }

    static Map<String, Object> live(Path approval) throws Exception {
        runtimeGates();
        Path output = approved(approval); // Before reading any credential or constructing HttpClient.
        String key = credential(System.getenv("XAI_EVALUATION_API_KEY"));
        return dispatch(output, key, URI.create(ENDPOINT));
    }

    static Map<String, Object> mock(Path approval, String key, URI endpoint) throws Exception {
        runtimeGates();
        require("http".equals(endpoint.getScheme())
                && "127.0.0.1".equals(endpoint.getHost())
                && endpoint.getUserInfo() == null
                && endpoint.getQuery() == null
                && endpoint.getFragment() == null
                && endpoint.getPath().equals("/v1/responses")
                && "xai-fixture-only".equals(key));
        return dispatch(approved(approval), credential(key), endpoint);
    }

    private static Map<String, Object> dispatch(Path output, String key, URI endpoint) throws Exception {
        Files.createDirectory(
                output, PosixFilePermissions.asFileAttribute(PosixFilePermissions.fromString("rwx------")));
        writeNew(
                output.resolve("attempt.json"),
                Map.of("attemptConsumed", true, "attempts", 1, "requestSha256", REQUEST_HASH));
        var result = new LinkedHashMap<String, Object>();
        result.put("attemptConsumed", true);
        result.put("attempts", 1);
        result.put("outcome", "transport_failure");
        result.put("usageAvailable", false);
        result.put("reportedCostAvailable", false);
        var observedStatus = new AtomicInteger();
        CompletableFuture<HttpResponse<byte[]>> future = null;
        HttpClient client = null;
        try {
            client = HttpClient.newBuilder()
                    .version(HttpClient.Version.HTTP_1_1)
                    .connectTimeout(Duration.ofSeconds(10))
                    .followRedirects(HttpClient.Redirect.NEVER)
                    .build();
            var request = HttpRequest.newBuilder(endpoint)
                    .version(HttpClient.Version.HTTP_1_1)
                    .timeout(Duration.ofSeconds(120))
                    .header("Content-Type", "application/json")
                    .header("Authorization", "Bearer " + key)
                    .POST(HttpRequest.BodyPublishers.ofByteArray(WIRE))
                    .build();
            future = client.sendAsync(request, info -> {
                observedStatus.set(info.statusCode());
                return new LimitedBody(info.statusCode() == 200 ? 2 * 1024 * 1024 : 16384);
            });
            var response = future.get(120, TimeUnit.SECONDS); // Includes the entire bounded body read.
            result.put("httpVersion", response.version().name());
            int limit = response.statusCode() == 200 ? 2 * 1024 * 1024 : 16384;
            byte[] raw = response.body();
            String kind = raw.length == 0 ? "empty" : raw.length > limit ? "oversized" : "object";
            JsonNode body = JSON.createObjectNode();
            if (kind.equals("object")) {
                try {
                    var parsed = JSON.readTree(raw);
                    if (parsed != null && parsed.isObject()) body = parsed;
                    else kind = "non_object";
                } catch (RuntimeException ignored) {
                    kind = "malformed";
                }
            }
            result.put("bodyKind", kind);
            if (response.statusCode() != 200) {
                result.put("outcome", "http_rejection");
                result.put("httpError", diagnostics(response.statusCode(), body, response.headers(), kind));
            } else {
                boolean matches = body.path("model").asString("").equals("grok-4.7");
                result.put("modelMatches", matches);
                String status = body.path("status").asString("");
                result.put(
                        "responseStatus",
                        Set.of("completed", "incomplete", "failed", "queued", "in_progress", "cancelled")
                                        .contains(status)
                                ? status
                                : "unrecognized");
                var usage = usage(body.path("usage"));
                result.put("usage", usage);
                result.put("usageAvailable", !usage.isEmpty());
                if (usage.containsKey("cost_in_usd_ticks")) {
                    result.put("reportedCostAvailable", true);
                    result.put(
                            "reportedCostUsd",
                            java.math.BigDecimal.valueOf((Long) usage.get("cost_in_usd_ticks"), 10)
                                    .toPlainString());
                }
                result.put(
                        "outcome",
                        matches && status.equals("completed") && kind.equals("object")
                                ? "completed"
                                : "unexpected_response");
            }
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            result.put("outcome", "interrupted");
        } catch (Exception ignored) {
            /* Never retain exception text, bodies or headers. */
        } finally {
            if (future != null && !future.isDone()) future.cancel(true);
            if (client != null) client.shutdownNow();
            if (observedStatus.get() != 0) result.put("httpStatus", observedStatus.get());
            writeNew(output.resolve("result.json"), result);
        }
        return result;
    }

    static Map<String, Object> diagnostics(int status, JsonNode body, HttpHeaders headers, String kind) {
        var error = body.path("error").isObject() ? body.path("error") : body;
        String code =
                error.path("code").isString() ? error.path("code").asString("").toLowerCase(Locale.ROOT) : "";
        String parameter = error.path("param").isString() ? error.path("param").asString("") : "";
        var ids = headers.allValues("x-request-id");
        boolean validId = ids.size() == 1
                && ids.getFirst()
                        .matches(
                                "(?:req_)?(?:[0-9a-fA-F]{32}|[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})");
        var safe = new LinkedHashMap<String, Object>();
        safe.put("httpStatus", status);
        safe.put("bodyKind", kind);
        safe.put(
                "category",
                switch (status) {
                    case 400, 422 -> "providerRequest";
                    case 401 -> "authentication";
                    case 403 -> "permissionDenied";
                    case 404 -> "modelUnavailable";
                    case 402 -> "quotaExceeded";
                    case 429 -> "rateLimited";
                    default -> "providerUnavailable";
                });
        safe.put("codeState", !error.hasNonNull("code") ? "absent" : CODES.contains(code) ? "recognized" : "discarded");
        safe.put(
                "parameterState",
                !error.hasNonNull("param") ? "absent" : PARAMETERS.contains(parameter) ? "recognized" : "discarded");
        safe.put("requestIdState", ids.isEmpty() ? "absent" : validId ? "recognized" : "discarded");
        if (CODES.contains(code)) safe.put("providerCode", code);
        if (PARAMETERS.contains(parameter)) safe.put("rejectedParameter", parameter);
        if (validId) safe.put("requestId", ids.getFirst());
        return safe;
    }

    static Map<String, Object> usage(JsonNode source) {
        var safe = new LinkedHashMap<String, Object>();
        for (String key : List.of(
                "input_tokens",
                "output_tokens",
                "total_tokens",
                "cost_in_usd_ticks",
                "num_sources_used",
                "num_server_side_tools_used")) {
            var value = source.path(key);
            if (value.isIntegralNumber() && value.canConvertToLong() && value.longValue() >= 0)
                safe.put(key, value.longValue());
        }
        for (String name : List.of("input_tokens_details", "output_tokens_details")) {
            String key = name.startsWith("input") ? "cached_tokens" : "reasoning_tokens";
            var value = source.path(name).path(key);
            if (value.isIntegralNumber() && value.canConvertToLong() && value.longValue() >= 0)
                safe.put(name, Map.of(key, value.longValue()));
        }
        return safe;
    }

    static final class LimitedBody implements HttpResponse.BodySubscriber<byte[]> {
        final int limit;
        final ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        final CompletableFuture<byte[]> completion = new CompletableFuture<>();
        Flow.Subscription subscription;

        LimitedBody(int limit) {
            this.limit = limit;
        }

        public CompletionStage<byte[]> getBody() {
            return completion;
        }

        public void onSubscribe(Flow.Subscription value) {
            subscription = value;
            value.request(1);
        }

        public void onNext(List<ByteBuffer> chunks) {
            for (var chunk : chunks) {
                int size = Math.min(chunk.remaining(), limit + 1 - bytes.size());
                byte[] part = new byte[size];
                chunk.get(part);
                bytes.writeBytes(part);
                if (bytes.size() > limit) {
                    subscription.cancel();
                    completion.complete(bytes.toByteArray());
                    return;
                }
            }
            subscription.request(1);
        }

        public void onError(Throwable error) {
            completion.completeExceptionally(error);
        }

        public void onComplete() {
            completion.complete(bytes.toByteArray());
        }
    }

    public static void main(String[] args) {
        try {
            require(args.length == 2);
            if (args[0].equals("--template"))
                System.out.println(
                        JSON.writerWithDefaultPrettyPrinter().writeValueAsString(template(Path.of(args[1]))));
            else {
                require(args[0].equals("--approval"));
                var result = live(Path.of(args[1]));
                System.out.println(JSON.writeValueAsString(result));
                if (!result.get("outcome").equals("completed")) System.exit(1);
            }
        } catch (Exception ignored) {
            System.err.println("Diagnostic refused or could not finish. Preserve files; no retry is authorized.");
            System.exit(2);
        }
    }
}
