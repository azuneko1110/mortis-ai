package com.mortisai.characterevent;

import static com.mortisai.characterevent.CharacterEvent.*;
import static com.mortisai.characterstate.CharacterState.Stage.*;

import java.util.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.*;

/** Authored pilot, available only for an explicitly configured private character instance. */
@Configuration(proxyBeanMethods = false)
@ConditionalOnProperty(name = "mortis.events.first-practice.enabled", havingValue = "true")
public class FirstPracticeCharacterEvent {
    public static final String ID = "first-practice-together";
    public static final int VERSION = 4;
    public static final int INVITATION_VERSION = 3;
    public static final int STRUCTURED_VERSION = 2;
    public static final int LEGACY_VERSION = 1;

    @Bean
    Definition firstPracticeTogether(@Value("${mortis.events.first-practice.character-id:}") String character) {
        // UUID.fromString accepts abbreviated groups; require the complete canonical UUID.
        if (!character.matches("(?i)[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}"))
            throw new IllegalArgumentException(
                    "Set mortis.events.first-practice.character-id to an explicit character UUID.");
        return balancedDefinition(UUID.fromString(character));
    }

    @Bean
    Definition firstPracticeLegacy(@Value("${mortis.events.first-practice.character-id:}") String character) {
        return definition(firstPracticeTogether(character).characterId());
    }

    @Bean
    Definition firstPracticeStructured(@Value("${mortis.events.first-practice.character-id:}") String character) {
        return structuredDefinition(firstPracticeTogether(character).characterId());
    }

    @Bean
    Definition firstPracticeInvitationArchive(
            @Value("${mortis.events.first-practice.character-id:}") String character) {
        return invitingDefinition(firstPracticeTogether(character).characterId());
    }
    /** New attempts share authoritative promotion minimums; historical definitions stay immutable. */
    public static Definition balancedDefinition(UUID character) {
        var previous = invitingDefinition(character);
        var minimum = com.mortisai.characterstate.CharacterState.promotionMinimum(ACQUAINTANCE);
        return new Definition(
                ID,
                VERSION,
                character,
                previous.requiredStage(),
                minimum.familiarity(),
                minimum.trust(),
                previous.prerequisites(),
                previous.type(),
                previous.outcomes(),
                previous.presentation(),
                previous.invitation());
    }

    public static Definition invitingDefinition(UUID character) {
        var previous = structuredDefinition(character);
        var content = bilingual(
                List.of(Block.narration("对方把吉他靠在身边，指尖轻轻点了点谱子的边角。"), Block.dialogue("刚才说到练琴……要不要一起试试那几个小节？不方便的话，下次也行。")),
                Map.of(),
                List.of(
                        Block.narration("They rest the guitar beside them and tap the edge of the sheet music."),
                        Block.dialogue(
                                "Since we were talking about practice, would you like to try those few bars together? Another time is fine too.")),
                Map.of());
        var trigger = new EventInvitationPolicy.Trigger(
                Set.of("guitar", "吉他"),
                Set.of(
                        "practice",
                        "practise",
                        "practicing",
                        "practising",
                        "play",
                        "playing",
                        "rhythm",
                        "chord",
                        "练琴",
                        "练习",
                        "节奏",
                        "一起弹",
                        "一起练"),
                12);
        return new Definition(
                ID,
                INVITATION_VERSION,
                character,
                previous.requiredStage(),
                previous.minimumFamiliarity(),
                previous.minimumTrust(),
                previous.prerequisites(),
                previous.type(),
                previous.outcomes(),
                previous.presentation(),
                new Invitation(content, trigger));
    }
    /** Retained version 1 authoring, including exact historical plain text. */
    public static Definition definition(UUID character) {
        Objects.requireNonNull(character);
        return new Definition(
                ID,
                LEGACY_VERSION,
                character,
                STRANGER,
                10,
                10,
                Set.of(),
                Type.RELATIONSHIP_PROGRESSION,
                Map.of(
                        "encouraged",
                        new Outcome(1, 2, ACQUAINTANCE),
                        "in-time",
                        new Outcome(2, 1, ACQUAINTANCE),
                        "easygoing",
                        new Outcome(1, 1, ACQUAINTANCE)),
                new Presentation(
                        "第一次一起练琴 / First Practice Together",
                        """
                        一小段吉他旋律在换和弦的地方停了下来。对方低头看了看指板，重新调整手指的位置。

                        「这里总是慢半拍。单独弹还行，一接起来就赶不上。」

                        拨片在琴弦上轻轻碰了一下。对方把谱子往旁边挪了挪，留出能一起看清的位置。

                        「你现在有空吗？陪我把这几小节过一遍就好，不用从头来。」
                        """.strip(),
                        List.of(
                                new Choice("encourage", "「不急，刚才那一段已经很稳了。我们按你的速度再试一次。」", "encouraged"),
                                new Choice("keep-time", "「我来数拍。先慢一点，只练换和弦前后的两小节。」", "in-time"),
                                new Choice("take-it-easy", "「行啊。弹错了就再来一遍，今天又不是演出。」", "easygoing")),
                        Map.of("encouraged", """
                                对方点点头，把速度放慢了一些。这次换和弦时还是停了停，但没有急着重来。

                                「嗯，这样能听清哪里没跟上。再试一次吧。」

                                几小节的旋律又响起来。你们开始能顺着彼此的节奏，把这一小段练完。
                                """.strip(), "in-time", """
                                你轻轻数着拍子，对方跟着把那两个小节拆开练了几遍。接回旋律时，换和弦终于没有抢拍。

                                「原来是前面那一下太急了。你再帮我数一遍？」

                                谱子留在两个人都看得见的地方。练习有了一个可以一起跟上的节奏。
                                """.strip(), "easygoing", """
                                「也是。」对方重新握好拨片，「那就再来。」

                                下一遍仍有一两个不太干净的音，但这次你们没有停在每个小失误上。最后一个和弦落下，对方翻回那一页。

                                「比刚才顺一点了。下次有空，还可以一起练。」
                                """.strip())));
    }

