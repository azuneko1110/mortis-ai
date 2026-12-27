package com.mortisai.character;

import com.mortisai.character.dto.CharacterRequest;
import com.mortisai.character.dto.CharacterResponse;
import com.mortisai.common.exception.InvalidReferenceException;
import com.mortisai.common.exception.ResourceNotFoundException;
import java.time.Clock;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@Transactional(readOnly = true)
public class CharacterService {
    private final CharacterRepository repository;
    private final Clock clock;
    private final com.mortisai.portrait.PortraitStore portraits;
    private final com.mortisai.guest.GuestUsage guests;
    private final com.mortisai.characterstate.CharacterStateService states;

    public CharacterService(
            CharacterRepository repository,
            Clock clock,
            com.mortisai.portrait.PortraitStore portraits,
            com.mortisai.guest.GuestUsage guests,
            com.mortisai.characterstate.CharacterStateService states) {
        this.states = states;
        this.guests = guests;
        this.portraits = portraits;
        this.repository = repository;
        this.clock = clock;
    }

    public List<CharacterResponse> list() {
        return repository.findAllByOwnerIdOrderByCreatedAtDescIdDesc(com.mortisai.security.CurrentUser.id()).stream()
                .map(CharacterResponse::from)
                .toList();
    }

    public CharacterResponse get(UUID id) {
        return CharacterResponse.from(find(id));
    }

    @Transactional
    public CharacterResponse create(CharacterRequest request) {
        guests.requireCharacterRoom();
        var character = new Character(
                com.mortisai.security.CurrentUser.id(),
                request.name(),
                request.description(),
                request.avatar(),
                request.personality(),
                request.systemPrompt(),
                clock.instant().truncatedTo(ChronoUnit.MICROS));
        if (request.exampleDialogues() != null) character.setExampleDialogues(request.exampleDialogues());
        if (request.initiative() != null) character.setInitiative(request.initiative());
        if (request.expressionStyle() != null) character.setExpressionStyle(request.expressionStyle());
        if (request.responseLength() != null) character.setResponseLength(request.responseLength());
        if (request.internalMonologueEnabled() != null)
            character.setInternalMonologueEnabled(request.internalMonologueEnabled());
        if (request.initialRelationship() == null) return CharacterResponse.from(repository.save(character));
        // The relationship row is written with JDBC, so the character must reach the database first.
        var saved = repository.saveAndFlush(character);
        states.initialize(saved.getId(), request.initialRelationship());
        return CharacterResponse.from(saved);
    }

    @Transactional
    public CharacterResponse update(UUID id, CharacterRequest request) {
        if (request.initialRelationship() != null)
            throw new InvalidReferenceException("The initial relationship can only be set on creation.");
        var character = locked(id);
        if (request.expectedUpdatedAt() != null && !request.expectedUpdatedAt().equals(character.getUpdatedAt()))
            throw new CharacterConflict();
        character.update(
                request.name(),
                request.description(),
                request.avatar(),
                request.personality(),
                request.systemPrompt(),
                clock.instant().truncatedTo(ChronoUnit.MICROS));
        if (request.exampleDialogues() != null) character.setExampleDialogues(request.exampleDialogues());
        if (request.initiative() != null) character.setInitiative(request.initiative());
        if (request.expressionStyle() != null) character.setExpressionStyle(request.expressionStyle());
        if (request.responseLength() != null) character.setResponseLength(request.responseLength());
        if (request.internalMonologueEnabled() != null)
            character.setInternalMonologueEnabled(request.internalMonologueEnabled());
        return CharacterResponse.from(character);
    }

    /** Publishing does not count as an edit, so an open edit form stays valid. */
    @Transactional
    public CharacterResponse publish(UUID id) {
        var character = locked(id);
        if (character.getCopiedFromAuthor() != null)
            throw new InvalidReferenceException("A copy of a public character cannot be published.");
        character.publish(clock.instant().truncatedTo(ChronoUnit.MICROS));
        return CharacterResponse.from(character);
    }

    @Transactional
    public CharacterResponse unpublish(UUID id) {
        var character = locked(id);
        character.unpublish();
        return CharacterResponse.from(character);
    }

    @Transactional
    public void delete(UUID id) {
        // The FK detaches conversations atomically without touching their metadata or messages.
        var character = find(id);
        portraits.deletingCharacter(id);
        repository.delete(character);
    }

    private Character locked(UUID id) {
        return repository
                .findLockedByIdAndOwnerId(id, com.mortisai.security.CurrentUser.id())
                .orElseThrow(() -> new ResourceNotFoundException("Character"));
    }

    private Character find(UUID id) {
        return repository
                .findByIdAndOwnerId(id, com.mortisai.security.CurrentUser.id())
                .orElseThrow(() -> new ResourceNotFoundException("Character"));
    }
}
