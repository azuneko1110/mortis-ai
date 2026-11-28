package com.mortisai;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import com.mortisai.character.*;
import com.mortisai.generation.*;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.security.MessageDigest;
import java.util.*;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.*;
import tools.jackson.databind.node.ObjectNode;

class ExpressionFixedPlanTest {
    @TempDir
    Path temporary;

    static final String REVISION = "a".repeat(40);
    static final ExpressionEvaluationPlan SIX = ExpressionEvaluationPlan.EXPRESSION_STYLE_AB_V1;
    static final ExpressionEvaluationPlan TWO = ExpressionEvaluationPlan.LIGHT_NOVEL_TAG_CLOSURE_AB_V1;

    static Stream<Arguments> modes() {
        return Arrays.stream(ExpressionEvaluationPlan.values())
                .flatMap(p -> Stream.of(false, true).map(strict -> Arguments.of(p, strict)));
    }

    ExpressionEvaluation.Approval approval(ExpressionEvaluationPlan plan, boolean strict, Path output) {
        return new ExpressionEvaluation.Approval(
                output,
                strict ? ExpressionEvaluation.CostMode.STRICT : ExpressionEvaluation.CostMode.INFORMED,
                strict ? BigDecimal.ONE : null,
                strict ? new BigDecimal("0.01") : null,
                null,
                plan);
    }

    ObjectNode document(ExpressionEvaluationPlan plan) throws Exception {
        try (var stream = getClass().getResourceAsStream("/expression/informed-approval.example.json")) {
            var a = (ObjectNode) ExpressionEvaluation.JSON.readTree(stream);
            a.put("approved", true);
            a.put("dedicatedEvaluationKey", true);
            a.put("acknowledgeUncertainReasoningCharges", true);
            a.put("acknowledgeNoGuaranteedUsdLimit", true);
            a.put("planId", plan.name());
            a.set("caseOrder", ExpressionEvaluation.JSON.valueToTree(plan.caseOrder()));
            a.set("requestSha256", ExpressionEvaluation.JSON.valueToTree(plan.requestSha256()));
            a.set("guidanceRevisions", ExpressionEvaluation.JSON.valueToTree(plan.guidanceRevisions(REVISION)));
            a.put("maxRequests", plan.maxAttempts());
            a.put("revision", REVISION);
            a.put("planSha256", plan.planHash());
            a.put("fixtureSha256", plan.fixtureHash());
            a.put("directory", temporary.resolve("approved-run").toString());
            return a;
        }
    }

    ExpressionEvaluation.Approval parse(ObjectNode a, ExpressionEvaluationPlan expected) {
        return ExpressionEvaluation.parseApproval(a, REVISION, expected.planHash(), expected.fixtureHash(), expected);
    }

    @ParameterizedTest
    @EnumSource(ExpressionEvaluationPlan.class)
    void approvalsAreBoundToExactPlanOrderPayloadsSourceAndLimits(ExpressionEvaluationPlan plan) throws Exception {
        assertThat(parse(document(plan), plan).plan()).isSameAs(plan);
        var other = plan == SIX ? TWO : SIX;
        assertThatIllegalArgumentException().isThrownBy(() -> parse(document(plan), other));
        for (String field : List.of(
                "planId",
                "caseOrder",
                "requestSha256",
                "guidanceRevisions",
                "revision",
                "maxRequests",
                "fixtureSha256",
                "planSha256",
                "approved",
                "acknowledgeUncertainReasoningCharges",
                "acknowledgeNoGuaranteedUsdLimit",
                "dedicatedEvaluationKey")) {
            var a = document(plan);
            a.remove(field);
            assertThatIllegalArgumentException().as(field).isThrownBy(() -> parse(a, plan));
        }
        for (String variant : List.of(
                "order", "hash", "hashExtra", "revision", "guidance", "count", "id", "fixture", "plan", "extra")) {
            var a = document(plan);
            switch (variant) {
                case "order" -> {
                    var ids = new ArrayList<>(plan.caseOrder());
                    Collections.reverse(ids);
                    a.set("caseOrder", ExpressionEvaluation.JSON.valueToTree(ids));
                }
                case "hash" ->
                    ((ObjectNode) a.path("requestSha256")).put(plan.caseOrder().getFirst(), "0".repeat(64));
                case "hashExtra" -> ((ObjectNode) a.path("requestSha256")).put("unknown", "0".repeat(64));
                case "revision" -> a.put("revision", "b".repeat(40));
                case "guidance" -> ((ObjectNode) a.path("guidanceRevisions")).put("candidate", "0".repeat(40));
                case "count" -> a.put("maxRequests", other.maxAttempts());
                case "id" -> a.put("planId", other.name());
                case "fixture" -> a.put("fixtureSha256", "0".repeat(64));
                case "plan" -> a.put("planSha256", "0".repeat(64));
                case "extra" -> a.put("arbitraryCases", "no");
            }
            assertThatIllegalArgumentException().as(variant).isThrownBy(() -> parse(a, plan));
        }
    }

