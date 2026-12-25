package com.mortisai.conversation;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

import com.mortisai.character.CharacterRepository;
import com.mortisai.common.exception.InvalidReferenceException;
import com.mortisai.common.exception.ResourceNotFoundException;
import com.mortisai.conversation.dto.CreateConversationRequest;
import com.mortisai.conversation.dto.UpdateConversationRequest;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.Test;

@org.junit.jupiter.api.extension.ExtendWith(com.mortisai.security.UnitIdentity.class)
class ConversationServiceTest {
    private final ConversationRepository repository = mock(ConversationRepository.class);
    private final CharacterRepository characters = mock(CharacterRepository.class);
    private final Instant at = Instant.parse("2026-11-13T12:00:00Z");
    private final com.mortisai.chatimage.ChatImageStore images = mock(com.mortisai.chatimage.ChatImageStore.class);
    private final ConversationService service = new ConversationService(
            repository, characters, Clock.fixed(at, ZoneOffset.UTC), images, mock(com.mortisai.guest.GuestUsage.class));

    @Test
    void createsGenericConversationWithoutLookingUpCharacters() {
        when(repository.save(any(Conversation.class))).thenAnswer(invocation -> invocation.getArgument(0));
        var created = service.create(new CreateConversationRequest(" Generic ", null));
        assertThat(created.title()).isEqualTo("Generic");
        assertThat(created.characterId()).isNull();
        assertThat(created.createdAt()).isEqualTo(at);
        verifyNoInteractions(characters);
    }

    @Test
    void createsAssociatedConversationAndRejectsInvalidReferences() {
        var characterId = UUID.randomUUID();
        when(characters.existsByIdAndOwnerId(characterId, com.mortisai.security.UnitIdentity.OWNER))
                .thenReturn(true);
        when(repository.save(any(Conversation.class))).thenAnswer(invocation -> invocation.getArgument(0));
        var created = service.create(new CreateConversationRequest("Luna", characterId));
        assertThat(created.characterId()).isEqualTo(characterId);
        assertThatThrownBy(() -> service.create(new CreateConversationRequest("Missing", UUID.randomUUID())))
                .isInstanceOf(InvalidReferenceException.class);
    }

    @Test
    void renamePreservesAssociationAndTimestamps() {
        var characterId = UUID.randomUUID();
        var conversation = new Conversation("Old", characterId, at);
        when(repository.findLockedByIdAndOwnerId(conversation.getId(), com.mortisai.security.UnitIdentity.OWNER))
                .thenReturn(Optional.of(conversation));
        var updated = service.update(conversation.getId(), new UpdateConversationRequest(" New title "));
        assertThat(updated.id()).isEqualTo(conversation.getId());
        assertThat(updated.title()).isEqualTo("New title");
        assertThat(updated.characterId()).isEqualTo(characterId);
        assertThat(updated.createdAt()).isEqualTo(at);
        assertThat(updated.updatedAt()).isEqualTo(at);
    }

    @Test
    void listUsesStableRepositoryOrderingAndGetReturnsDto() {
        var conversation = new Conversation("Chat", null, at);
        when(repository.findAllByOwnerIdOrderByUpdatedAtDescIdDesc(com.mortisai.security.UnitIdentity.OWNER))
                .thenReturn(List.of(conversation));
        when(repository.findByIdAndOwnerId(conversation.getId(), com.mortisai.security.UnitIdentity.OWNER))
                .thenReturn(Optional.of(conversation));
        assertThat(service.list()).extracting(item -> item.id()).containsExactly(conversation.getId());
        assertThat(service.get(conversation.getId()).title()).isEqualTo("Chat");
    }

    @Test
    void deleteLocksTheParentAndMissingConversationIs404() {
        var conversation = new Conversation("Chat", null, at);
        when(repository.findLockedByIdAndOwnerId(conversation.getId(), com.mortisai.security.UnitIdentity.OWNER))
                .thenReturn(Optional.of(conversation));
        service.delete(conversation.getId());
        verify(repository).delete(conversation);
        assertThatThrownBy(() -> service.get(UUID.randomUUID())).isInstanceOf(ResourceNotFoundException.class);
        assertThatThrownBy(() -> service.delete(UUID.randomUUID())).isInstanceOf(ResourceNotFoundException.class);
    }
}
