package com.mortisai.generation;

import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.util.List;
import java.util.UUID;
import org.springframework.http.*;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

@RestController
@RequestMapping("/api/v1/conversations/{conversationId}")
public class GenerationController {
    /**
     * {@code confession} marks a new message as a romantic confession; omitted means an ordinary message.
     * {@code imageIds} are uploads from this conversation's image endpoint, in display order. A message needs text,
     * images or both.
     */
    public record Request(
            @NotNull UUID requestId,
            @NotNull @Size(max = 16000) String content,
            Boolean confession,
            @Size(max = 4) List<@NotNull UUID> imageIds) {
        public Request(UUID requestId, String content) {
            this(requestId, content, null, null);
        }

        public Request(UUID requestId, String content, Boolean confession) {
            this(requestId, content, confession, null);
        }

        public Request {
            content = content == null ? null : content.strip();
        }

        public List<UUID> images() {
            return imageIds == null ? List.of() : imageIds;
        }

        @AssertTrue(message = "must not be blank")
        @com.fasterxml.jackson.annotation.JsonIgnore
        public boolean isContentPresent() {
            return content == null || !content.isEmpty() || !images().isEmpty();
        }
    }

    private final ChatGenerationService service;

    public GenerationController(ChatGenerationService service) {
        this.service = service;
    }

    @PostMapping(value = "/generate", produces = MediaType.TEXT_EVENT_STREAM_VALUE)
    public SseEmitter generate(@PathVariable UUID conversationId, @Valid @RequestBody Request request) {
        boolean confession = Boolean.TRUE.equals(request.confession());
        return request.images().isEmpty()
                ? service.start(conversationId, request.requestId(), request.content(), confession)
                : service.start(conversationId, request.requestId(), request.content(), confession, request.images());
    }

    @DeleteMapping("/generations/{requestId}")
    public ResponseEntity<Void> cancel(@PathVariable UUID conversationId, @PathVariable UUID requestId) {
        service.cancel(conversationId, requestId);
        return ResponseEntity.noContent().build();
    }
}