    @ParameterizedTest
    @MethodSource("modes")
    void bothPlansConsumeExactlyTheirFixedAllowanceWithDurablePlanSpecificJournals(
            ExpressionEvaluationPlan plan, boolean strict) throws Exception {
        Path run = temporary.resolve("run");
        var reservedBeforeInvocation = new AtomicBoolean(true);
        var invoked = new AtomicInteger();
        try (var mock = new ExpressionUsageReportingTest.MockXai(200, response -> {
            int attempt = invoked.incrementAndGet();
            String id = plan.caseOrder().get(attempt - 1);
            Path reservation = run.resolve(
                    "attempts/" + String.format(Locale.ROOT, "%02d-%s-01-ATTEMPT_RESERVED.json", attempt, id));
            reservedBeforeInvocation.compareAndSet(true, Files.isRegularFile(reservation));
            ((ObjectNode) response.path("usage")).put("cost_in_usd_ticks", 10000000);
        })) {
            ExpressionEvaluation.runMock(approval(plan, strict, run), mock.provider());
            assertThat(mock.requests.get()).isEqualTo(plan.maxAttempts());
            assertThat(reservedBeforeInvocation.get()).isTrue();
            var manifest = ExpressionEvaluation.JSON.readTree(Files.readString(run.resolve("manifest.json")));
            assertThat(manifest.path("planId").asText()).isEqualTo(plan.name());
            assertThat(manifest.path("requestSha256"))
                    .isEqualTo(ExpressionEvaluation.JSON.valueToTree(plan.requestSha256()));
            for (int i = 0; i < mock.payloads.size(); i++)
                assertThat(ExpressionEvaluationPlan.fingerprint(mock.payloads.get(i)))
                        .isEqualTo(plan.requestSha256().get(plan.caseOrder().get(i)));
            try (var paths = Files.list(run.resolve("attempts"))) {
                for (var path : paths.toList()) {
                    var record = ExpressionEvaluation.JSON.readTree(Files.readString(path));
                    int attempt = record.path("attempt").asInt();
                    assertThat(record.path("planId").asText()).isEqualTo(plan.name());
                    assertThat(record.path("caseId").asText())
                            .isEqualTo(plan.caseOrder().get(attempt - 1));
                }
            }
            var last = ExpressionEvaluation.JSON.readTree(
                    Files.readString(run.resolve(plan.caseOrder().getLast() + ".json")));
            assertThat(last.path("cumulativeReportedCostUsd").decimalValue())
                    .isEqualByComparingTo(new BigDecimal("0.001").multiply(BigDecimal.valueOf(plan.maxAttempts())));
            assertThatThrownBy(() -> ExpressionEvaluation.runMock(approval(plan, strict, run), mock.provider()))
                    .isInstanceOf(FileAlreadyExistsException.class);
            assertThat(mock.requests.get()).isEqualTo(plan.maxAttempts());
        }
    }

    @ParameterizedTest
    @MethodSource("modes")
    void failuresConsumeOneAttemptAndNeverContinueOrResume(ExpressionEvaluationPlan plan, boolean strict)
            throws Exception {
        Path run = temporary.resolve("failed");
        try (var mock = new ExpressionUsageReportingTest.MockXai(400, response -> {})) {
            assertThatThrownBy(() -> ExpressionEvaluation.runMock(approval(plan, strict, run), mock.provider()))
                    .isInstanceOf(GenerationFailure.class);
            assertThat(mock.requests.get()).isOne();
            var failed = ExpressionEvaluation.JSON.readTree(
                    Files.readString(run.resolve(plan.caseOrder().getFirst() + ".failed.json")));
            assertThat(failed.path("attemptConsumed").asBoolean()).isTrue();
            assertThat(failed.path("attempts").asInt()).isOne();
            assertThat(failed.path("planId").asText()).isEqualTo(plan.name());
            assertThat(run.resolve(plan.caseOrder().get(1) + ".request.json")).doesNotExist();
            assertThatThrownBy(() -> ExpressionEvaluation.runMock(approval(plan, strict, run), mock.provider()))
                    .isInstanceOf(FileAlreadyExistsException.class);
            assertThat(mock.requests.get()).isOne();
        }
    }

