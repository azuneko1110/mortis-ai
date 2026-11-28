package com.mortisai.generation;

import java.util.function.Consumer;

public interface LlmProvider {
    default int timeoutSeconds() {
        return 60;
    }

    default String extract(
            ConversationContextBuilder.Context context,
            Cancellation cancellation,
            java.util.Map<String, Object> schema) {
        throw new GenerationFailure("providerRequest");
    }

    void checkConfiguration();

    String generate(ConversationContextBuilder.Context context, Cancellation cancellation, Consumer<String> delta);
}
