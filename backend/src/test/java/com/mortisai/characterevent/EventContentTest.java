package com.mortisai.characterevent;

import static com.mortisai.characterevent.CharacterEvent.*;
import static org.assertj.core.api.Assertions.*;

import java.util.*;
import org.junit.jupiter.api.Test;

class EventContentTest {
    @Test
    void typedBlocksPreserveOrderLineBreaksAndLiteralMarkup() {
        var blocks = new ArrayList<>(List.of(
                Block.narration("第一行\n\n第二行"), Block.dialogue("<script>alert(1)</script>"), Block.narration("End")));
        var value = new LocalizedContent("Title", blocks, Map.of());
        blocks.clear();
        assertThat(value.blocks()).extracting(Block::type).containsExactly("narration", "dialogue", "narration");
        assertThat(value.blocks().getFirst().text()).isEqualTo("第一行\n\n第二行");
        assertThat(value.blocks().get(1).text()).isEqualTo("<script>alert(1)</script>");
        assertThatThrownBy(() -> value.blocks().clear()).isInstanceOf(UnsupportedOperationException.class);
    }

    @Test
    void malformedTypesSpeakersBoundsAndLanguagesAreRejected() {
        for (String type : List.of("html", "script", "NARRATION", ""))
            assertThatThrownBy(() -> new Block(type, null, "text")).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new Block("dialogue", null, "text")).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new Block("dialogue", "player", "text")).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new Block("narration", "character", "text"))
                .isInstanceOf(IllegalArgumentException.class);
        for (String text : List.of(" ", "a\0b", "x".repeat(4001)))
            assertThatThrownBy(() -> Block.narration(text)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new LocalizedContent("Title", List.of(), Map.of()))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new LocalizedContent("Title", Collections.nCopies(33, Block.narration("x")), Map.of()))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new LocalizedContent(
                        "Title", Collections.nCopies(3, Block.narration("x".repeat(4000))), Map.of()))
                .isInstanceOf(IllegalArgumentException.class);
        var locale = new LocalizedContent("Title", List.of(Block.narration("text")), Map.of());
        assertThatThrownBy(() -> new Content("zh-CN", Map.of("en", locale)))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new Content("fr", Map.of("fr", locale))).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new Presentation(
                        "Title",
                        "Legacy",
                        List.of(new Choice("one", "One", "done")),
                        Map.of(),
                        new Content("en", Map.of("en", locale)),
                        Map.of()))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void versionArchiveListsLatestButRetainsTheExactOldScopeAndDefinition() {
        UUID character = UUID.randomUUID();
        var old = FirstPracticeCharacterEvent.definition(character);
        var latest = FirstPracticeCharacterEvent.structuredDefinition(character);
        var registry = new CharacterEventRegistry(List.of(latest, old));
        assertThat(registry.forCharacter(character)).containsExactly(latest);
        assertThat(registry.forVersion(character, old.id(), 1)).isSameAs(old);
        assertThat(registry.forCharacter(UUID.randomUUID())).isEmpty();
        assertThatThrownBy(() -> new CharacterEventRegistry(List.of(old, old)))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new CharacterEventRegistry(
                        List.of(old, FirstPracticeCharacterEvent.structuredDefinition(UUID.randomUUID()))))
                .isInstanceOf(IllegalArgumentException.class);
        assertThat(latest.outcomes()).isEqualTo(old.outcomes());
        assertThat(latest.presentation().choices()).isEqualTo(old.presentation().choices());
        assertThat(latest.presentation().sceneContent().defaultLanguage()).isEqualTo("zh-CN");
        assertThat(latest.presentation().sceneContent().locales()).containsOnlyKeys("en", "zh-CN");
        for (var locale : latest.presentation().sceneContent().locales().values())
            assertThat(locale.choices().keySet()).containsExactlyInAnyOrder("encourage", "keep-time", "take-it-easy");
        for (var outcome : latest.presentation().outcomeContent().values())
            assertThat(outcome.locales()).containsOnlyKeys("en", "zh-CN");
    }
}
