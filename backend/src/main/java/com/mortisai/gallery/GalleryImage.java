package com.mortisai.gallery;

import java.time.Instant;
import java.util.UUID;

/**
 * Width and height are the displayed size, after any EXIF orientation. {@code canDelete} is about the caller: true for
 * the uploader and administrators.
 */
public record GalleryImage(UUID id, String contentType, int width, int height, Instant createdAt, boolean canDelete) {}