    @ParameterizedTest
    @MethodSource("modes")
    void invalidUsageStopsTheSelectedPlanAndPreservesOnlySanitizedDiagnostics(
            ExpressionEvaluationPlan plan, boolean strict) throws Exception {
        Path run = temporary.resolve("invalid-usage");
        try (var mock = new ExpressionUsageReportingTest.MockXai(
                200,
                response -> ((ObjectNode) response.path("usage"))
                        .put("DO_NOT_PERSIST_UNKNOWN_FIELD", "DO_NOT_PERSIST_VALUE"))) {
            assertThatThrownBy(() -> ExpressionEvaluation.runMock(approval(plan, strict, run), mock.provider()))
                    .isInstanceOf(RuntimeException.class);
            assertThat(mock.requests.get()).isOne();
            String saved = Files.readString(run.resolve(plan.caseOrder().getFirst() + ".failed.json"));
            assertThat(saved).doesNotContain("DO_NOT_PERSIST");
            var failure = ExpressionEvaluation.JSON.readTree(saved);
            assertThat(failure.path("providerReport")
                            .path("usageFailure")
                            .path("reason")
                            .asText())
                    .isEqualTo("UNKNOWN_FIELDS");
            assertThat(failure.path("providerReport").path("reportedCostUsd").decimalValue())
                    .isEqualByComparingTo("0.20");
            assertThat(failure.path("attempts").asInt()).isOne();
            assertThat(run.resolve(plan.caseOrder().get(1) + ".request.json")).doesNotExist();
        }
    }

    @ParameterizedTest
    @MethodSource("modes")
    void gatesAndJournalsRejectAttemptsOutsideTheirSelectedPlan(ExpressionEvaluationPlan plan, boolean strict)
            throws Exception {
        var provider = mock(LlmProvider.class);
        when(provider.generate(any(), any(), any())).thenReturn("fixture");
        var gate = new ExpressionEvaluation.AttemptGate(
                provider, approval(plan, strict, temporary.resolve("gate")), false);
        var context = plan.cases().getFirst().context();
        for (int i = 0; i < plan.maxAttempts(); i++) {
            gate.arm(c -> {});
            gate.generate(context, new Cancellation(), x -> {});
        }
        gate.arm(c -> {});
        assertThatIllegalStateException().isThrownBy(() -> gate.generate(context, new Cancellation(), x -> {}));
        verify(provider, times(plan.maxAttempts())).generate(any(), any(), any());
        Path run = Files.createDirectory(temporary.resolve("journal"));
        var journal = new ExpressionAttemptJournal(run, plan);
        assertThatIllegalStateException()
                .isThrownBy(() -> journal.reserve(plan.caseOrder().get(1), 1));
        assertThatIllegalStateException().isThrownBy(() -> journal.reserve(plan == TWO ? "D-old" : "L-baseline", 1));
        journal.reserve(plan.caseOrder().getFirst(), 1);
        journal.persisted(ExpressionAttemptJournal.State.HANDLED_FAILURE_PERSISTED);
        assertThatIllegalStateException()
                .isThrownBy(() -> journal.reserve(plan.caseOrder().get(1), 2));
    }

    @ParameterizedTest
    @EnumSource(ExpressionEvaluationPlan.class)
    void strictReservationUsesTheSelectedCountWithoutWeakeningSixCaseBudget(ExpressionEvaluationPlan plan)
            throws Exception {
        var a = document(plan);
        a.put("mode", "strict-budget");
        a.remove(List.of(
                "acknowledgeUncertainReasoningCharges", "acknowledgeNoGuaranteedUsdLimit", "planningEstimateUsd"));
        a.put("allInBoundVerified", true);
        a.put("boundEvidence", "Synthetic test bound");
        a.put("budgetUsd", "1.00");
        a.put("reserveUsd", "0.40");
        if (plan == TWO) assertThat(parse(a, plan).reserve()).isEqualByComparingTo("0.40");
        else assertThatIllegalArgumentException().isThrownBy(() -> parse(a, plan));
    }

