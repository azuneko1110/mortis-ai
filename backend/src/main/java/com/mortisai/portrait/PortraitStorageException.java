package com.mortisai.portrait;

public class PortraitStorageException extends RuntimeException {
    public PortraitStorageException() {
        super("Portrait storage is unavailable.");
    }
}
