package com.mortisai;

import static org.assertj.core.api.Assertions.*;

import com.mortisai.generation.*;
import com.sun.net.httpserver.HttpServer;
import java.math.BigDecimal;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.*;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Consumer;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import tools.jackson.databind.node.ObjectNode;

class ExpressionUsageReportingTest {
    @TempDir
    Path temporary;

    static final String RAW = "[[mortis-expression:v1]]\n[dialogue]谢谢。[/dialogue]";

    static class MockXai implements AutoCloseable {
        final HttpServer server;
        final AtomicInteger requests = new AtomicInteger();
        final List<tools.jackson.databind.JsonNode> payloads = new CopyOnWriteArrayList<>();

        MockXai(int status, Consumer<ObjectNode> change) throws Exception {
            server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
            server.createContext("/v1/responses", exchange -> {
                requests.incrementAndGet();
                payloads.add(ExpressionEvaluation.JSON.readTree(
                        new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8)));
                if (status != 200) {
                    if (status == 400)
                        exchange.getResponseHeaders().set("x-request-id", "12345678-1234-1234-1234-123456789abc");
                    exchange.sendResponseHeaders(status, 0);
                    String body = status == 400
                            ? "{\"error\":{\"code\":\"INVALID_ARGUMENT\",\"param\":\"max_output_tokens\",\"message\":\"DO_NOT_PERSIST xai-SYNTHETIC_SECRET\"},\"prompt\":\"DO_NOT_PERSIST\"}"
                            : "{\"error\":{\"code\":\"unknown\",\"message\":\"DO_NOT_PERSIST\"}}";
                    exchange.getResponseBody().write(body.getBytes(StandardCharsets.UTF_8));
                    exchange.close();
                    return;
                }
                var response = ExpressionEvaluation.JSON.createObjectNode();
                response.put("model", "grok-4.7");
                response.put("status", "completed");
                response.put("max_output_tokens", 1024);
                response.put("store", false);
                response.putArray("tools");
                response.put("background", false);
                response.put("service_tier", "default");
                response.putNull("previous_response_id");
                var usage = response.putObject("usage");
                usage.put("input_tokens", 100);
                usage.put("output_tokens", 2010);
                usage.put("total_tokens", 2110);
                usage.putObject("input_tokens_details").put("cached_tokens", 20);
                usage.putObject("output_tokens_details").put("reasoning_tokens", 2000);
                usage.put("cost_in_usd_ticks", 2000000000L); // USD 0.20, intentionally above some planning estimates.
                usage.put("num_sources_used", 0);
                usage.put("num_server_side_tools_used", 0);
                change.accept(response);
                String data = "data: "
                        + ExpressionEvaluation.JSON.writeValueAsString(
                                Map.of("type", "response.output_text.delta", "delta", RAW))
                        + "\n\n" + "data: "
                        + ExpressionEvaluation.JSON.writeValueAsString(
                                Map.of("type", "response.completed", "response", response))
                        + "\n\n";
                exchange.getResponseHeaders().set("Content-Type", "text/event-stream");
                exchange.sendResponseHeaders(200, 0);
                exchange.getResponseBody().write(data.getBytes(StandardCharsets.UTF_8));
                exchange.close();
            });
            server.start();
        }

        ObservedExpressionProvider provider() {
            return new ObservedExpressionProvider(new XaiSettings(
                    "fixture-only",
                    "grok-4.7",
                    "http://127.0.0.1:" + server.getAddress().getPort() + "/v1",
                    120,
                    1024));
        }

