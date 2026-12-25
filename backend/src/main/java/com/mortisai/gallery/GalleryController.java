package com.mortisai.gallery;

import java.util.UUID;
import org.springframework.http.*;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;

@RestController
@RequestMapping("/api/v1/gallery")
public class GalleryController {
    private final GalleryService service;
    private final GalleryStore store;

    public GalleryController(GalleryService service, GalleryStore store) {
        this.service = service;
        this.store = store;
    }

    @GetMapping
    public GalleryStore.Page galleryImages(
            @RequestParam(required = false) String cursor, @RequestParam(required = false) UUID imageId) {
        return store.page(cursor, imageId);
    }

    @PostMapping(consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public ResponseEntity<GalleryImage> uploadGalleryImage(@RequestPart("file") MultipartFile file) {
        return ResponseEntity.status(HttpStatus.CREATED).body(service.upload(file));
    }

    @DeleteMapping("/{imageId}")
    public ResponseEntity<Void> deleteGalleryImage(@PathVariable UUID imageId) {
        store.delete(imageId);
        return ResponseEntity.noContent().build();
    }

    @GetMapping("/{imageId}")
    public ResponseEntity<byte[]> galleryImage(
            @PathVariable UUID imageId,
            @RequestParam(defaultValue = "original") String variant,
            @RequestHeader(value = "If-None-Match", required = false) String match) {
        var content = service.content(imageId, "thumbnail".equals(variant), match);
        return ResponseEntity.status(content.bytes() == null ? HttpStatus.NOT_MODIFIED : HttpStatus.OK)
                .contentType(MediaType.parseMediaType(content.contentType()))
                // Stored bytes never change for an id, but access is re-checked on every request.
                .cacheControl(CacheControl.noCache().cachePrivate().mustRevalidate())
                .varyBy("Cookie")
                .eTag(content.etag())
                .header("X-Content-Type-Options", "nosniff")
                .header("Content-Security-Policy", "default-src 'none'; sandbox")
                .body(content.bytes());
    }
}
