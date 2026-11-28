package com.mortisai.lore;

public class LoreConflict extends RuntimeException {
    public LoreConflict() {
        super("The lore entry changed. Reload before saving or deleting.");
    }
}