    @Test
    void focusedMockExportsBothWireRequestsAndFixedPlanFingerprints() throws Exception {
        Path parent = Path.of("target/expression-evaluation").toAbsolutePath();
        Files.createDirectories(parent);
        Path run = parent.resolve("focused-mock-" + UUID.randomUUID());
        try (var mock = new ExpressionUsageReportingTest.MockXai(200, response -> {})) {
            ExpressionEvaluation.runMock(approval(TWO, false, run), mock.provider());
            assertThat(mock.requests.get()).isEqualTo(2);
            for (int i = 0; i < 2; i++)
                ExpressionEvaluation.write(run.resolve(TWO.caseOrder().get(i) + ".wire.json"), mock.payloads.get(i));
        }
    }

    @Test
    void frozenGuidanceCopiesExactlyMatchNamedCommittedSources() throws Exception {
        for (var pair : List.of(
                Map.entry(
                        "LightNovelBaselineGuidance",
                        "6223fd605d6333cbd4044deaa8a41d555d5e6014e115367c55d6437d6b58d865"),
                Map.entry(
                        "LightNovelCandidateGuidance",
                        "30bc3a65d738c5df69b006e80085c13fa765c87b2fec62d9a984eb8daa5e13f1"))) {
            String source =
                    Files.readString(Path.of("src/test/java/com/mortisai/generation/" + pair.getKey() + ".java"));
            source = source.substring(source.indexOf("package com.mortisai.generation;"))
                    .replace(pair.getKey(), "ExpressionGuidance");
            assertThat(HexFormat.of()
                            .formatHex(MessageDigest.getInstance("SHA-256")
                                    .digest(source.getBytes(StandardCharsets.UTF_8))))
                    .isEqualTo(pair.getValue());
        }
    }

    @Test
    void focusedPairHasIdenticalControlsAndContextExceptReviewedGuidance() {
        var cases = TWO.cases();
        assertThat(cases).extracting(ExpressionEvaluationCases.Case::id).containsExactly("L-baseline", "L-candidate");
        var a = cases.getFirst().context();
        var b = cases.getLast().context();
        assertThat(a.input().subList(1, a.input().size()))
                .isEqualTo(b.input().subList(1, b.input().size()));
        assertThat(a.historyCharacters()).isEqualTo(b.historyCharacters());
        assertThat(a.prefixSize()).isEqualTo(b.prefixSize());
        assertThat(a.input().getFirst().content())
                .contains("style=LIGHT_NOVEL", "length=MEDIUM", "monologue=OFF")
                .doesNotContain("Formatting example only", "Plain text is also valid", "[thought]");
        assertThat(b.input().getFirst().content())
                .contains("Formatting example only", "monologue=OFF")
                .doesNotContain("[thought]");
        assertThat(SIX.cases()).isEqualTo(ExpressionEvaluationCases.cases());
        assertThat(SIX.planHash()).isEqualTo(ExpressionEvaluationCases.planHash());
        for (var plan : ExpressionEvaluationPlan.values())
            for (var item : plan.cases()) {
                var request = ExpressionEvaluationPlan.request(item.context());
                assertThat(request)
                        .containsEntry("model", "grok-4.7")
                        .containsEntry("max_output_tokens", 1024)
                        .containsEntry("stream", true)
                        .containsEntry("store", false)
                        .containsEntry("tools", List.of());
            }
    }

    @Test
    void missingOrArbitraryPlanIsRejectedWithoutSelectingADefault() {
        for (String id : Arrays.asList(null, "", "dynamic", "LIGHT_NOVEL_TAG_CLOSURE_AB_V2"))
            assertThatIllegalArgumentException().isThrownBy(() -> ExpressionEvaluationPlan.parse(id));
    }

    @Test
    void changedWireFingerprintStopsBeforeHttpDispatch() throws Exception {
        try (var mock = new ExpressionUsageReportingTest.MockXai(200, response -> {})) {
            var provider = mock.provider();
            provider.expectedRequestSha256("0".repeat(64));
            assertThatThrownBy(() -> provider.generate(TWO.cases().getFirst().context(), new Cancellation(), x -> {}))
                    .isInstanceOf(IllegalStateException.class);
            assertThat(mock.requests.get()).isZero();
        }
    }
}
