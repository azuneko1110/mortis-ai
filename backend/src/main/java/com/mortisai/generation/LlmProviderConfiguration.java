package com.mortisai.generation;

import java.util.Locale;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.*;
import tools.jackson.databind.ObjectMapper;

@Configuration(proxyBeanMethods = false)
public class LlmProviderConfiguration {
    @Bean
    LlmProvider llmProvider(
            @Value("${mortis.llm.provider:openai}") String provider,
            LlmSettings openai,
            XaiSettings xai,
            AnthropicSettings anthropic,
            ObjectMapper json,
            com.mortisai.security.AccountSessions accounts) {
        return new com.mortisai.security.AuthorizedLlmProvider(
                switch (provider.strip().toLowerCase(Locale.ROOT)) {
                    case "openai" -> new OpenAiLlmProvider(openai, json);
                    case "xai" -> new XaiGrokLlmProvider(xai, json);
                    case "anthropic" -> new AnthropicLlmProvider(anthropic);
                    default ->
                        throw new IllegalArgumentException(
                                "Unsupported LLM_PROVIDER. Expected openai, xai or anthropic.");
                },
                accounts);
    }
}
