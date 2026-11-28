package com.mortisai.memory;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

@Component
public class SemanticSettings {
    public final boolean enabled;
    public final String provider, key, model, baseUrl;
    public final int dimensions, timeoutSeconds;
    public final double threshold;

    public SemanticSettings(
            @Value("${mortis.memory.semantic-enabled:false}") boolean enabled,
            @Value("${mortis.embedding.provider:openai}") String provider,
            @Value("${mortis.embedding.api-key:}") String key,
            @Value("${mortis.embedding.model:text-embedding-3-small}") String model,
            @Value("${mortis.embedding.dimensions:1536}") int dimensions,
            @Value("${mortis.embedding.base-url:https://api.openai.com/v1}") String baseUrl,
            @Value("${mortis.embedding.timeout-seconds:3}") int timeoutSeconds,
            @Value("${mortis.memory.similarity-threshold:0.35}") double threshold) {
        this.enabled = enabled;
        this.provider = provider;
        this.key = key;
        this.model = model;
        this.dimensions = dimensions;
        this.baseUrl = baseUrl;
        this.timeoutSeconds = Math.clamp(timeoutSeconds, 1, 10);
        this.threshold = Double.isFinite(threshold) ? Math.clamp(threshold, 0, 1) : 0.35;
    }

    @Override
    public String toString() {
        return "Semantic memory configuration";
    }
}
