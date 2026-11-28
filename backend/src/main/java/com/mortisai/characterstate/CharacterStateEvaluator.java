package com.mortisai.characterstate;

import com.mortisai.generation.Cancellation;
import java.util.List;

public interface CharacterStateEvaluator {
    StateEvidence.Proposal evaluate(
            CharacterState.View state, String personality, List<StateEvidence.Turn> turns, Cancellation cancellation);
}
