package com.mortisai.summary;

import com.mortisai.generation.LlmSettings;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

@Component
public class SummarySettings {
    public final int recentTurns, minTurns, maxCharacters;

    public SummarySettings(
            LlmSettings llm,
            @Value("${mortis.summary.recent-turns:9}") int recentTurns,
            @Value("${mortis.summary.min-turns:4}") int minTurns,
            @Value("${mortis.summary.max-characters:2500}") int maxCharacters) {
        this.recentTurns = Math.min(Math.clamp(recentTurns, 1, 20), Math.max(1, (llm.historyLimit - 1) / 2));
        this.minTurns = Math.clamp(minTurns, 1, 8);
        this.maxCharacters = Math.clamp(maxCharacters, 1000, 3000);
    }
}
