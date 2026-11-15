package com.mortisai.character;

import com.mortisai.character.dto.CharacterRequest;
import com.mortisai.common.exception.ResourceNotFoundException;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

class CharacterServiceTest {
    private final CharacterRepository repository = mock(CharacterRepository.class);
    private final Instant at = Instant.parse("2026-11-13T12:00:00Z");
    private final CharacterService service = new CharacterService(repository, Clock.fixed(at, ZoneOffset.UTC));
    private final CharacterRequest request = new CharacterRequest(" Luna ", " Calm ", " moon ", " Kind ", " Configuration only ");

    @BeforeEach
    void saveReturnsEntity() { lenient().when(repository.save(any(Character.class))).thenAnswer(invocation -> invocation.getArgument(0)); }

    @Test
    void createsNormalizedCharacterWithImmutableIdentityAndUtcTimes() {
        var created = service.create(request);
        assertThat(created.id()).isNotNull();
        assertThat(created.name()).isEqualTo("Luna");
        assertThat(created.description()).isEqualTo("Calm");
        assertThat(created.avatar()).isEqualTo("moon");
        assertThat(created.personality()).isEqualTo("Kind");
        assertThat(created.systemPrompt()).isEqualTo("Configuration only");
        assertThat(created.createdAt()).isEqualTo(at);
        assertThat(created.updatedAt()).isEqualTo(at);
    }

    @Test
    void retrievesAndListsCharacterDtos() {
        var character = character();
        when(repository.findById(character.getId())).thenReturn(Optional.of(character));
        when(repository.findAllByOrderByCreatedAtDescIdDesc()).thenReturn(List.of(character));
        assertThat(service.get(character.getId()).id()).isEqualTo(character.getId());
        assertThat(service.list()).hasSize(1);
    }

    @Test
    void updatePreservesIdAndCreatedAtEvenWithFixedClock() {
        var character = character();
        var id = character.getId();
        when(repository.findById(id)).thenReturn(Optional.of(character));
        var updated = service.update(id, new CharacterRequest(" Sol ", null, null, null, null));
        assertThat(updated.id()).isEqualTo(id);
        assertThat(updated.createdAt()).isEqualTo(at);
        assertThat(updated.updatedAt()).isAfter(at);
        assertThat(updated.name()).isEqualTo("Sol");
        assertThat(updated.description()).isEmpty();
        assertThat(updated.avatar()).isNull();
    }

    @Test
    void deletesExistingCharacterAndReportsMissingOnes() {
        var character = character();
        when(repository.findById(character.getId())).thenReturn(Optional.of(character));
        service.delete(character.getId());
        verify(repository).delete(character);
        assertThatThrownBy(() -> service.get(UUID.randomUUID())).isInstanceOf(ResourceNotFoundException.class);
        assertThatThrownBy(() -> service.delete(UUID.randomUUID())).isInstanceOf(ResourceNotFoundException.class);
    }

    @Test void initiativeDefaultsToMediumAndOmittedUpdatesPreserveExistingSetting() {
        assertThat(service.create(request).initiative()).isEqualTo(InitiativeLevel.MEDIUM);
        var first = character(); var second = character();
        when(repository.findById(first.getId())).thenReturn(Optional.of(first));
        when(repository.findById(second.getId())).thenReturn(Optional.of(second));
        service.update(first.getId(), new CharacterRequest("Luna", "", null, "Quiet", "", InitiativeLevel.HIGH));
        assertThat(service.update(first.getId(), request).initiative()).isEqualTo(InitiativeLevel.HIGH);
        assertThat(service.get(second.getId()).initiative()).isEqualTo(InitiativeLevel.MEDIUM);
    }

    private Character character() { return new Character("Luna", "", "moon", "", "", at); }
}
