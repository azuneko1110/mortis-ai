package com.mortisai.memory;

import jakarta.validation.Valid;
import java.net.URI;
import java.util.*;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/characters/{characterId}")
public class MemoryController {
    private final MemoryService service;

    public MemoryController(MemoryService service) {
        this.service = service;
    }

    @GetMapping("/memories")
    public List<MemoryService.Memory> list(@PathVariable UUID characterId) {
        return service.list(characterId);
    }

    @PostMapping("/memories")
    public ResponseEntity<MemoryService.Memory> create(
            @PathVariable UUID characterId, @Valid @RequestBody MemoryService.Input input) {
        var saved = service.create(characterId, input);
        return ResponseEntity.created(URI.create("/api/v1/characters/" + characterId + "/memories/" + saved.id()))
                .body(saved);
    }

    @PutMapping("/memories/{memoryId}")
    public MemoryService.Memory update(
            @PathVariable UUID characterId,
            @PathVariable UUID memoryId,
            @Valid @RequestBody MemoryService.Input input) {
        return service.update(characterId, memoryId, input);
    }

    @DeleteMapping("/memories/{memoryId}")
    public ResponseEntity<Void> delete(@PathVariable UUID characterId, @PathVariable UUID memoryId) {
        service.delete(characterId, memoryId);
        return ResponseEntity.noContent().build();
    }

    @GetMapping("/memory-settings")
    public MemoryService.Settings settings(@PathVariable UUID characterId) {
        return service.settings(characterId);
    }

    @PutMapping("/memory-settings")
    public MemoryService.Settings settings(
            @PathVariable UUID characterId, @Valid @RequestBody MemoryService.Settings input) {
        return service.settings(characterId, input);
    }
}
