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

    @GetMapping("/refresh")
    public CharacterStateService.Refresh refresh(@PathVariable UUID characterId) {
        return service.refresh(characterId);
    }

    @PutMapping
    public CharacterState.View update(@PathVariable UUID characterId, @Valid @RequestBody CharacterState.Input input) {
        // Automatic evaluation calls the provider after replies, which no guest quota counts.
        if (input.mode() == CharacterState.Mode.LLM_ASSISTED
                && com.mortisai.security.CurrentUser.identity().guest())
            throw new com.mortisai.common.exception.InvalidReferenceException("Assisted evaluation needs an account.");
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
