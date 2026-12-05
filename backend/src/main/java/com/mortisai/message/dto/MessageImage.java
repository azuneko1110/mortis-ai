package com.mortisai.message.dto;

import java.util.UUID;

/** An image the user sent with a message; its bytes are served by the chat image endpoint. */
public record MessageImage(UUID id, String contentType, int width, int height) {}
