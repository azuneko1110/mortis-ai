package com.mortisai.character;

public class CharacterConflict extends RuntimeException {
    public CharacterConflict() {
        super("The character changed. Reload before saving.");
    }
}
