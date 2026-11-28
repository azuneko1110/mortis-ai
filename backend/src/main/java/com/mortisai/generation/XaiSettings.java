package com.mortisai.generation;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

@Component
public class XaiSettings {
    public final String apiKey, model, baseUrl;
    public final int timeoutSeconds, outputTokens;

    public XaiSettings(
            @Value("${mortis.xai.api-key:}") String apiKey,
            @Value("${mortis.xai.model:grok-4.7}") String model,
            @Value("${mortis.xai.base-url:https://api.x.ai/v1}") String baseUrl,
            @Value("${mortis.xai.timeout-seconds:120}") int timeoutSeconds,
            @Value("${mortis.xai.max-output-tokens:1024}") int outputTokens) {
        this.apiKey = apiKey;
        this.model = model;
        this.baseUrl = baseUrl;
        this.timeoutSeconds = Math.clamp(timeoutSeconds, 5, 180);
        this.outputTokens = Math.clamp(outputTokens, 64, 4096);
    }
}
