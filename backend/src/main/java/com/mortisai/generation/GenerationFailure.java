package com.mortisai.generation;

public class GenerationFailure extends RuntimeException {
    private final String code;

    public GenerationFailure(String code) {
        super("Generation could not be completed.");
        this.code = code;
    }

    public String code() {
        return code;
    }
}
