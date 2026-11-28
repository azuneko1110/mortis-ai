package com.mortisai.characterevent;

/** Internal lifecycle conflict; no public event endpoint is exposed yet. */
public class EventConflict extends RuntimeException {
    public EventConflict() {
        super("Character event attempt changed or cannot be replayed.");
    }
}
