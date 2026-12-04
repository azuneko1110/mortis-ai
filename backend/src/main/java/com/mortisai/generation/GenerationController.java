package com.mortisai.generation;

import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.util.UUID;
import org.springframework.http.*;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

@RestController
@RequestMapping("/api/v1/conversations/{conversationId}")
public class GenerationController {
    /** {@code confession} marks a new message as a romantic confession; omitted means an ordinary message. */
    public record Request(
            @NotNull UUID requestId,
            @NotBlank @Size(max = 16000) String content,
            Boolean confession) {
        public Request(UUID requestId, String content) {
            this(requestId, content, null);
        }

        public Request {
            content = content == null ? null : content.strip();
        }
    }

    private final ChatGenerationService service;

    public GenerationController(ChatGenerationService service) {
        this.service = service;
    }

    @PostMapping(value = "/generate", produces = MediaType.TEXT_EVENT_STREAM_VALUE)
    public SseEmitter generate(@PathVariable UUID conversationId, @Valid @RequestBody Request request) {
        return service.start(
                conversationId, request.requestId(), request.content(), Boolean.TRUE.equals(request.confession()));
    }

    @DeleteMapping("/generations/{requestId}")
    public ResponseEntity<Void> cancel(@PathVariable UUID conversationId, @PathVariable UUID requestId) {
        service.cancel(conversationId, requestId);
        return ResponseEntity.noContent().build();
    }
}
