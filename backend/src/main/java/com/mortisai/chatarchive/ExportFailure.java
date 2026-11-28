package com.mortisai.chatarchive;

public class ExportFailure extends RuntimeException {
    private final boolean tooLarge;

    public ExportFailure(boolean tooLarge) {
        super(
                tooLarge
                        ? "Conversation export exceeds the 64 MiB limit."
                        : "Conversation export is temporarily unavailable. Try again shortly.");
        this.tooLarge = tooLarge;
    }

    public boolean tooLarge() {
        return tooLarge;
    }
}
