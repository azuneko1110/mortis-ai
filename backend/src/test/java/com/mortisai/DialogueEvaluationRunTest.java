package com.mortisai;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import com.mortisai.generation.Cancellation;
import com.mortisai.generation.ConversationContextBuilder.Context;
import com.mortisai.generation.LlmProvider;
import java.math.BigDecimal;
import java.nio.file.Path;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

class DialogueEvaluationRunTest {
    private final LlmProvider delegate = mock(LlmProvider.class);
    private final DialogueEvaluationRun.Gate gate = new DialogueEvaluationRun.Gate();

    private void begin(int max, String budget, String reservation) {
        gate.begin(new DialogueEvaluationRun(
                "test", "test", delegate, Path.of("."), max, new BigDecimal(budget), new BigDecimal(reservation)));
    }

    private void dispatch() {
        gate.generate(new Context(List.of()), new Cancellation(), ignored -> {});
    }

    @ParameterizedTest
    @CsvSource({"1,1.00,0.40", "12,0.79,0.40"})
    void stopsBeforeTheNextOverLimitDispatch(int max, String budget, String reservation) {
        begin(max, budget, reservation);
        gate.arm(context -> {});
        dispatch();
        gate.arm(context -> {});
        assertThatIllegalStateException().isThrownBy(this::dispatch);
        assertThat(gate.attempts()).isOne();
        verify(delegate, times(1)).generate(any(), any(), any());
    }

    @Test
    void anUncertainRequestCannotUseTheSamePermissionTwice() {
        begin(12, "1", "0.50");
        assertThatIllegalStateException().isThrownBy(this::dispatch);
        doThrow(new IllegalStateException("ambiguous")).when(delegate).generate(any(), any(), any());
        gate.arm(context -> {});
        assertThatIllegalStateException().isThrownBy(this::dispatch).withMessage("ambiguous");
        assertThatIllegalStateException().isThrownBy(this::dispatch);
        verify(delegate, times(1)).generate(any(), any(), any());
        assertThat(gate.attempts()).isOne();
    }

    @Test
    void invalidLimitsAndFailedPreflightNeverDispatch() {
        assertThatIllegalArgumentException().isThrownBy(() -> begin(13, "2", "0.10"));
        assertThatIllegalArgumentException().isThrownBy(() -> begin(12, "2", "0"));
        begin(12, "2", "0.10");
        gate.arm(context -> {
            throw new IllegalStateException("fixture mismatch");
        });
        assertThatIllegalStateException().isThrownBy(this::dispatch).withMessage("fixture mismatch");
        assertThat(gate.attempts()).isZero();
        verifyNoInteractions(delegate);
    }
}
