package com.mortisai.character;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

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

@org.junit.jupiter.api.extension.ExtendWith(com.mortisai.security.UnitIdentity.class)
class CharacterServiceTest {
    private final CharacterRepository repository = mock(CharacterRepository.class);
    private final Instant at = Instant.parse("2026-11-13T12:00:00Z");
    private final CharacterService service = new CharacterService(
            repository,
            Clock.fixed(at, ZoneOffset.UTC),
            mock(com.mortisai.portrait.PortraitStore.class),
            mock(com.mortisai.guest.GuestUsage.class),
            mock(com.mortisai.characterstate.CharacterStateService.class));
    private final CharacterRequest request =
            new CharacterRequest(" Luna ", " Calm ", " moon ", " Kind ", " Configuration only ");

    @BeforeEach
    void saveReturnsEntity() {
        lenient().when(repository.save(any(Character.class))).thenAnswer(invocation -> invocation.getArgument(0));
    }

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
        when(repository.findByIdAndOwnerId(character.getId(), com.mortisai.security.UnitIdentity.OWNER))
                .thenReturn(Optional.of(character));
        when(repository.findAllByOwnerIdOrderByCreatedAtDescIdDesc(com.mortisai.security.UnitIdentity.OWNER))
                .thenReturn(List.of(character));
        assertThat(service.get(character.getId()).id()).isEqualTo(character.getId());
        assertThat(service.list()).hasSize(1);
    }

    @Test
    void updatePreservesIdAndCreatedAtEvenWithFixedClock() {
        var character = character();
        var id = character.getId();
        when(repository.findLockedByIdAndOwnerId(id, com.mortisai.security.UnitIdentity.OWNER))
                .thenReturn(Optional.of(character));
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
        when(repository.findByIdAndOwnerId(character.getId(), com.mortisai.security.UnitIdentity.OWNER))
                .thenReturn(Optional.of(character));
        service.delete(character.getId());
        verify(repository).delete(character);
        assertThatThrownBy(() -> service.get(UUID.randomUUID())).isInstanceOf(ResourceNotFoundException.class);
        assertThatThrownBy(() -> service.delete(UUID.randomUUID())).isInstanceOf(ResourceNotFoundException.class);
    }

    @Test
    void initiativeDefaultsToMediumAndOmittedUpdatesPreserveExistingSetting() {
        assertThat(service.create(request).initiative()).isEqualTo(InitiativeLevel.MEDIUM);
        var first = character();
        var second = character();
        when(repository.findLockedByIdAndOwnerId(first.getId(), com.mortisai.security.UnitIdentity.OWNER))
                .thenReturn(Optional.of(first));
        when(repository.findByIdAndOwnerId(second.getId(), com.mortisai.security.UnitIdentity.OWNER))
                .thenReturn(Optional.of(second));
        service.update(first.getId(), new CharacterRequest("Luna", "", null, "Quiet", "", InitiativeLevel.HIGH));
        assertThat(service.update(first.getId(), request).initiative()).isEqualTo(InitiativeLevel.HIGH);
        assertThat(service.get(second.getId()).initiative()).isEqualTo(InitiativeLevel.MEDIUM);
    }

    @Test
    void expressionDefaultsAndOmittedOrNullUpdatesPreserveAllPreferences() {
        var created = service.create(request);
        assertThat(created.expressionStyle()).isEqualTo(ExpressionStyle.DIALOGUE);
        assertThat(created.responseLength()).isEqualTo(ResponseLength.MEDIUM);
        assertThat(created.internalMonologueEnabled()).isFalse();
        var first = character();
        var second = character();
        when(repository.findLockedByIdAndOwnerId(first.getId(), com.mortisai.security.UnitIdentity.OWNER))
                .thenReturn(Optional.of(first));
        when(repository.findByIdAndOwnerId(second.getId(), com.mortisai.security.UnitIdentity.OWNER))
                .thenReturn(Optional.of(second));
        service.update(
                first.getId(),
                new CharacterRequest(
                        "Quiet",
                        "",
                        null,
                        "Reserved",
                        "Brief",
                        null,
                        ExpressionStyle.LIGHT_NOVEL,
                        ResponseLength.DETAILED,
                        true));
        var saved = service.update(first.getId(), request);
        assertThat(saved.expressionStyle()).isEqualTo(ExpressionStyle.LIGHT_NOVEL);
        assertThat(saved.responseLength()).isEqualTo(ResponseLength.DETAILED);
        assertThat(saved.internalMonologueEnabled()).isTrue();
        assertThat(service.get(second.getId()).expressionStyle()).isEqualTo(ExpressionStyle.DIALOGUE);
        assertThat(service.update(
                                first.getId(),
                                new CharacterRequest("Quiet", "", null, "Reserved", "Brief", null, null, null, false))
                        .internalMonologueEnabled())
                .isFalse();
    }

    @Test
    void examplesRoundTripInOrderAndOmittedUpdatesPreserveWhileEmptyClears() {
        var examples = List.of(new ExampleDialogue("First", "Reply one"), new ExampleDialogue("Second", "Reply two"));
        var created = service.create(new CharacterRequest("Name", "", null, "", "", null, null, null, null, examples));
        assertThat(created.exampleDialogues()).isEqualTo(examples);
        assertThat(service.create(request).exampleDialogues()).isEmpty();
        var entity = character();
        entity.setExampleDialogues(examples);
        when(repository.findLockedByIdAndOwnerId(entity.getId(), com.mortisai.security.UnitIdentity.OWNER))
                .thenReturn(Optional.of(entity));
        assertThat(service.update(entity.getId(), request).exampleDialogues()).isEqualTo(examples);
        var reversed = examples.reversed();
        assertThat(service.update(
                                entity.getId(),
                                new CharacterRequest("Name", "", null, "", "", null, null, null, null, reversed))
                        .exampleDialogues())
                .isEqualTo(reversed);
        assertThat(service.update(
                                entity.getId(),
                                new CharacterRequest("Name", "", null, "", "", null, null, null, null, List.of()))
                        .exampleDialogues())
                .isEmpty();
    }

    private Character character() {
        return new Character("Luna", "", "moon", "", "", at);
    }
}
