package com.mortisai.chatimage;

/** The configured model is not set up to read images. */
public class ChatImagesDisabled extends RuntimeException {
    public ChatImagesDisabled() {
        super("Image messages are disabled for the configured model.");
    }
}
