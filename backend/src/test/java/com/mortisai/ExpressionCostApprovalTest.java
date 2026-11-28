package com.mortisai;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import com.mortisai.generation.*;
import java.math.BigDecimal;
import java.nio.file.*;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import tools.jackson.databind.node.ObjectNode;

class ExpressionCostApprovalTest {
    @TempDir
    Path temporary;

    private static final String REVISION = "a".repeat(40);

    private ObjectNode informed() throws Exception {
        var node = (ObjectNode) ExpressionEvaluation.JSON.readTree(
                Objects.requireNonNull(getClass().getResourceAsStream("/expression/informed-approval.example.json")));
        node.put("approved", true);
        node.put("dedicatedEvaluationKey", true);
        node.put("acknowledgeUncertainReasoningCharges", true);
        node.put("acknowledgeNoGuaranteedUsdLimit", true);
        node.put("revision", REVISION);
        node.put("planSha256", ExpressionEvaluationCases.planHash());
        node.put("fixtureSha256", ExpressionEvaluationCases.fixtureHash());
        node.put("directory", temporary.resolve("new-run").toString());
        var plan = ExpressionEvaluationPlan.EXPRESSION_STYLE_AB_V1;
        node.put("planId", plan.name());
        node.set("caseOrder", ExpressionEvaluation.JSON.valueToTree(plan.caseOrder()));
        node.set("requestSha256", ExpressionEvaluation.JSON.valueToTree(plan.requestSha256()));
        node.set("guidanceRevisions", ExpressionEvaluation.JSON.valueToTree(plan.guidanceRevisions(REVISION)));
        return node;
    }

    private ExpressionEvaluation.Approval parse(ObjectNode node) {
        return ExpressionEvaluation.parseApproval(
                node, REVISION, ExpressionEvaluationCases.planHash(), ExpressionEvaluationCases.fixtureHash());
    }

    @Test
    void explicitInformedApprovalIsNotADollarGuarantee() throws Exception {
        var approval = parse(informed());
        assertThat(approval.mode()).isEqualTo(ExpressionEvaluation.CostMode.INFORMED);
        assertThat(approval.budget()).isNull();
        assertThat(approval.reserve()).isNull();
        assertThat(approval.planningEstimate()).isEqualByComparingTo("1.00");
    }

    @Test
    void missingInvalidOrAmbiguousApprovalNeverSelectsInformedMode() throws Exception {
        for (String field : List.of(
                "approved",
                "mode",
                "provider",
                "model",
                "maxRequests",
                "maxOutputTokens",
                "planId",
                "caseOrder",
                "requestSha256",
                "guidanceRevisions",
                "syntheticDataOnly",
                "dedicatedEvaluationKey",
                "acknowledgeUncertainReasoningCharges",
                "acknowledgeNoGuaranteedUsdLimit",
                "planSha256",
                "fixtureSha256",
                "revision",
                "directory")) {
            var node = informed();
            node.remove(field);
            assertThatIllegalArgumentException().as(field).isThrownBy(() -> parse(node));
        }
        for (String field : List.of("acknowledgeUncertainReasoningCharges", "acknowledgeNoGuaranteedUsdLimit")) {
            var node = informed();
            node.put(field, "true");
            assertThatIllegalArgumentException().isThrownBy(() -> parse(node));
        }
        for (String field : List.of("maxRequests", "maxOutputTokens")) {
            var node = informed();
            node.put(field, 6.9);
            assertThatIllegalArgumentException().isThrownBy(() -> parse(node));
        }
        var unknown = informed();
        unknown.put("mode", "automatic");
        assertThatIllegalArgumentException().isThrownBy(() -> parse(unknown));
        var mixed = informed();
        mixed.put("budgetUsd", "1.00");
        assertThatIllegalArgumentException().isThrownBy(() -> parse(mixed));
        var overflow = informed();
        overflow.put("maxRequests", 4294967302L);
        assertThatIllegalArgumentException().isThrownBy(() -> parse(overflow));
        var reused = informed();
        Files.createDirectory(temporary.resolve("new-run"));
        assertThatIllegalArgumentException().isThrownBy(() -> parse(reused));
    }

