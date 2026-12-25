package com.mortisai.publication;

import com.mortisai.character.CharacterService;
import com.mortisai.character.dto.CharacterResponse;
import com.mortisai.portrait.*;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.net.URI;
import java.util.UUID;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

@RestController
public class PublicationController {
    /** {@code title} names the conversation if a new one is needed. */
    public record ChatRequest(@NotBlank @Size(max = 160) String title) {}

    private final PublicationStore store;
    private final PublicationService service;
    private final CharacterService characters;
    private final PortraitService portraits;

    public PublicationController(
            PublicationStore store,
            PublicationService service,
            CharacterService characters,
            PortraitService portraits) {
        this.store = store;
        this.service = service;
        this.characters = characters;
        this.portraits = portraits;
    }

    @PutMapping("/api/v1/characters/{id}/publication")
    public CharacterResponse publish(@PathVariable UUID id) {
        return characters.publish(id);
    }

    @DeleteMapping("/api/v1/characters/{id}/publication")
    public CharacterResponse unpublish(@PathVariable UUID id) {
        return characters.unpublish(id);
    }

    @GetMapping("/api/v1/public-characters")
    public PublicCharacters.Page publicCharacters(@RequestParam(required = false) String cursor) {
        return store.page(cursor);
    }

    @GetMapping("/api/v1/public-characters/{id}")
    public PublicCharacters.Detail publicCharacter(@PathVariable UUID id) {
        return store.get(id);
    }

    @GetMapping("/api/v1/public-characters/{id}/portraits/{expression}")
    public ResponseEntity<byte[]> publicPortrait(
            @PathVariable UUID id,
            @PathVariable String expression,
            @RequestParam(defaultValue = "original") String variant,
            @RequestHeader(value = "If-None-Match", required = false) String match) {
        return PortraitController.response(portraits.publishedContent(id, expression, "avatar".equals(variant), match));
    }

    @PostMapping("/api/v1/public-characters/{id}/copies")
    public ResponseEntity<CharacterResponse> copy(@PathVariable UUID id) {
        var copy = characters.get(service.copy(id));
        return ResponseEntity.created(URI.create("/api/v1/characters/" + copy.id()))
                .body(copy);
    }

    @PostMapping("/api/v1/public-characters/{id}/chats")
    public PublicCharacters.Chat chat(@PathVariable UUID id, @Valid @RequestBody ChatRequest input) {
        return service.chat(id, input.title());
    }

    @DeleteMapping("/api/admin/public-characters/{id}")
    public ResponseEntity<Void> takeDown(@PathVariable UUID id) {
        store.takeDown(id);
        return ResponseEntity.noContent().build();
    }
}
