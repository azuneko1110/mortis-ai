package com.mortisai.summary;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import java.util.*;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/conversations/{conversationId}")
public class ConversationSummaryController {
    public record Generate(@NotNull UUID requestId) {}

    private final ConversationSummaryStore store;
    private final ConversationSummaryService service;

    public ConversationSummaryController(ConversationSummaryStore store, ConversationSummaryService service) {
        this.store = store;
        this.service = service;
    }

    @GetMapping("/summary")
    public ConversationSummaryStore.View get(@PathVariable UUID conversationId) {
        return store.get(conversationId);
    }

    @PutMapping("/summary")
    public ConversationSummaryStore.View edit(
            @PathVariable UUID conversationId, @Valid @RequestBody ConversationSummaryStore.Edit input) {
        return store.edit(conversationId, input);
    }

    @DeleteMapping("/summary")
    public ConversationSummaryStore.View clear(
            @PathVariable UUID conversationId, @Valid @RequestBody ConversationSummaryStore.Version input) {
        return store.clear(conversationId, input);
    }

    @GetMapping("/summary-settings")
    public ConversationSummaryStore.Settings settings(@PathVariable UUID conversationId) {
        var view = store.get(conversationId);
        return new ConversationSummaryStore.Settings(view.version(), view.mode());
    }

    @PutMapping("/summary-settings")
    public ConversationSummaryStore.View settings(
            @PathVariable UUID conversationId, @Valid @RequestBody ConversationSummaryStore.Settings input) {
        return store.settings(conversationId, input);
    }

    @GetMapping("/summary-generations")
    public List<ConversationSummaryStore.Job> jobs(@PathVariable UUID conversationId) {
        store.require(conversationId, false);
        return store.latest(conversationId);
    }

    @PostMapping("/summary-generations")
    public ResponseEntity<ConversationSummaryStore.Job> generate(
            @PathVariable UUID conversationId, @Valid @RequestBody Generate input) {
        return ResponseEntity.accepted().body(service.submit(conversationId, input.requestId()));
    }
}
