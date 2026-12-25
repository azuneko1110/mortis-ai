package com.mortisai.portrait;

import jakarta.validation.Valid;
import java.util.UUID;
import org.springframework.http.*;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;

@RestController
@RequestMapping("/api/v1/characters/{characterId}")
public class PortraitController {
    private final PortraitService service;

    public PortraitController(PortraitService service) {
        this.service = service;
    }

    @GetMapping("/portraits")
    public Portraits.View list(@PathVariable UUID characterId) {
        return service.view(characterId);
    }

    @PostMapping(value = "/portraits/{expression}", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public Portraits.Metadata upload(
            @PathVariable UUID characterId, @PathVariable String expression, @RequestPart("file") MultipartFile file) {
        return service.upload(characterId, expression, file);
    }

    @DeleteMapping("/portraits/{expression}")
    public ResponseEntity<Void> delete(@PathVariable UUID characterId, @PathVariable String expression) {
        service.delete(characterId, expression);
        return ResponseEntity.noContent().build();
    }

    @PutMapping("/portrait-settings")
    public Portraits.View settings(@PathVariable UUID characterId, @Valid @RequestBody Portraits.Settings input) {
        return service.settings(characterId, input);
    }

    @GetMapping("/portraits/{expression}")
    public ResponseEntity<byte[]> image(
            @PathVariable UUID characterId,
            @PathVariable String expression,
            @RequestParam(defaultValue = "original") String variant,
            @RequestHeader(value = "If-None-Match", required = false) String match) {
        return response(service.content(characterId, expression, "avatar".equals(variant), match));
    }

    public static ResponseEntity<byte[]> response(PortraitService.Content content) {
        return ResponseEntity.status(content.bytes() == null ? HttpStatus.NOT_MODIFIED : HttpStatus.OK)
                .contentType(MediaType.IMAGE_PNG)
                .cacheControl(CacheControl.noCache().cachePrivate().mustRevalidate())
                .varyBy("Cookie")
                .eTag(content.etag())
                .header("X-Content-Type-Options", "nosniff")
                .body(content.bytes());
    }
}