        @Override
        public void close() {
            server.stop(0);
        }
    }

    private ExpressionEvaluation.Approval informed(Path path) {
        return new ExpressionEvaluation.Approval(
                path, ExpressionEvaluation.CostMode.INFORMED, null, null, new BigDecimal("0.01"));
    }

    private ObjectNode documentedUsage() {
        try (var input = getClass().getResourceAsStream("/expression/xai-usage-metadata-v1.json")) {
            var fixture = ExpressionEvaluation.JSON.readTree(Objects.requireNonNull(input));
            var usage = (ObjectNode) fixture.path("core").deepCopy();
            fixture.path("documentedOptional")
                    .properties()
                    .forEach(entry -> usage.set(entry.getKey(), entry.getValue()));
            return usage;
        } catch (java.io.IOException e) {
            throw new AssertionError(e);
        }
    }

    @ParameterizedTest
    @ValueSource(booleans = {false, true})
    void documentedMetadataPreservesSixAttemptCostAccountingInBothModes(boolean strict) throws Exception {
        try (var mock = new MockXai(200, response -> response.set("usage", documentedUsage()))) {
            Path directory = temporary.resolve(strict ? "documented-strict" : "documented-informed");
            var approval = strict
                    ? new ExpressionEvaluation.Approval(
                            directory,
                            ExpressionEvaluation.CostMode.STRICT,
                            new BigDecimal("0.03"),
                            new BigDecimal("0.005"),
                            null)
                    : informed(directory);
            ExpressionEvaluation.runMock(approval, mock.provider());
            assertThat(mock.requests.get()).isEqualTo(6);
            var record = ExpressionEvaluation.JSON.readTree(Files.readString(directory.resolve("L-new.json")));
            assertThat(record.path("reportedCostUsd").decimalValue()).isEqualByComparingTo("0.0047");
            assertThat(record.path("cumulativeReportedCostUsd").decimalValue()).isEqualByComparingTo("0.0282");
            assertThat(record.path("usage")
                            .path("output_tokens_details")
                            .path("reasoning_tokens")
                            .asInt())
                    .isEqualTo(413);
            assertThat(record.path("providerReport").has("usageFailure")).isFalse();
            assertThatExceptionOfType(FileAlreadyExistsException.class)
                    .isThrownBy(() -> ExpressionEvaluation.runMock(approval, mock.provider()));
            assertThat(mock.requests.get()).isEqualTo(6);
        }
    }

    @ParameterizedTest
    @ValueSource(
            strings = {
                "unknown",
                "positiveTool",
                "nanoDisagreement",
                "missingContextCount",
                "nullContext",
                "contextOverflow"
            })
    void malformedDocumentedUsageStopsAfterOneAttemptAndPreservesSanitizedEvidence(String variation) throws Exception {
        try (var mock = new MockXai(200, response -> {
            var usage = documentedUsage();
            switch (variation) {
                case "unknown" -> usage.put("DO_NOT_PERSIST_FIELD_NAME", "DO_NOT_PERSIST_VALUE");
                case "positiveTool" -> ((ObjectNode) usage.path("server_side_tool_usage_details")).put("mcp_calls", 1);
                case "nanoDisagreement" -> usage.put("cost_in_nano_usd", 4700001);
                case "missingContextCount" -> ((ObjectNode) usage.path("context_details")).remove("output_tokens");
                case "nullContext" -> usage.putNull("context_details");
                case "contextOverflow" ->
                    ((ObjectNode) usage.path("context_details"))
                            .put("input_tokens", new java.math.BigInteger("9223372036854775808"));
            }
            response.set("usage", usage);
        })) {
            Path directory = temporary.resolve("documented-failure-" + variation);
            assertThatThrownBy(() -> ExpressionEvaluation.runMock(informed(directory), mock.provider()))
                    .isInstanceOf(RuntimeException.class);
            assertThat(mock.requests.get()).isOne();
            Path file = directory.resolve("D-old.failed.json");
            String saved = Files.readString(file);
            var failed = ExpressionEvaluation.JSON.readTree(saved);
            assertThat(failed.path("attemptConsumed").asBoolean()).isTrue();
            assertThat(failed.path("attempts").asInt()).isOne();
            assertThat(failed.path("providerReport").path("reportedCostUsd").decimalValue())
                    .isEqualByComparingTo("0.0047");
            var diagnostic = failed.path("providerReport").path("usageFailure");
            assertThat(diagnostic.properties())
                    .extracting(Map.Entry::getKey)
                    .containsExactlyInAnyOrder("location", "reason", "optionalFieldsPresent");
            assertThat(diagnostic
                            .path("optionalFieldsPresent")
                            .path("context_details")
                            .asBoolean())
                    .isTrue();
            assertThat(saved).doesNotContain("DO_NOT_PERSIST");
            assertThat(Files.exists(directory.resolve("D-new.request.json"))).isFalse();
            assertThatExceptionOfType(FileAlreadyExistsException.class)
                    .isThrownBy(() -> ExpressionEvaluation.runMock(informed(directory), mock.provider()));
            assertThat(mock.requests.get()).isOne();
            assertThat(Files.readString(file)).isEqualTo(saved);
        }
    }

    @Test
    void sixCompletedRequestsPersistExactUsageAndCostsWithoutCappingReasoningOrTreatingEstimateAsLimit()
            throws Exception {
        try (var mock = new MockXai(200, response -> {})) {
            Path directory = temporary.resolve("informed");
            ExpressionEvaluation.runMock(informed(directory), mock.provider());
            assertThat(mock.requests.get()).isEqualTo(6);
            var manifest = ExpressionEvaluation.JSON.readTree(Files.readString(directory.resolve("manifest.json")));
            assertThat(manifest.path("budgetUsd").isNull()).isTrue();
            assertThat(manifest.path("reserveUsd").isNull()).isTrue();
            assertThat(manifest.path("costMode").asText()).isEqualTo("informed-cost");
            assertThat(manifest.path("acknowledgeNoGuaranteedUsdLimit").asBoolean())
                    .isTrue();
            for (var item : ExpressionEvaluationCases.cases()) {
                var record =
                        ExpressionEvaluation.JSON.readTree(Files.readString(directory.resolve(item.id() + ".json")));
                assertThat(record.path("raw").asText()).isEqualTo(RAW);
                assertThat(record.path("usage")
                                .path("output_tokens_details")
                                .path("reasoning_tokens")
                                .asInt())
                        .isEqualTo(2000);
                assertThat(record.path("reportedCostUsd").decimalValue()).isEqualByComparingTo("0.20");
                assertThat(record.path("providerReport").path("responseModel").asText())
                        .isEqualTo("grok-4.7");
                assertThat(record.path("providerReport").has("httpError")).isFalse();
            }
            var last = ExpressionEvaluation.JSON.readTree(Files.readString(directory.resolve("L-new.json")));
            assertThat(last.path("cumulativeReportedCostUsd").decimalValue()).isEqualByComparingTo("1.20");
            for (var payload : mock.payloads) {
                assertThat(payload.properties())
                        .extracting(Map.Entry::getKey)
                        .containsExactlyInAnyOrder("model", "input", "stream", "store", "max_output_tokens", "tools");
                assertThat(payload.path("model").asText()).isEqualTo("grok-4.7");
                assertThat(payload.path("max_output_tokens").asInt()).isEqualTo(1024);
                assertThat(payload.path("tools").isEmpty()).isTrue();
                assertThat(payload.path("store").asBoolean()).isFalse();
            }
            assertThatExceptionOfType(FileAlreadyExistsException.class)
                    .isThrownBy(() -> ExpressionEvaluation.runMock(informed(directory), mock.provider()));
            assertThat(mock.requests.get()).isEqualTo(6);
        }
    }

    @ParameterizedTest
    @ValueSource(
            strings = {
                "missingUsage",
                "missingCost",
                "negativeCost",
                "fractionalCost",
                "missingReasoning",
                "reasoningExceedsOutput",
                "visibleExceedsCap",
                "badTotal",
                "badCached",
                "unknownUsageField",
                "toolsBilled",
                "wrongModel",
                "wrongModelSecret",
                "missingModel",
                "missingOutputCap",
                "wrongOutputCap",
                "overflowOutputCap",
                "store",
                "tools",
                "background",
                "priority",
                "continuation"
            })
    void unexpectedReportsStopAfterOneAttemptAndNeverSilentlyAdapt(String variation) throws Exception {
        try (var mock = new MockXai(200, response -> {
            var usage = (ObjectNode) response.path("usage");
            switch (variation) {
                case "missingUsage" -> response.remove("usage");
                case "missingCost" -> usage.remove("cost_in_usd_ticks");
                case "negativeCost" -> usage.put("cost_in_usd_ticks", -1);
                case "fractionalCost" -> usage.put("cost_in_usd_ticks", 1.5);
                case "missingReasoning" -> usage.remove("output_tokens_details");
                case "reasoningExceedsOutput" ->
                    ((ObjectNode) usage.path("output_tokens_details")).put("reasoning_tokens", 2011);
                case "visibleExceedsCap" ->
                    ((ObjectNode) usage.path("output_tokens_details")).put("reasoning_tokens", 0);
                case "badTotal" -> usage.put("total_tokens", 0);
                case "badCached" -> ((ObjectNode) usage.path("input_tokens_details")).put("cached_tokens", 101);
                case "unknownUsageField" -> usage.put("unexpected", "DO_NOT_PERSIST");
                case "toolsBilled" -> usage.put("num_server_side_tools_used", 1);
                case "wrongModel" -> response.put("model", "grok-other");
                case "wrongModelSecret" -> response.put("model", "DO_NOT_PERSIST");
                case "missingModel" -> response.remove("model");
                case "missingOutputCap" -> response.remove("max_output_tokens");
                case "wrongOutputCap" -> response.put("max_output_tokens", 2048);
                case "overflowOutputCap" -> response.put("max_output_tokens", 4294968320L);
                case "store" -> response.put("store", true);
                case "tools" -> response.withArray("tools").addObject().put("type", "web_search");
                case "background" -> response.put("background", true);
                case "priority" -> response.put("service_tier", "priority");
                case "continuation" -> response.put("previous_response_id", "unexpected");
                default -> throw new IllegalStateException();
            }
        })) {
            Path directory = temporary.resolve(variation);
            assertThatThrownBy(() -> ExpressionEvaluation.runMock(informed(directory), mock.provider()))
                    .isInstanceOf(RuntimeException.class);
            assertThat(mock.requests.get()).isOne();
            var failed = ExpressionEvaluation.JSON.readTree(Files.readString(directory.resolve("D-old.failed.json")));
            assertThat(failed.path("attempts").asInt()).isOne();
            assertThat(failed.path("attemptConsumed").asBoolean()).isTrue();
            assertThat(Files.exists(directory.resolve("D-new.request.json"))).isFalse();
            assertThat(failed.toString()).doesNotContain("DO_NOT_PERSIST");
            if (variation.equals("wrongModel") || variation.equals("badTotal")) {
                assertThat(failed.path("providerReport").path("reportedCostUsd").decimalValue())
                        .isEqualByComparingTo("0.20");
            }
        }
    }

    @ParameterizedTest
    @ValueSource(ints = {401, 403, 429, 503})
    void authorizationAndProviderFailuresHaveExactlyOneHttpAttemptWithoutRetryOrRepair(int status) throws Exception {
        try (var mock = new MockXai(status, response -> {})) {
            Path directory = temporary.resolve("error-" + status);
            assertThatThrownBy(() -> ExpressionEvaluation.runMock(informed(directory), mock.provider()))
                    .isInstanceOf(GenerationFailure.class);
            assertThat(mock.requests.get()).isOne();
            assertThat(Files.readString(directory.resolve("D-old.failed.json"))).doesNotContain("DO_NOT_PERSIST");
            assertThat(Files.exists(directory.resolve("D-new.request.json"))).isFalse();
        }
    }

    @Test
    void strictModePersistsChargeThenStopsIfAttestedBoundWasWrong() throws Exception {
        try (var mock = new MockXai(200, response -> {})) {
            Path directory = temporary.resolve("strict");
            var strict = new ExpressionEvaluation.Approval(
                    directory,
                    ExpressionEvaluation.CostMode.STRICT,
                    new BigDecimal("1.00"),
                    new BigDecimal("0.10"),
                    null);
            assertThatThrownBy(() -> ExpressionEvaluation.runMock(strict, mock.provider()))
                    .isInstanceOf(IllegalStateException.class);
            assertThat(mock.requests.get()).isOne();
            assertThat(Files.exists(directory.resolve("D-old.json"))).isTrue();
            assertThat(Files.exists(directory.resolve("D-old.failed.json"))).isTrue();
            assertThat(Files.exists(directory.resolve("D-new.request.json"))).isFalse();
        }
    }

    @ParameterizedTest
    @ValueSource(booleans = {false, true})
    void http400DiagnosticsPersistInBothModesAndFailedRunCannotBeReused(boolean strict) throws Exception {
        try (var mock = new MockXai(400, response -> {})) {
            Path directory = temporary.resolve(strict ? "strict-rejection" : "informed-rejection");
            var approval = strict
                    ? new ExpressionEvaluation.Approval(
                            directory,
                            ExpressionEvaluation.CostMode.STRICT,
                            new BigDecimal("1.00"),
                            new BigDecimal("0.10"),
                            null)
                    : informed(directory);
            assertThatThrownBy(() -> ExpressionEvaluation.runMock(approval, mock.provider()))
                    .isInstanceOfSatisfying(
                            GenerationFailure.class,
                            error -> assertThat(error.code()).isEqualTo("providerRequest"));
            assertThat(mock.requests.get()).isOne();
            Path failureFile = directory.resolve("D-old.failed.json");
            String saved = Files.readString(failureFile);
            var failed = ExpressionEvaluation.JSON.readTree(saved);
            var diagnostics = failed.path("providerReport").path("httpError");
            assertThat(diagnostics.properties())
                    .extracting(Map.Entry::getKey)
                    .containsExactlyInAnyOrder(
                            "httpStatus", "category", "providerCode", "rejectedParameter", "requestId");
            assertThat(diagnostics.path("httpStatus").asInt()).isEqualTo(400);
            assertThat(diagnostics.path("category").asText()).isEqualTo("providerRequest");
            assertThat(diagnostics.path("providerCode").asText()).isEqualTo("invalid_argument");
            assertThat(diagnostics.path("rejectedParameter").asText()).isEqualTo("max_output_tokens");
            assertThat(diagnostics.path("requestId").asText()).isEqualTo("12345678-1234-1234-1234-123456789abc");
            assertThat(failed.path("attemptConsumed").asBoolean()).isTrue();
            assertThat(failed.path("attempts").asInt()).isOne();
            assertThat(failed.path("providerReport").has("usage")).isFalse();
            assertThat(failed.path("providerReport").has("reportedCostUsd")).isFalse();
            assertThat(saved).doesNotContain("DO_NOT_PERSIST", "xai-SYNTHETIC_SECRET");
            try (var files = Files.list(directory)) {
                assertThat(files.map(path -> path.getFileName().toString()))
                        .containsExactlyInAnyOrder(
                                "manifest.json", "D-old.request.json", "D-old.failed.json", "attempts");
            }
            assertThatExceptionOfType(FileAlreadyExistsException.class)
                    .isThrownBy(() -> ExpressionEvaluation.runMock(approval, mock.provider()));
            assertThat(mock.requests.get()).isOne();
            assertThat(Files.readString(failureFile)).isEqualTo(saved);
        }
    }

    @Test
    void unexpectedInitialConfigurationNeverDispatches() {
        assertThatIllegalArgumentException()
                .isThrownBy(() -> new ObservedExpressionProvider(
                        new XaiSettings("fixture-only", "other-model", "http://127.0.0.1:1/v1", 120, 1024)));
        assertThatIllegalArgumentException()
                .isThrownBy(() -> new ObservedExpressionProvider(
                        new XaiSettings("fixture-only", "grok-4.7", "http://127.0.0.1:1/v1", 120, 2048)));
    }

    @Test
    void mockRunnerCannotBePointedAtTheOfficialProvider() throws Exception {
        var directory = temporary.resolve("must-not-exist");
        var official = new ObservedExpressionProvider(
                new XaiSettings("fixture-only", "grok-4.7", "https://api.x.ai/v1", 120, 1024));
        assertThatIllegalArgumentException()
                .isThrownBy(() -> ExpressionEvaluation.runMock(informed(directory), official));
        assertThat(Files.exists(directory)).isFalse();
    }
}
