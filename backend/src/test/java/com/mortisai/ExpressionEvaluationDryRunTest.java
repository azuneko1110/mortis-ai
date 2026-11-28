package com.mortisai;

import static org.assertj.core.api.Assertions.*;

import com.mortisai.generation.*;
import com.sun.net.httpserver.HttpServer;
import java.math.BigDecimal;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class ExpressionEvaluationDryRunTest {
    @TempDir
    Path temporary;

    @Test
    void casesOnlyChangeExpressionGuidanceAndKeepExactControls() {
        var cases = ExpressionEvaluationCases.cases();
        assertThat(cases).hasSize(6);
        for (var style : com.mortisai.character.ExpressionStyle.values()) {
            var pair = cases.stream().filter(c -> c.style() == style).toList();
            assertThat(pair).hasSize(2);
            var old = pair.stream()
                    .filter(c -> c.guidance().equals("previous"))
                    .findFirst()
                    .orElseThrow();
            var updated = pair.stream()
                    .filter(c -> c.guidance().equals("updated"))
                    .findFirst()
                    .orElseThrow();
            assertThat(old.context().input().subList(1, old.context().input().size()))
                    .isEqualTo(updated.context()
                            .input()
                            .subList(1, updated.context().input().size()));
            assertThat(old.context().input().getFirst().content())
                    .contains("Plain text is also valid", "length=MEDIUM", "monologue=OFF")
                    .doesNotContain("[thought]");
            assertThat(updated.context().input().getFirst().content())
                    .contains("flat, matching tag pairs", "length=MEDIUM", "monologue=OFF")
                    .doesNotContain("[thought]");
        }
        assertThat(ExpressionEvaluationCases.planHash()).matches("[0-9a-f]{64}");
        var controls = ExpressionEvaluationCases.fixture().path("settings");
        assertThat(controls.path("model").asText()).isEqualTo("grok-4.7");
        assertThat(controls.path("maxOutputTokens").asInt()).isEqualTo(1024);
        assertThat(controls.path("responseLength").asText()).isEqualTo("MEDIUM");
        assertThat(controls.path("internalMonologue").asBoolean()).isFalse();
    }

    @Test
    void frozenPreviousGuidanceMatchesRecordedProductionSource() throws Exception {
        String source =
                Files.readString(Path.of("src/test/java/com/mortisai/generation/PreviousExpressionGuidance.java"));
        source = source.substring(source.indexOf("package com.mortisai.generation;"))
                .replace("PreviousExpressionGuidance", "ExpressionGuidance");
        String hash = HexFormat.of()
                .formatHex(java.security.MessageDigest.getInstance("SHA-256")
                        .digest(source.getBytes(StandardCharsets.UTF_8)));
        assertThat(hash).isEqualTo("dd0a292404a15ee7681ae9be296cc780934997d0370fc3744e17f13e833765a6");
    }

    @Test
    void sixMockedWireRequestsUseProductionAdapterAndNoDatabase() throws Exception {
        var captured = new ArrayList<String>();
        var server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/v1/responses", exchange -> {
            captured.add(new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
            String output = "[[mortis-expression:v1]]\n[action]她收好吉他。[/action][dialogue]雨还没停。[/dialogue]";
            String data = "data: "
                    + ExpressionEvaluation.JSON.writeValueAsString(
                            Map.of("type", "response.output_text.delta", "delta", output))
                    + "\n\n"
                    + "data: {\"type\":\"response.completed\",\"response\":{\"status\":\"completed\",\"model\":\"grok-4.7\",\"max_output_tokens\":1024,\"store\":false,\"tools\":[],\"usage\":{\"input_tokens\":100,\"output_tokens\":100,\"total_tokens\":200,\"output_tokens_details\":{\"reasoning_tokens\":10},\"cost_in_usd_ticks\":0}}}\n\n";
            exchange.getResponseHeaders().set("Content-Type", "text/event-stream");
            exchange.sendResponseHeaders(200, 0);
            exchange.getResponseBody().write(data.getBytes(StandardCharsets.UTF_8));
            exchange.close();
        });
        server.start();
        Path directory = Path.of("target/expression-evaluation").toAbsolutePath();
        Files.createDirectories(directory);
        Path run = directory.resolve("mock-" + UUID.randomUUID());
        try {
            var provider = new ObservedExpressionProvider(new XaiSettings(
                    "fixture-only",
                    "grok-4.7",
                    "http://127.0.0.1:" + server.getAddress().getPort() + "/v1",
                    120,
                    1024));
            var approval = new ExpressionEvaluation.Approval(
                    run, ExpressionEvaluation.CostMode.STRICT, BigDecimal.ZERO, BigDecimal.ZERO, null);
            ExpressionEvaluation.runMock(approval, provider);
            assertThat(captured).hasSize(6);
            String user = null;
            for (int i = 0; i < 6; i++) {
                var payload = ExpressionEvaluation.JSON.readTree(captured.get(i));
                assertThat(payload.path("model").asText()).isEqualTo("grok-4.7");
                assertThat(payload.path("max_output_tokens").asInt()).isEqualTo(1024);
                assertThat(payload.properties())
                        .extracting(Map.Entry::getKey)
                        .containsExactlyInAnyOrder("model", "input", "stream", "store", "max_output_tokens", "tools");
                assertThat(payload.path("store").asBoolean()).isFalse();
                assertThat(payload.path("tools").isEmpty()).isTrue();
                String input = payload.path("input").get(1).path("content").asText();
                if (user == null) user = input;
                assertThat(input).isEqualTo(user);
                assertThat(payload.path("input").size()).isEqualTo(2);
                ExpressionEvaluation.write(
                        run.resolve(ExpressionEvaluationCases.cases().get(i).id() + ".wire.json"), payload);
            }
            assertThatExceptionOfType(java.nio.file.FileAlreadyExistsException.class)
                    .isThrownBy(() -> ExpressionEvaluation.runMock(approval, provider));
            assertThat(captured).hasSize(6); // Exclusive directory prevents redispatch.
        } finally {
            server.stop(0);
        }
    }

    @Test
    void templateCannotAuthorizePaidRequests() throws Exception {
        try (var stream = getClass().getResourceAsStream("/expression/approval.example.json")) {
            Path file = temporary.resolve("approval.json");
            Files.copy(Objects.requireNonNull(stream), file);
            assertThatIllegalArgumentException().isThrownBy(() -> ExpressionEvaluation.approval(file));
        }
    }

    @Test
    void approvalRejectsWrongScopeAndUnsubstantiatedOrExcessiveReservations() throws Exception {
        var original = ExpressionEvaluation.JSON.readTree(
                Objects.requireNonNull(getClass().getResourceAsStream("/expression/approval.example.json")));
        for (String variation : List.of("provider", "model", "calls", "bound", "budget")) {
            var value = (tools.jackson.databind.node.ObjectNode) original.deepCopy();
            value.put("approved", true);
            if (variation.equals("provider")) value.put("provider", "openai");
            if (variation.equals("model")) value.put("model", "different-model");
            if (variation.equals("calls")) value.put("maxRequests", 7);
            if (variation.equals("budget")) {
                value.put("allInBoundVerified", true);
                value.put("boundEvidence", "synthetic test evidence");
                value.put("budgetUsd", "1.00");
                value.put("reserveUsd", "0.20");
            }
            Path file = temporary.resolve(variation + ".json");
            Files.writeString(file, ExpressionEvaluation.JSON.writeValueAsString(value));
            assertThatIllegalArgumentException().isThrownBy(() -> ExpressionEvaluation.approval(file));
        }
    }
}