    @Test
    void strictBudgetStillRequiresBoundAndNeverFallsBack() throws Exception {
        var node = informed();
        node.put("mode", "strict-budget");
        assertThatIllegalArgumentException()
                .isThrownBy(() -> parse(node)); // Informed acknowledgments cannot satisfy strict mode.
        node.remove(List.of(
                "acknowledgeUncertainReasoningCharges", "acknowledgeNoGuaranteedUsdLimit", "planningEstimateUsd"));
        node.put("allInBoundVerified", true);
        node.put("boundEvidence", "Synthetic verified test bound");
        node.put("budgetUsd", "1.00");
        node.put("reserveUsd", "0.10");
        var strict = parse(node);
        assertThat(strict.mode()).isEqualTo(ExpressionEvaluation.CostMode.STRICT);
        assertThat(strict.budget()).isEqualByComparingTo("1.00");
        node.put("reserveUsd", "0.20");
        assertThatIllegalArgumentException().isThrownBy(() -> parse(node));
        node.put("reserveUsd", "0.10");
        node.put("allInBoundVerified", false);
        assertThatIllegalArgumentException().isThrownBy(() -> parse(node));
    }

    @Test
    void duplicateMissingAndMalformedDocumentsAreRejectedWithoutEcho() throws Exception {
        var file = temporary.resolve("duplicate.json");
        Files.writeString(file, "{\"approved\":false,\"approved\":true,\"sensitive\":\"DO_NOT_ECHO\"}");
        assertThatIllegalArgumentException()
                .isThrownBy(() -> ExpressionEvaluation.readApproval(file))
                .withMessage("Invalid or missing approval document");
        Files.writeString(file, "malformed DO_NOT_ECHO");
        assertThatIllegalArgumentException()
                .isThrownBy(() -> ExpressionEvaluation.readApproval(file))
                .withMessage("Invalid or missing approval document");
        assertThatIllegalArgumentException()
                .isThrownBy(() -> ExpressionEvaluation.readApproval(temporary.resolve("absent")));
    }

    private void dispatch(ExpressionEvaluation.AttemptGate gate) {
        gate.arm(context -> {});
        gate.generate(new ConversationContextBuilder.Context(List.of()), new Cancellation(), part -> {});
    }

    @Test
    void informedGateAllowsExactlySixDispatches() throws Exception {
        var provider = mock(LlmProvider.class);
        when(provider.generate(any(), any(), any())).thenReturn("fixture");
        var gate = new ExpressionEvaluation.AttemptGate(provider, parse(informed()), false);
        for (int i = 0; i < 6; i++) dispatch(gate);
        assertThat(gate.attempts()).isEqualTo(6);
        assertThatIllegalStateException().isThrownBy(() -> dispatch(gate));
        verify(provider, times(6)).generate(any(), any(), any());
    }

    @Test
    void failedDispatchConsumesPermissionAndStopsAllFurtherAttempts() throws Exception {
        var provider = mock(LlmProvider.class);
        when(provider.generate(any(), any(), any())).thenThrow(new GenerationFailure("providerUnavailable"));
        var gate = new ExpressionEvaluation.AttemptGate(provider, parse(informed()), false);
        assertThatThrownBy(() -> dispatch(gate)).isInstanceOf(GenerationFailure.class);
        assertThat(gate.attempts()).isOne();
        assertThatIllegalStateException().isThrownBy(() -> dispatch(gate));
        verify(provider, times(1)).generate(any(), any(), any());
    }

    @Test
    void strictGateRetainsCumulativeReservationChecks() {
        var provider = mock(LlmProvider.class);
        var approval = new ExpressionEvaluation.Approval(
                temporary.resolve("strict"),
                ExpressionEvaluation.CostMode.STRICT,
                new BigDecimal("0.25"),
                new BigDecimal("0.10"),
                null);
        var gate = new ExpressionEvaluation.AttemptGate(provider, approval, true);
        dispatch(gate);
        dispatch(gate);
        assertThatIllegalStateException().isThrownBy(() -> dispatch(gate));
        assertThat(gate.attempts()).isEqualTo(2);
        verify(provider, times(2)).generate(any(), any(), any());
    }
}
