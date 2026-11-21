package com.mortisai;

import com.mortisai.generation.*;
import java.nio.file.Path;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfSystemProperty;

/** Explicit selection + approval only. Outside default Surefire/Failsafe class discovery. */
@EnabledIfSystemProperty(named="expression.live", matches="approved")
class ApprovedExpressionEvaluation {
    @Test void sixApprovedCallsOnly() throws Exception {
        if (!"true".equals(System.getProperty("jdk.httpclient.disableRetryConnect"))
                || !"false".equals(System.getProperty("jdk.httpclient.enableAllMethodRetry","false")))
            throw new IllegalArgumentException("Disable HTTP connect retries before constructing the adapter");
        var approval=ExpressionEvaluation.approval(Path.of(System.getProperty("expression.approval","")));
        String key=System.getenv("XAI_API_KEY");
        if (key==null || key.isBlank()) throw new IllegalArgumentException("Missing selected provider credential");
        // Same endpoint, output cap, timeout and omitted sampling fields for all six cases.
        var provider=new XaiGrokLlmProvider(new XaiSettings(key,"grok-4.7","https://api.x.ai/v1",120,1024),
                ExpressionEvaluation.JSON);
        ExpressionEvaluation.run(approval.directory(),provider,true,approval.budget(),approval.reserve());
    }
}

