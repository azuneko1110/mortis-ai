package com.mortisai.lore;

import jakarta.validation.Valid;
import java.net.URI;
import java.util.*;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/characters/{characterId}/lore")
public class LoreController {
    private final LoreService service;
    private final LoreContextBuilder context;

    public LoreController(LoreService service, LoreContextBuilder context) {
        this.service = service;
        this.context = context;
    }

    @GetMapping
    public List<Lore.Entry> list(@PathVariable UUID characterId) {
        return service.list(characterId);
    }

    @GetMapping("/{entryId}")
    public Lore.Entry get(@PathVariable UUID characterId, @PathVariable UUID entryId) {
        return service.get(characterId, entryId);
    }

    @PostMapping
    public ResponseEntity<Lore.Entry> create(@PathVariable UUID characterId, @Valid @RequestBody Lore.Input input) {
        var entry = service.create(characterId, input);
        return ResponseEntity.created(URI.create("/api/v1/characters/" + characterId + "/lore/" + entry.id()))
                .body(entry);
    }

    @PutMapping("/{entryId}")
    public Lore.Entry update(
            @PathVariable UUID characterId, @PathVariable UUID entryId, @Valid @RequestBody Lore.Input input) {
        return service.update(characterId, entryId, input);
    }

    @DeleteMapping("/{entryId}")
    public ResponseEntity<Void> delete(
            @PathVariable UUID characterId, @PathVariable UUID entryId, @RequestParam long version) {
        service.delete(characterId, entryId, version);
        return ResponseEntity.noContent().build();
    }

    @PostMapping("/preview")
    public Lore.Selection preview(@PathVariable UUID characterId, @Valid @RequestBody Lore.PreviewInput input) {
        return context.preview(characterId, input.message());
    }
}
