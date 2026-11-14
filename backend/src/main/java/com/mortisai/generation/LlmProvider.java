package com.mortisai.generation;

import java.util.function.Consumer;

public interface LlmProvider {
    void checkConfiguration();
    String generate(ConversationContextBuilder.Context context, Cancellation cancellation, Consumer<String> delta);
}
