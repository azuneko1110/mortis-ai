package com.mortisai.memory;

import com.mortisai.generation.Cancellation;

public interface EmbeddingProvider {
    String model();

    int dimensions();

    double[] embed(String text, Cancellation cancellation);
}
