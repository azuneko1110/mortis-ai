package com.mortisai.chatimage;

import com.mortisai.message.dto.MessageImage;
import java.util.UUID;
import org.springframework.http.*;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;

@RestController
@RequestMapping("/api/v1/conversations/{conversationId}/images")
public class ChatImageController {
    private final ChatImageService service;

    public ChatImageController(ChatImageService service) {
        this.service = service;
    }

    @PostMapping(consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public ResponseEntity<MessageImage> uploadChatImage(
            @PathVariable UUID conversationId, @RequestPart("file") MultipartFile file) {
        return ResponseEntity.status(HttpStatus.CREATED).body(service.upload(conversationId, file));
    }

    @DeleteMapping("/{imageId}")
    public ResponseEntity<Void> deleteChatImage(@PathVariable UUID conversationId, @PathVariable UUID imageId) {
        service.delete(conversationId, imageId);
        return ResponseEntity.noContent().build();
    }

    @GetMapping("/{imageId}")
    public ResponseEntity<byte[]> chatImage(
            @PathVariable UUID conversationId,
            @PathVariable UUID imageId,
            @RequestParam(defaultValue = "original") String variant,
            @RequestHeader(value = "If-None-Match", required = false) String match) {
        var content = service.content(conversationId, imageId, "thumbnail".equals(variant), match);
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
