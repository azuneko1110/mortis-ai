package com.mortisai.character;

import com.mortisai.character.dto.CharacterRequest;
import com.mortisai.character.dto.CharacterResponse;
import jakarta.validation.Valid;
import java.net.URI;
import java.util.List;
import java.util.UUID;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/characters")
public class CharacterController {
    private final CharacterService service;

    public CharacterController(CharacterService service) {
        this.service = service;
    }

    @GetMapping
    public List<CharacterResponse> list() {
        return service.list();
    }

    @GetMapping("/{id}")
    public CharacterResponse get(@PathVariable UUID id) {
        return service.get(id);
    }

    @PostMapping
    public ResponseEntity<CharacterResponse> create(@Valid @RequestBody CharacterRequest request) {
        var created = service.create(request);
        return ResponseEntity.created(URI.create("/api/v1/characters/" + created.id()))
                .body(created);
    }

    @PutMapping("/{id}")
    public CharacterResponse update(@PathVariable UUID id, @Valid @RequestBody CharacterRequest request) {
        return service.update(id, request);
    }

    @DeleteMapping("/{id}")
    public ResponseEntity<Void> delete(@PathVariable UUID id) {
        service.delete(id);
        return ResponseEntity.noContent().build();
    }
}
