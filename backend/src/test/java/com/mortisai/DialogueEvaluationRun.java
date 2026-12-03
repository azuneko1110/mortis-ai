package com.mortisai;

import com.mortisai.generation.Cancellation;
import com.mortisai.generation.ConversationContextBuilder.Context;
import com.mortisai.generation.LlmProvider;
import java.math.BigDecimal;
import java.nio.file.Path;
import java.util.Objects;
import java.util.function.Consumer;

/** Test-only, one dispatch per armed scenario. A failed or uncertain dispatch consumes its slot. */
record DialogueEvaluationRun(
        String provider,
        String model,
        LlmProvider adapter,
        Path directory,
        int maxRequests,
        BigDecimal budgetUsd,
        BigDecimal reserveUsd) {
    static final int OUTPUT_TOKENS = 384;

    DialogueEvaluationRun {
        if (maxRequests < 1 || maxRequests > 12 || budgetUsd.signum() < 0 || reserveUsd.signum() < 0)
            throw new IllegalArgumentException("Invalid evaluation limits");
        if (!provider.equals("fake") && reserveUsd.signum() == 0)
            throw new IllegalArgumentException("Live dispatch requires a positive worst-case USD reservation");
    }

    static final class Gate implements LlmProvider {
        private DialogueEvaluationRun run;
        private Consumer<Context> next;
        private int attempts;

        synchronized void begin(DialogueEvaluationRun settings) {
            if (run != null) throw new IllegalStateException("This gate already has a run");
            run = settings;
        }

        synchronized void arm(Consumer<Context> checkAndRecord) {
            if (next != null) throw new IllegalStateException("Previous scenario still armed");
            next = Objects.requireNonNull(checkAndRecord);
        }

        synchronized int attempts() {
            return attempts;
        }

        @Override
        public int timeoutSeconds() {
            return run.adapter().timeoutSeconds();
        }

        @Override
        public void checkConfiguration() {
            run.adapter().checkConfiguration();
        }

        @Override
        public synchronized String generate(Context context, Cancellation cancellation, Consumer<String> delta) {
            var preflight = next;
            next = null;
            if (preflight == null
                    || attempts >= run.maxRequests()
                    || run.reserveUsd()
                                    .multiply(BigDecimal.valueOf(attempts + 1L))
                                    .compareTo(run.budgetUsd())
                            > 0) throw new IllegalStateException("Unarmed dispatch or evaluation limit reached");
            preflight.accept(context);
            attempts++;
            return run.adapter().generate(context, cancellation, delta);
        }
    }
}
