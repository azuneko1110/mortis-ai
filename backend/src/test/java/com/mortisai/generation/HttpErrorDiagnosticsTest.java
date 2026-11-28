package com.mortisai.generation;

import static org.assertj.core.api.Assertions.*;

import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.net.http.HttpHeaders;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.atomic.*;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import tools.jackson.databind.json.JsonMapper;

class HttpErrorDiagnosticsTest {
    private final JsonMapper json = JsonMapper.builder().build();
    private static final String ID = "12345678-1234-1234-1234-123456789abc";
    private static final String SECRET = "xai-SYNTHETIC_CREDENTIAL_NEVER_RETAIN";
    private final ConversationContextBuilder.Context context = new ConversationContextBuilder.Context(List.of(
            new ConversationContextBuilder.Turn("system", "SYNTHETIC_PRIVATE_PROMPT"),
            new ConversationContextBuilder.Turn("user", "SYNTHETIC_PRIVATE_USER_MESSAGE")));

    @ParameterizedTest
    @ValueSource(
            strings = {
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
                "billing_hard_limit_reached"
            })
    void recognizedCodesUseCanonicalLowerCase(String code) {
        var body = json.valueToTree(Map.of("code", code.toUpperCase(Locale.ROOT), "error", SECRET));
        var error = HttpErrorDiagnostics.sanitize(400, body, headers(Map.of()), "providerRequest");
        assertThat(error.fields()).containsEntry("providerCode", code).doesNotContainValue(SECRET);
    }

    @ParameterizedTest
    @ValueSource(
            strings = {
                "model",
                "input",
                "stream",
                "store",
                "max_output_tokens",
                "tools",
                "text",
                "text.format",
                "text.format.type",
                "text.format.name",
                "text.format.strict",
                "text.format.schema",
                "input[0].role",
                "input[1].content",
                "input[999].content"
            })
    void recognizedParameterPathsAreRetained(String parameter) {
        var error = HttpErrorDiagnostics.sanitize(
                400,
                json.valueToTree(Map.of("error", Map.of("code", "INVALID_ARGUMENT", "param", parameter))),
                headers(Map.of()),
                "providerRequest");
        assertThat(error.fields()).containsEntry("rejectedParameter", parameter);
    }

    @ParameterizedTest
    @ValueSource(
            strings = {
                "input[1000].content",
                "input[-1].role",
                "input[01].role",
                "input[0].content.SECRET",
                "input[0].SYNTHETIC_PRIVATE_PROMPT",
                "Authorization",
                "api_key",
                "max_output_tokens\nSECRET",
                "xai-SYNTHETIC_CREDENTIAL_NEVER_RETAIN",
                "/input/0/content"
            })
    void unknownParameterPathsAreOmitted(String parameter) {
        var error = HttpErrorDiagnostics.sanitize(
                400, json.valueToTree(Map.of("param", parameter)), headers(Map.of()), "providerRequest");
        assertThat(error.fields()).containsOnlyKeys("httpStatus", "category");
    }

    @ParameterizedTest
    @ValueSource(
            strings = {
                ID,
                "req_12345678123412341234123456789abc",
                "12345678123412341234123456789abc",
                "req_12345678-1234-1234-1234-123456789abc"
            })
    void validatedHeaderRequestIdentifiersAreRetained(String id) {
        assertThat(HttpErrorDiagnostics.sanitize(
                                400,
                                json.createObjectNode(),
                                headers(Map.of("X-Request-Id", List.of(id))),
                                "providerRequest")
                        .fields())
                .containsEntry("requestId", id);
    }

    @ParameterizedTest
    @ValueSource(
            strings = {
                SECRET,
                "SYNTHETIC_PRIVATE_PROMPT",
                "req_abc",
                "Bearer credential",
                "12345678-1234-1234-1234-123456789abc\nSECRET"
            })
    void invalidRequestIdentifiersAreOmitted(String id) {
        assertThat(HttpErrorDiagnostics.sanitize(
                                400,
                                json.createObjectNode(),
                                headers(Map.of("x-request-id", List.of(id))),
                                "providerRequest")
                        .fields())
                .containsOnlyKeys("httpStatus", "category");
    }

    @Test
    void ambiguousRequestIdentifiersAreOmitted() {
        assertThat(HttpErrorDiagnostics.sanitize(
                                400,
                                json.createObjectNode(),
                                headers(Map.of("x-request-id", List.of(ID, ID))),
                                "providerRequest")
                        .fields())
                .containsOnlyKeys("httpStatus", "category");
    }

    @Test
    void unknownFieldsWrongTypesAndFreeFormMessagesCannotEnterDiagnostics() {
        var body = json.valueToTree(Map.of(
                "error",
                Map.of(
                        "code",
                        SECRET,
                        "param",
                        List.of("model"),
                        "message",
                        SECRET,
                        "prompt",
                        "SYNTHETIC_PRIVATE_PROMPT"),
                "request_id",
                ID,
                "Authorization",
                SECRET,
                "usage",
                Map.of("content", SECRET)));
        var error = HttpErrorDiagnostics.sanitize(400, body, headers(Map.of("Authorization", List.of(SECRET))), SECRET);
        assertThat(error.fields()).isEqualTo(Map.of("httpStatus", 400, "category", "unexpected"));
        assertThat(error.toString()).doesNotContain(SECRET, "SYNTHETIC_PRIVATE_PROMPT");
        assertThatThrownBy(() -> error.fields().put("message", SECRET))
                .isInstanceOf(UnsupportedOperationException.class);
    }

