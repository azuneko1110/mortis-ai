package com.mortisai;

import com.mortisai.generation.*;
import com.mortisai.security.AccountSessions;
import com.mortisai.security.AuthorizedLlmProvider;
import java.math.BigDecimal;
import java.nio.file.Path;
import org.junit.jupiter.api.condition.EnabledIfSystemProperty;
import org.springframework.beans.factory.annotation.Autowired;

/** Explicit Failsafe selection only. This class name is outside normal test discovery. */
@EnabledIfSystemProperty(named = "dialogue.live", matches = "approved")
class ApprovedDialogueBaseline extends DialogueEvaluationIT {
    @Autowired
    AccountSessions accounts;

    @Override
    DialogueEvaluationRun settings() {
        String provider = required("provider");
        String model = required("model");
        int tokens = DialogueEvaluationRun.OUTPUT_TOKENS;
        LlmProvider adapter = switch (provider) {
            case "openai" ->
                new OpenAiLlmProvider(
                        new LlmSettings(
                                key("OPENAI_API_KEY"), model, "https://api.openai.com/v1", 60, 20, 32000, tokens),
                        json);
            case "xai" ->
                new XaiGrokLlmProvider(
                        new XaiSettings(key("XAI_API_KEY"), model, "https://api.x.ai/v1", 60, tokens), json);
            default -> throw new IllegalArgumentException("Choose openai or xai");
        };
        return new DialogueEvaluationRun(
                provider,
                model,
                new AuthorizedLlmProvider(adapter, accounts),
                Path.of(required("directory")),
                Integer.parseInt(required("maxRequests")),
                new BigDecimal(required("budgetUsd")),
                new BigDecimal(required("reserveUsd")));
    }

    private static String required(String field) {
        String value = System.getProperty("dialogue." + field, "").strip();
        if (value.isEmpty()) throw new IllegalArgumentException("Missing dialogue." + field);
        return value;
    }

    private static String key(String variable) {
        String key = System.getenv(variable);
        if (key == null || key.isBlank()) throw new IllegalArgumentException("Missing selected provider credential");
        return key;
    }
}
