package com.mortisai;

import com.mortisai.generation.*;
import java.nio.file.Path;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfSystemProperty;

/** Explicit selection + approval only. Outside default Surefire/Failsafe class discovery. */
@EnabledIfSystemProperty(named = "expression.live", matches = "approved")
class ApprovedExpressionEvaluation {
    @Test
    void fixedApprovedPlanOnly() throws Exception {
        if (!"true".equals(System.getProperty("jdk.httpclient.disableRetryConnect"))
                || !"false".equals(System.getProperty("jdk.httpclient.enableAllMethodRetry", "false")))
            throw new IllegalArgumentException("Disable HTTP connect retries before constructing the adapter");
        var plan = ExpressionEvaluationPlan.parse(System.getProperty("expression.plan", ""));
        var approval = ExpressionEvaluation.approval(Path.of(System.getProperty("expression.approval", "")), plan);
        if (!approval.mode().value.equals(System.getProperty("expression.costMode", "")))
            throw new IllegalArgumentException("Command cost mode must explicitly match approval mode");
        var provider = providerForCredential(System.getenv("XAI_EVALUATION_API_KEY"));
        ExpressionEvaluation.run(approval, provider);
    }

    static ObservedExpressionProvider providerForCredential(String key) {
        // Evaluation-only fail-closed validation. Never trim, normalize, log, or hash the secret.
        if (key == null
                || !key.startsWith("xai-")
                || key.length() <= 4
                || key.chars().anyMatch(character -> character < 33 || character > 126))
            throw new IllegalArgumentException("Invalid dedicated non-production evaluation credential");
        // Same endpoint, output cap, timeout and omitted sampling fields for all six cases.
        return new ObservedExpressionProvider(new XaiSettings(key, "grok-4.7", "https://api.x.ai/v1", 120, 1024));
    }
}