    public static Definition structuredDefinition(UUID character) {
        var legacy = definition(character);
        var zh = legacy.presentation().choices().stream()
                .collect(java.util.stream.Collectors.toMap(Choice::id, Choice::text));
        var en = Map.of(
                "encourage",
                "No rush. That last section sounded steady. Let's try again at your pace.",
                "keep-time",
                "I'll count the beat. Let's slow down and practise the two bars around that chord change.",
                "take-it-easy",
                "Sure. If we miss a note, we'll try again. It's not a performance today.");
        var scene = bilingual(
                List.of(
                        Block.narration("一小段吉他旋律在换和弦的地方停了下来。对方低头看了看指板，重新调整手指的位置。"),
                        Block.dialogue("这里总是慢半拍。单独弹还行，一接起来就赶不上。"),
                        Block.narration("拨片在琴弦上轻轻碰了一下。对方把谱子往旁边挪了挪，留出能一起看清的位置。"),
                        Block.dialogue("你现在有空吗？陪我把这几小节过一遍就好，不用从头来。")),
                zh,
                List.of(
                        Block.narration(
                                "A short guitar melody stops at a chord change. Your companion looks down at the fretboard and adjusts their fingers."),
                        Block.dialogue(
                                "I'm always half a beat late here. It's fine on its own, but I can't keep up when I put it together."),
                        Block.narration(
                                "The pick brushes the strings. They shift the sheet music so you can both see it."),
                        Block.dialogue(
                                "Do you have a moment? Could you go through these few bars with me? We don't have to start from the beginning.")),
                en);
        var outcomes = Map.of(
                "encouraged",
                        bilingual(
                                List.of(
                                        Block.narration("对方点点头，把速度放慢了一些。这次换和弦时还是停了停，但没有急着重来。"),
                                        Block.dialogue("嗯，这样能听清哪里没跟上。再试一次吧。"),
                                        Block.narration("几小节的旋律又响起来。你们开始能顺着彼此的节奏，把这一小段练完。")),
                                Map.of(),
                                List.of(
                                        Block.narration(
                                                "They nod and slow down. There's still a pause at the chord change, but they don't rush to restart."),
                                        Block.dialogue(
                                                "Yes, now I can hear where I'm falling behind. Let's try once more."),
                                        Block.narration(
                                                "The melody begins again. You're starting to find a shared rhythm through this short passage.")),
                                Map.of()),
                "in-time",
                        bilingual(
                                List.of(
                                        Block.narration("你轻轻数着拍子，对方跟着把那两个小节拆开练了几遍。接回旋律时，换和弦终于没有抢拍。"),
                                        Block.dialogue("原来是前面那一下太急了。你再帮我数一遍？"),
                                        Block.narration("谱子留在两个人都看得见的地方。练习有了一个可以一起跟上的节奏。")),
                                Map.of(),
                                List.of(
                                        Block.narration(
                                                "You count softly while they practise the two bars in isolation. Back in the melody, the chord change finally lands on the beat."),
                                        Block.dialogue(
                                                "I was rushing the note just before it. Could you count me in again?"),
                                        Block.narration(
                                                "The sheet music stays where you can both see it. The practice has a rhythm you can follow together.")),
                                Map.of()),
                "easygoing",
                        bilingual(
                                List.of(
                                        Block.dialogue("也是。那就再来。"),
                                        Block.narration("对方重新握好拨片。下一遍仍有一两个不太干净的音，但这次你们没有停在每个小失误上。最后一个和弦落下，对方翻回那一页。"),
                                        Block.dialogue("比刚才顺一点了。下次有空，还可以一起练。")),
                                Map.of(),
                                List.of(
                                        Block.dialogue("Fair point. Let's go again."),
                                        Block.narration(
                                                "They adjust their grip on the pick. A note or two still sounds rough, but neither of you stops at every small mistake. As the last chord fades, they turn back to the same page."),
                                        Block.dialogue(
                                                "That was a little smoother. We could practise together again when there's time.")),
                                Map.of()));
        return new Definition(
                ID,
                STRUCTURED_VERSION,
                character,
                legacy.requiredStage(),
                legacy.minimumFamiliarity(),
                legacy.minimumTrust(),
                legacy.prerequisites(),
                legacy.type(),
                legacy.outcomes(),
                new Presentation(
                        scene.fallback().title(),
                        legacy.presentation().introduction(),
                        legacy.presentation().choices(),
                        legacy.presentation().outcomeNarration(),
                        scene,
                        outcomes));
    }

    private static Content bilingual(
            List<Block> zh, Map<String, String> zhChoices, List<Block> en, Map<String, String> enChoices) {
        return new Content(
                "zh-CN",
                Map.of(
                        "zh-CN",
                        new LocalizedContent("第一次一起练琴", zh, zhChoices),
                        "en",
                        new LocalizedContent("First Practice Together", en, enChoices)));
    }
}
