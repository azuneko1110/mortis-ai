package com.mortisai.gallery;

import com.mortisai.common.exception.ResourceNotFoundException;
import java.util.UUID;
import org.slf4j.*;
import org.springframework.stereotype.Service;
import org.springframework.web.multipart.MultipartFile;

@Service
public class GalleryService {
    private static final Logger log = LoggerFactory.getLogger(GalleryService.class);
    private final GalleryStore store;
    private final GalleryStorage storage;
    private final GalleryImages images;

    public GalleryService(GalleryStore store, GalleryStorage storage, GalleryImages images) {
        this.store = store;
        this.storage = storage;
        this.images = images;
    }

    public GalleryImage upload(MultipartFile file) {
        var encoded = images.prepare(file);
        String key = UUID.randomUUID().toString();
        store.reserve(key, (long) encoded.bytes().length + encoded.thumbnail().length);
        try {
            storage.write(key, encoded);
            return store.insert(key, encoded);
        } catch (RuntimeException error) {
            try {
                store.failed(key);
            } catch (RuntimeException cleanup) {
                log.warn(
                        "Gallery upload cleanup remains reserved ({})",
                        cleanup.getClass().getSimpleName());
            }
            throw error;
        }
    }

    public record Content(String etag, String contentType, byte[] bytes) {}

    /** {@code bytes} is null when the caller already holds this version. */
    public Content content(UUID id, boolean thumbnail, String match) {
        var row = store.find(id); // A deleted image is gone even for conditional requests.
        String etag = "\"" + id + (thumbnail ? "-thumbnail" : "") + "\"";
        String type = thumbnail ? row.thumbnailType() : row.image().contentType();
        if (etag.equals(match)) return new Content(etag, type, null);
        byte[] bytes = storage.read(row.storageKey(), thumbnail ? row.thumbnailSize() : row.fileSize(), thumbnail);
        if (bytes == null) throw new ResourceNotFoundException("Image");
        // Images uploaded while the gallery was private still have their metadata on disk.
        return new Content(etag, type, thumbnail ? bytes : ImageMetadata.strip(bytes));
    }
}
