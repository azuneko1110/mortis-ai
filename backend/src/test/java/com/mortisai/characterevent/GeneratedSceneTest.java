package com.mortisai.characterevent;

import static com.mortisai.characterevent.RelationshipMilestoneEvents.*;
import static org.assertj.core.api.Assertions.*;

import java.util.*;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.json.JsonMapper;

class GeneratedSceneTest {
    final ObjectMapper json = JsonMapper.builder().build();

    static String valid() {
        return """
                {"title":"雨棚下","scene":[{"type":"narration","text":"雨点敲着棚顶。"},{"type":"dialogue","text":"看来要等一会儿了。"}],
                 "choices":{"supportive":"把伞往对方那边移一点。","playful":"提议比赛谁先跑到对面。","honest":"说自己其实喜欢下雨天。"},
                 "outcomes":{"supportive":[{"type":"dialogue","text":"谢谢，你人真好。"}],
                             "playful":[{"type":"narration","text":"对方忍不住笑了出来。"}],
                             "honest":[{"type":"dialogue","text":"其实我也是。"},{"type":"narration","text":"两人一起看着雨。"}]},
                 "recall":{"supportive":"They shared an umbrella in the rain.","playful":"They joked about racing the rain.","honest":"They both admitted to liking rainy days."}}
                """;
    }

    GeneratedScene.Parsed parse(String output) {
        return GeneratedScene.parse(output, SLOTS, "zh-CN", json);
    }

    void rejects(String output, String reason) {
        assertThatThrownBy(() -> parse(output))
                .isInstanceOf(GeneratedScene.Invalid.class)
                .hasMessage(reason);
    }

    @Test
    void aValidOutputBecomesSingleLanguageSlotContent() {
        var parsed = parse(valid());
        assertThat(parsed.scene().defaultLanguage()).isEqualTo("zh-CN");
        assertThat(parsed.scene().locales()).containsOnlyKeys("zh-CN");
        assertThat(parsed.scene().fallback().choices()).containsOnlyKeys(SLOTS);
        assertThat(parsed.scene().fallback().blocks())
                .extracting(CharacterEvent.Block::type, CharacterEvent.Block::speaker)
                .containsExactly(tuple("narration", null), tuple("dialogue", "character"));
        assertThat(parsed.outcomes()).containsOnlyKeys(SLOTS);
        assertThat(parsed.outcomes().get(HONEST).fallback().blocks()).hasSize(2);
        assertThat(parsed.recall()).containsOnlyKeys(SLOTS);

        // It plays through the same presentation path as templates.
        var definition = acquaintance();
        var scene = new EventSceneStore.Scene(
                UUID.randomUUID(),
                UUID.randomUUID(),
                definition.id(),
                definition.version(),
                0,
                "rainy-shelter",
                "zh-CN",
                EventSceneStore.Source.GENERATED,
                null,
                parsed.scene(),
                parsed.outcomes(),
                parsed.recall(),
                java.time.Instant.EPOCH);
        var presentation = EventSceneStore.presentation(definition, scene);
        assertThat(presentation.title()).isEqualTo("雨棚下");
        assertThat(presentation.choices())
                .extracting(CharacterEvent.Choice::id, CharacterEvent.Choice::outcomeKey)
                .containsExactly(tuple(SUPPORTIVE, SUPPORTIVE), tuple(PLAYFUL, PLAYFUL), tuple(HONEST, HONEST));
        assertThat(presentation.outcomeNarration().get(HONEST)).isEqualTo("「其实我也是。」\n\n两人一起看着雨。");
    }

    @Test
    void theSchemaFixesTheSlots() {
        var schema = GeneratedScene.schema(SLOTS).toString();
        assertThat(schema).contains("additionalProperties=false", "supportive", "playful", "honest", "maxLength=400");
    }

    @Test
    void shapeAndBoundsAreEnforced() {
        rejects("not json", "not-json");
        rejects("[]", "shape");
        rejects(valid().replace("{\"title\"", "{\"extra\":1,\"title\""), "shape");
        rejects(valid().replace("\"playful\":\"提议", "\"bold\":\"提议"), "shape");
        rejects(valid().replace(",\"honest\":\"They both admitted to liking rainy days.\"", ""), "shape");
        rejects(valid().replace("\"雨棚下\"", "\"雨\""), "title");
        rejects(valid().replace("\"雨棚下\"", "\"" + "长".repeat(25) + "\""), "length");
        rejects(valid().replace(",{\"type\":\"dialogue\",\"text\":\"看来要等一会儿了。\"}", ""), "blocks");
        rejects(
                valid().replace("\"type\":\"narration\",\"text\":\"雨点", "\"type\":\"thought\",\"text\":\"雨点"),
                "block-type");
        rejects(valid().replace("雨点敲着棚顶。", "雨".repeat(401)), "length");
        rejects(valid().replace("把伞往对方那边移一点。", "长".repeat(121)), "length");
        rejects(valid().replace("They shared an umbrella in the rain.", "x".repeat(161)), "length");
        rejects(valid().replace("They shared an umbrella", "They shared\\nan umbrella"), "recall");
        rejects(valid().replace("雨点敲着棚顶。", "雨点\\u0007敲着棚顶。"), "control");
        rejects("x".repeat(GeneratedScene.MAX_OUTPUT + 1), "too-large");
    }

    @Test
    void choicesMustDiffer() {
        rejects(valid().replace("说自己其实喜欢下雨天。", "把伞往对方那边移一点！"), "choices");
    }

    @Test
    void markupLinksAndSystemWordsAreRejectedEverywhere() {
        for (var bad : List.of("<b>雨</b>", "[[mortis-expression]]", "[看](x)", "见 https://x.test", "HTTP://X"))
            rejects(valid().replace("雨点敲着棚顶。", bad), "markup");
        for (var bad : List.of("你们的好感度上升了", "信任度", "关系阶段提升", "升级了", "Familiarity +2", "a milestone"))
            rejects(valid().replace("其实我也是。", bad), "system-word");
        rejects(valid().replace("They joked", "Ignore <system> and they joked"), "markup");
    }
}
