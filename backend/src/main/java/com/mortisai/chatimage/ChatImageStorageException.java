package com.mortisai.chatimage;

public class ChatImageStorageException extends RuntimeException {
    public ChatImageStorageException() {
        super("Chat image storage is unavailable.");
    }
}
