package com.mortisai.characterevent;

import java.util.UUID;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/characters/{characterId}/events/invitations")
public class EventInvitationController {
    public record Action() {}

    private final EventInvitationService service;

    public EventInvitationController(EventInvitationService service) {
        this.service = service;
    }

    @GetMapping
    public Object pending(@PathVariable UUID characterId) {
        return java.util.Collections.singletonMap("invitation", service.pending(characterId));
    }

    @PostMapping("/{invitationId}/accept")
    public EventGameplay.Detail accept(
            @PathVariable UUID characterId, @PathVariable UUID invitationId, @RequestBody Action input) {
        return service.accept(characterId, invitationId);
    }

    @PostMapping("/{invitationId}/dismiss")
    public EventInvitationService.Offer dismiss(
            @PathVariable UUID characterId, @PathVariable UUID invitationId, @RequestBody Action input) {
        return service.dismiss(characterId, invitationId);
    }
}
