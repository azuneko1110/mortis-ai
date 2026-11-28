package com.mortisai.portrait;

import static com.mortisai.characterstate.CharacterState.*;
import static com.mortisai.portrait.Portraits.*;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import com.mortisai.characterstate.CharacterStateService;
import java.time.Instant;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import org.springframework.mock.web.MockMultipartFile;

class PortraitServiceTest {
    final PortraitStore store = mock(PortraitStore.class);
    final PortraitStorage storage = mock(PortraitStorage.class);
    final PortraitImages images = mock(PortraitImages.class);
    final CharacterStateService states = mock(CharacterStateService.class);
    final UUID c = UUID.randomUUID();
    final PortraitService service = new PortraitService(store, storage, images, states);

    ObjectRow row(String expression) {
        return new ObjectRow(
                new Metadata(
                        UUID.randomUUID(),
                        c,
                        expression,
                        "portrait",
                        "image/png",
                        4,
                        1,
                        1,
                        Instant.EPOCH,
                        Instant.EPOCH),
                UUID.randomUUID().toString());
    }

    @Test
    void disabledVariantsNeverReadEmotionAndUseOnlyDefault() {
        var defaultRow = row("DEFAULT");
        when(store.list(c)).thenReturn(List.of(defaultRow, row("HAPPY")));
        when(storage.exists(anyString())).thenReturn(true);
        assertThat(service.view(c).selectedExpression()).isEqualTo("DEFAULT");
        verifyNoInteractions(states);
    }

    @ParameterizedTest
    @EnumSource(Mood.class)
    void enabledSelectionReusesEveryExistingMoodAndFallsBack(Mood mood) {
        var defaultRow = row("DEFAULT");
        var variant = row(mood.name());
        when(store.enabled(c)).thenReturn(true);
        when(store.list(c)).thenReturn(List.of(defaultRow, variant));
        when(storage.exists(anyString())).thenReturn(true);
        when(states.get(c))
                .thenReturn(new com.mortisai.characterstate.CharacterState.View(
                        c,
                        new Relationship(0, 0, Stage.STRANGER, Instant.EPOCH, 0),
                        new Emotion(mood, mood == Mood.NEUTRAL ? 0 : 10, Instant.EPOCH, 0),
                        new com.mortisai.characterstate.CharacterState.Settings(Mode.MANUAL, 0)));
        assertThat(service.view(c).selectedExpression()).isEqualTo(mood.name());
        when(storage.exists(variant.storageKey())).thenReturn(false);
        assertThat(service.view(c).selectedExpression()).isEqualTo("DEFAULT");
        when(storage.exists(defaultRow.storageKey())).thenReturn(false);
        assertThat(service.view(c).selectedExpression()).isNull();
    }

    @Test
    void failedMetadataOrStorageRetainsCleanupReservationAndDoesNotDeleteOldObjects() {
        var file = new MockMultipartFile("file", "../private.png", "text/html", new byte[] {1});
        when(images.validate(file)).thenReturn(new Image(new byte[] {2}, 1, 1, null));
        when(store.replace(eq(c), eq("DEFAULT"), anyString(), eq("private.png"), any()))
                .thenThrow(new IllegalStateException("Database unavailable"));
        assertThatThrownBy(() -> service.upload(c, "DEFAULT", file)).isInstanceOf(IllegalStateException.class);
        verify(store).reserve(eq(c), anyString());
        verify(store).failed(anyString());
        verify(storage, never()).delete(anyString());
        reset(store);
        doThrow(new PortraitStorageException()).when(storage).write(anyString(), any());
        assertThatThrownBy(() -> service.upload(c, "HAPPY", file)).isInstanceOf(PortraitStorageException.class);
        verify(store).failed(anyString());
    }

    @Test
    void revalidationChecksOwnerAndFilesBeforeReturningWithoutReadingPixels() {
        var row = row("DEFAULT");
        String key = row.storageKey();
        when(store.find(c, "DEFAULT")).thenReturn(row);
        when(storage.size(key, false)).thenReturn(4);
        when(storage.size(key, true)).thenReturn(3);
        String etag = "\"" + row.metadata().id() + "-avatar\"";
        assertThat(service.content(c, "DEFAULT", true, etag).bytes()).isNull();
        verify(storage, never()).read(anyString(), anyInt(), anyBoolean());

        // A restored legacy portrait without a sidecar returns the full image with its own validator.
        when(storage.size(key, true)).thenReturn(-1);
        when(storage.read(key, 4, false)).thenReturn(new byte[] {1, 2, 3, 4});
        var legacy = service.content(c, "DEFAULT", true, etag);
        assertThat(legacy.etag()).isEqualTo("\"" + row.metadata().id() + "\"");
        assertThat(legacy.bytes()).hasSize(4);
        when(storage.size(key, false)).thenReturn(-1);
        assertThatThrownBy(() -> service.content(c, "DEFAULT", true, legacy.etag()))
                .isInstanceOf(com.mortisai.common.exception.ResourceNotFoundException.class);

        clearInvocations(storage);
        when(store.find(c, "DEFAULT"))
                .thenThrow(new com.mortisai.common.exception.ResourceNotFoundException("Character"));
        assertThatThrownBy(() -> service.content(c, "DEFAULT", true, etag))
                .isInstanceOf(com.mortisai.common.exception.ResourceNotFoundException.class);
        verifyNoInteractions(storage);
    }

    @Test
    void bothFilesAreWrittenUnderTheSameReservationBeforeReplacingMetadata() {
        var file = new MockMultipartFile("file", "test.png", "image/png", new byte[] {1});
        var image = new Image(new byte[] {1, 2, 3}, 512, 512, new byte[] {4});
        when(images.validate(file)).thenReturn(image);
        service.upload(c, "DEFAULT", file);
        var order = inOrder(store, storage);
        var key = org.mockito.ArgumentCaptor.forClass(String.class);
        order.verify(store).reserve(eq(c), key.capture());
        order.verify(storage).write(key.getValue(), image.bytes());
        order.verify(storage).writeAvatar(key.getValue(), image.avatar());
        order.verify(store).replace(c, "DEFAULT", key.getValue(), "test.png", image);
    }

    @Test
    void slotsDeriveFromMoodAndOriginalNamesCannotBecomePaths() {
        assertThat(PortraitService.filename("a".repeat(119) + "\uD83C\uDF19.png"))
                .isEqualTo("a".repeat(119) + "\uD83C\uDF19");
        assertThat(slots()).contains("DEFAULT", "NEUTRAL").hasSize(Mood.values().length + 1);
        assertThatThrownBy(() -> slot("../../private")).isInstanceOf(RuntimeException.class);
        assertThat(PortraitService.filename("C:\\private\\avatar.png")).isEqualTo("avatar.png");
        assertThat(PortraitService.filename("../../portrait.png\n")).isEqualTo("portrait.png");
    }
}
