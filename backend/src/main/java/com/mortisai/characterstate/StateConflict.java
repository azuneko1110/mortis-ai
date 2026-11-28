package com.mortisai.characterstate;

public class StateConflict extends RuntimeException {
    public StateConflict() {
        super("Character state changed. Reload before saving.");
    }
}
