package com.mortisai.guest;

/** A visitor asked for more than guests may have. */
public class GuestLimit extends RuntimeException {
    public enum Reason {
        /** Guest access is switched off. */
        DISABLED,
        /** Too many new guests from one network today. */
        NEW_GUESTS,
        /** The guest already has the most characters or conversations allowed. */
        STORAGE
    }

    private final Reason reason;

    public GuestLimit(Reason reason) {
        super("Guest limit reached.");
        this.reason = reason;
    }

    public Reason reason() {
        return reason;
    }
}
