package com.mortisai.generation;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

@Component
public class LlmSettings {
    public final String apiKey, model, baseUrl;
    public final int timeoutSeconds, historyLimit, contextCharacters, outputTokens;

    public LlmSettings(
            @Value("${mortis.openai.api-key:}") String apiKey,
            @Value("${mortis.openai.model:gpt-4.1-mini}") String model,
            @Value("${mortis.openai.base-url:https://api.openai.com/v1}") String baseUrl,
            @Value("${mortis.openai.timeout-seconds:60}") int timeoutSeconds,
            @Value("${mortis.openai.history-limit:20}") int historyLimit,
            @Value("${mortis.openai.context-characters:32000}") int contextCharacters,
            @Value("${mortis.openai.max-output-tokens:1024}") int outputTokens) {
        this.apiKey = apiKey;
        this.model = model;
        this.baseUrl = baseUrl;
        this.timeoutSeconds = Math.clamp(timeoutSeconds, 5, 180);
        this.historyLimit = Math.clamp(historyLimit, 1, 100);
        this.contextCharacters = Math.clamp(contextCharacters, 16000, 64000);
        this.outputTokens = Math.clamp(outputTokens, 64, 4096);
    }
}