    @ParameterizedTest
    @ValueSource(strings = {"", "null", "[]", "{malformed", "oversized", "unknown", "nested", "topLevel"})
    void rejectedHttpResponsesAreSanitizedWithOneDispatchAndNoDeltas(String variation) throws Exception {
        String body = switch (variation) {
            case "oversized" -> "{\"message\":\"" + SECRET.repeat(600) + "\",\"code\":\"invalid_argument\"}";
            case "unknown" -> json.writeValueAsString(Map.of("code", SECRET, "param", SECRET, "message", SECRET));
            case "nested" ->
                json.writeValueAsString(Map.of(
                        "error",
                        Map.of("code", "INVALID_ARGUMENT", "param", "max_output_tokens", "message", SECRET),
                        "prompt",
                        "SYNTHETIC_PRIVATE_PROMPT"));
            case "topLevel" ->
                json.writeValueAsString(
                        Map.of("code", "invalid_request_error", "param", "input[0].content", "error", SECRET));
            default -> variation;
        };
        var requests = new AtomicInteger();
        var server = server(400, body, requests);
        var observed = new ArrayList<HttpErrorDiagnostics>();
        var deltas = new ArrayList<String>();
        try {
            var provider = new XaiGrokLlmProvider(
                    settings(server), json, request -> {}, event -> fail("No SSE on HTTP 400"), observed::add);
            assertThatThrownBy(() -> provider.generate(context, new Cancellation(), deltas::add))
                    .isInstanceOfSatisfying(GenerationFailure.class, error -> {
                        assertThat(error.code()).isEqualTo("providerRequest");
                        assertThat(error.getMessage()).isEqualTo("Generation could not be completed.");
                    });
            assertThat(requests.get()).isOne();
            assertThat(deltas).isEmpty();
            assertThat(observed).hasSize(1);
            var fields = observed.getFirst().fields();
            assertThat(fields)
                    .containsEntry("httpStatus", 400)
                    .containsEntry("category", "providerRequest")
                    .containsEntry("requestId", ID);
            if (variation.equals("nested"))
                assertThat(fields)
                        .containsEntry("providerCode", "invalid_argument")
                        .containsEntry("rejectedParameter", "max_output_tokens");
            else if (variation.equals("topLevel"))
                assertThat(fields)
                        .containsEntry("providerCode", "invalid_request_error")
                        .containsEntry("rejectedParameter", "input[0].content");
            else assertThat(fields).containsOnlyKeys("httpStatus", "category", "requestId");
            assertThat(json.writeValueAsString(fields))
                    .doesNotContain(
                            SECRET,
                            "SYNTHETIC_PRIVATE_PROMPT",
                            "SYNTHETIC_PRIVATE_USER_MESSAGE",
                            "message",
                            "Authorization");
        } finally {
            server.stop(0);
        }
    }

    @Test
    @ExtendWith(OutputCaptureExtension.class)
    void failedObserverCannotChangeGenerationFailureOrRetry(CapturedOutput output) throws Exception {
        var requests = new AtomicInteger();
        var server = server(400, "{}", requests);
        try {
            var provider = new XaiGrokLlmProvider(settings(server), json, request -> {}, event -> {}, error -> {
                throw new IllegalStateException(SECRET);
            });
            assertThatThrownBy(() -> provider.generate(context, new Cancellation(), part -> {}))
                    .isInstanceOfSatisfying(
                            GenerationFailure.class,
                            error -> assertThat(error.code()).isEqualTo("providerRequest"));
            assertThat(requests.get()).isOne();
            assertThat(output.getAll())
                    .doesNotContain(SECRET, "SYNTHETIC_PRIVATE_PROMPT", "SYNTHETIC_PRIVATE_USER_MESSAGE");
        } finally {
            server.stop(0);
        }
    }

    @Test
    void successfulStreamingDoesNotInvokeTheHttpErrorObserver() throws Exception {
        var requests = new AtomicInteger();
        String stream = "data: {\"type\":\"response.output_text.delta\",\"delta\":\"Hello\"}\n\n"
                + "data: {\"type\":\"response.completed\",\"response\":{\"status\":\"completed\"}}\n\n";
        var server = server(200, stream, requests);
        try {
            var provider = new XaiGrokLlmProvider(
                    settings(server), json, request -> {}, event -> {}, error -> fail("No HTTP error on success"));
            var deltas = new ArrayList<String>();
            assertThat(provider.generate(context, new Cancellation(), deltas::add))
                    .isEqualTo("Hello");
            assertThat(deltas).containsExactly("Hello");
            assertThat(requests.get()).isOne();
        } finally {
            server.stop(0);
        }
    }

    private HttpServer server(int status, String body, AtomicInteger requests) throws Exception {
        var server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/v1/responses", exchange -> {
            requests.incrementAndGet();
            exchange.getRequestBody().readAllBytes();
            exchange.getResponseHeaders().set("x-request-id", ID);
            exchange.getResponseHeaders().set("Content-Type", status == 200 ? "text/event-stream" : "application/json");
            byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
            exchange.sendResponseHeaders(status, 0);
            exchange.getResponseBody().write(bytes);
            exchange.close();
        });
        server.start();
        return server;
    }

    private XaiSettings settings(HttpServer server) {
        return new XaiSettings(
                "fixture-only",
                "grok-4.7",
                "http://127.0.0.1:" + server.getAddress().getPort() + "/v1",
                5,
                1024);
    }

    private HttpHeaders headers(Map<String, List<String>> values) {
        return HttpHeaders.of(values, (key, value) -> true);
    }
}
