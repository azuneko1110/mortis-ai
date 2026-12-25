package com.mortisai.security;

import com.mortisai.generation.*;
import java.util.Map;
import java.util.function.Consumer;

/** All production chat/structured calls share this revocation check. */
public final class AuthorizedLlmProvider implements LlmProvider {
    private final LlmProvider delegate;
    private final AccountSessions accounts;

    public AuthorizedLlmProvider(LlmProvider delegate, AccountSessions accounts) {
        this.delegate = delegate;
        this.accounts = accounts;
    }

    public int timeoutSeconds() {
        return delegate.timeoutSeconds();
    }

    public void checkConfiguration() {
        delegate.checkConfiguration();
    }

    public String generate(
            ConversationContextBuilder.Context context, Cancellation cancellation, Consumer<String> delta) {
        accounts.verify();
        return delegate.generate(context, cancellation, delta);
    }

    public String extract(
            ConversationContextBuilder.Context context, Cancellation cancellation, Map<String, Object> schema) {
        accounts.verify();
        // Guests pay for replies only; no quota covers memory, summary or state calls.
        if (CurrentUser.identity().guest()) throw new GenerationFailure("unavailable");
        return delegate.extract(context, cancellation, schema);
    }
}
