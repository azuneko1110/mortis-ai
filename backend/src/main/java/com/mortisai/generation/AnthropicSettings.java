package com.mortisai.generation;

import java.util.Locale;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

@Component
public class AnthropicSettings {
    public final String apiKey, model, baseUrl, effort;
    public final int timeoutSeconds, outputTokens;
    public final boolean fallbacks;

    public AnthropicSettings(
            @Value("${mortis.anthropic.api-key:}") String apiKey,
            @Value("${mortis.anthropic.model:claude-opus-5-5}") String model,
            @Value("${mortis.anthropic.base-url:https://api.anthropic.com}") String baseUrl,
            @Value("${mortis.anthropic.timeout-seconds:120}") int timeoutSeconds,
            @Value("${mortis.anthropic.max-output-tokens:8192}") int outputTokens,
            @Value("${mortis.anthropic.effort:medium}") String effort,
            @Value("${mortis.anthropic.fallbacks:true}") boolean fallbacks) {
        this.apiKey = apiKey;
        this.model = model;
        this.baseUrl = baseUrl;
        this.timeoutSeconds = Math.clamp(timeoutSeconds, 5, 180);
        // Claude's max_tokens also bounds adaptive thinking, so the floor is higher than the
        // visible-reply budget of the other providers.
        this.outputTokens = Math.clamp(outputTokens, 1024, 64000);
        this.effort = effort == null ? "" : effort.strip().toLowerCase(Locale.ROOT);
        this.fallbacks = fallbacks;
    }
}
