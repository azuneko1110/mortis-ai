package com.mortisai.summary;

public class SummaryConflict extends RuntimeException {
    public SummaryConflict() {
        super("Conversation summary changed. Refresh before saving or generating again.");
    }
}
