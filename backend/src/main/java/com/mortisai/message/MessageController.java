package com.mortisai.message;

import com.mortisai.message.dto.MessageRequest;
import com.mortisai.message.dto.MessageResponse;
import jakarta.validation.Valid;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/conversations/{conversationId}/messages")
public class MessageController {
    private final MessageService service;

    public MessageController(MessageService service) {
        this.service = service;
    }

    @GetMapping
    public List<MessageResponse> list(@PathVariable UUID conversationId) {
        return service.list(conversationId);
    }

    @PostMapping
    public ResponseEntity<MessageResponse> create(
            @PathVariable UUID conversationId, @Valid @RequestBody MessageRequest request) {
        var created = service.create(conversationId, request);
        return ResponseEntity.status(HttpStatus.CREATED).body(created);
    }
}
