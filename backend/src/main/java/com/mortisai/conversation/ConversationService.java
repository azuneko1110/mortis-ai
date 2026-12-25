package com.mortisai.conversation;

import com.mortisai.character.CharacterRepository;
import com.mortisai.common.exception.InvalidReferenceException;
import com.mortisai.common.exception.ResourceNotFoundException;
import com.mortisai.conversation.dto.ConversationResponse;
import com.mortisai.conversation.dto.CreateConversationRequest;
import com.mortisai.conversation.dto.UpdateConversationRequest;
import java.time.Clock;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@Transactional(readOnly = true)
public class ConversationService {
    private final ConversationRepository repository;
    private final CharacterRepository characters;
    private final Clock clock;
    private final com.mortisai.chatimage.ChatImageStore images;
    private final com.mortisai.guest.GuestUsage guests;

    public ConversationService(
            ConversationRepository repository,
            CharacterRepository characters,
            Clock clock,
            com.mortisai.chatimage.ChatImageStore images,
            com.mortisai.guest.GuestUsage guests) {
        this.guests = guests;
        this.repository = repository;
        this.characters = characters;
        this.clock = clock;
        this.images = images;
    }

    public List<ConversationResponse> list() {
        return repository.findAllByOwnerIdOrderByUpdatedAtDescIdDesc(com.mortisai.security.CurrentUser.id()).stream()
                .map(ConversationResponse::from)
                .toList();
    }

    public ConversationResponse get(UUID id) {
        return ConversationResponse.from(repository
                .findByIdAndOwnerId(id, com.mortisai.security.CurrentUser.id())
                .orElseThrow(() -> new ResourceNotFoundException("Conversation")));
    }

    @Transactional
    public ConversationResponse create(CreateConversationRequest request) {
        guests.requireConversationRoom();
        if (request.characterId() != null
                && !characters.existsByIdAndOwnerId(request.characterId(), com.mortisai.security.CurrentUser.id())) {
            throw new InvalidReferenceException("characterId must reference an existing character.");
        }
        return ConversationResponse.from(repository.save(new Conversation(
                com.mortisai.security.CurrentUser.id(),
                request.title(),
                request.characterId(),
                clock.instant().truncatedTo(ChronoUnit.MICROS))));
    }

    @Transactional
    public ConversationResponse update(UUID id, UpdateConversationRequest request) {
        var conversation = findLocked(id);
        conversation.rename(request.title());
        return ConversationResponse.from(conversation);
    }

    @Transactional
    public void delete(UUID id) {
        var conversation = findLocked(id);
        // Queue image files first; PostgreSQL cascades the messages and image rows in this transaction.
        images.deletingConversation(id);
        repository.delete(conversation);
    }

    private Conversation findLocked(UUID id) {
        return repository
                .findLockedByIdAndOwnerId(id, com.mortisai.security.CurrentUser.id())
                .orElseThrow(() -> new ResourceNotFoundException("Conversation"));
    }
}
