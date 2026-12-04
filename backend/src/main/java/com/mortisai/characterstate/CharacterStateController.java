package com.mortisai.characterstate;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import java.util.*;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/characters/{characterId}/state")
public class CharacterStateController {
    public record EvaluationRequest(@NotNull UUID requestId) {}

    private final CharacterStateService service;
    private final StateEvaluationWorker worker;
    private final StateEvaluationStore jobs;

    public CharacterStateController(
            CharacterStateService service, StateEvaluationWorker worker, StateEvaluationStore jobs) {
        this.service = service;
        this.worker = worker;
        this.jobs = jobs;
    }

    @GetMapping
    public CharacterState.View get(@PathVariable UUID characterId) {
        return service.get(characterId);
    }

    @PutMapping
    public CharacterState.View update(@PathVariable UUID characterId, @Valid @RequestBody CharacterState.Input input) {
        return service.update(characterId, input);
    }

    @PostMapping("/reset")
    public CharacterState.View reset(
            @PathVariable UUID characterId, @Valid @RequestBody CharacterState.Versions input) {
        return service.reset(characterId, input);
    }

    @PostMapping("/romance/end")
    public CharacterState.View endRomance(
            @PathVariable UUID characterId, @Valid @RequestBody CharacterState.Versions input) {
        return service.breakUp(characterId, input);
    }

    @PostMapping("/romance/offer")
    public CharacterState.View respondToOffer(
            @PathVariable UUID characterId, @Valid @RequestBody CharacterState.OfferAnswer input) {
        return service.respond(characterId, input);
    }

    @GetMapping("/evaluations")
    public List<StateEvaluationStore.Job> latest(@PathVariable UUID characterId) {
        service.require(characterId, false);
        return jobs.latest(characterId);
    }

    @PostMapping("/evaluations")
    public ResponseEntity<StateEvaluationStore.Job> evaluate(
            @PathVariable UUID characterId, @Valid @RequestBody EvaluationRequest input) {
        return ResponseEntity.accepted().body(worker.submit(characterId, input.requestId()));
    }
}
