package com.mortisai.conversation;

import com.mortisai.conversation.dto.ConversationResponse;
import com.mortisai.conversation.dto.CreateConversationRequest;
import com.mortisai.conversation.dto.UpdateConversationRequest;
import jakarta.validation.Valid;
import java.net.URI;
import java.util.List;
import java.util.UUID;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/conversations")
public class ConversationController {
    private final ConversationService service;

    public ConversationController(ConversationService service) {
        this.service = service;
    }

    @GetMapping
    public List<ConversationResponse> list() {
        return service.list();
    }

    @GetMapping("/{id}")
    public ConversationResponse get(@PathVariable UUID id) {
        return service.get(id);
    }

    @PostMapping
    public ResponseEntity<ConversationResponse> create(@Valid @RequestBody CreateConversationRequest request) {
        var created = service.create(request);
        return ResponseEntity.created(URI.create("/api/v1/conversations/" + created.id()))
                .body(created);
    }

    @PutMapping("/{id}")
    public ConversationResponse update(@PathVariable UUID id, @Valid @RequestBody UpdateConversationRequest request) {
        return service.update(id, request);
    }

    @DeleteMapping("/{id}")
    public ResponseEntity<Void> delete(@PathVariable UUID id) {
        service.delete(id);
        return ResponseEntity.noContent().build();
    }
}
