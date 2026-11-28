package com.mortisai.characterevent;

import jakarta.validation.Valid;
import java.util.List;
import java.util.UUID;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/characters/{characterId}/events")
public class CharacterEventController {
    private final CharacterEventGameplayService gameplay;

    public CharacterEventController(CharacterEventGameplayService gameplay) {
        this.gameplay = gameplay;
    }

    @GetMapping
    public List<EventGameplay.Summary> list(@PathVariable UUID characterId) {
        return gameplay.list(characterId);
    }

    @GetMapping("/{eventId}")
    public EventGameplay.Detail get(@PathVariable UUID characterId, @PathVariable String eventId) {
        return gameplay.get(characterId, eventId);
    }

    @PostMapping("/{eventId}/start")
    public EventGameplay.Detail start(
            @PathVariable UUID characterId,
            @PathVariable String eventId,
            @Valid @RequestBody EventGameplay.StartRequest input) {
        return gameplay.start(characterId, eventId, input);
    }

    @PostMapping("/{eventId}/choices")
    public EventGameplay.Resolution choose(
            @PathVariable UUID characterId,
            @PathVariable String eventId,
            @Valid @RequestBody EventGameplay.ChoiceRequest input) {
        return gameplay.choose(characterId, eventId, input);
    }
}
