package com.mortisai.characterevent;

import static com.mortisai.characterevent.CharacterEvent.*;
import static com.mortisai.characterstate.CharacterState.Stage.*;
import java.util.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.*;

/** Authored pilot, available only for an explicitly configured private character instance. */
@Configuration(proxyBeanMethods=false)
@ConditionalOnProperty(name="mortis.events.first-practice.enabled",havingValue="true")
public class FirstPracticeCharacterEvent {
    public static final String ID="first-practice-together";
    public static final int VERSION=1;

    @Bean Definition firstPracticeTogether(@Value("${mortis.events.first-practice.character-id:}") String character) {
        // UUID.fromString accepts abbreviated groups; require the complete canonical UUID.
        if(!character.matches("(?i)[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}"))
            throw new IllegalArgumentException("Set mortis.events.first-practice.character-id to an explicit character UUID.");
        return definition(UUID.fromString(character));
    }
    public static Definition definition(UUID character) {
        Objects.requireNonNull(character);
        return new Definition(ID,VERSION,character,STRANGER,10,10,Set.of(),Type.RELATIONSHIP_PROGRESSION,
                Map.of("encouraged",new Outcome(1,2,ACQUAINTANCE),
                        "in-time",new Outcome(2,1,ACQUAINTANCE),
                        "easygoing",new Outcome(1,1,ACQUAINTANCE)),
                new Presentation("第一次一起练琴 / First Practice Together", """
                        一小段吉他旋律在换和弦的地方停了下来。对方低头看了看指板，重新调整手指的位置。

                        「这里总是慢半拍。单独弹还行，一接起来就赶不上。」

                        拨片在琴弦上轻轻碰了一下。对方把谱子往旁边挪了挪，留出能一起看清的位置。

                        「你现在有空吗？陪我把这几小节过一遍就好，不用从头来。」
                        """.strip(),
                        List.of(new Choice("encourage","「不急，刚才那一段已经很稳了。我们按你的速度再试一次。」","encouraged"),
                                new Choice("keep-time","「我来数拍。先慢一点，只练换和弦前后的两小节。」","in-time"),
                                new Choice("take-it-easy","「行啊。弹错了就再来一遍，今天又不是演出。」","easygoing")),
                        Map.of("encouraged","""
                                对方点点头，把速度放慢了一些。这次换和弦时还是停了停，但没有急着重来。

                                「嗯，这样能听清哪里没跟上。再试一次吧。」

                                几小节的旋律又响起来。你们开始能顺着彼此的节奏，把这一小段练完。
                                """.strip(),
                                "in-time","""
                                你轻轻数着拍子，对方跟着把那两个小节拆开练了几遍。接回旋律时，换和弦终于没有抢拍。

                                「原来是前面那一下太急了。你再帮我数一遍？」

                                谱子留在两个人都看得见的地方。练习有了一个可以一起跟上的节奏。
                                """.strip(),
                                "easygoing","""
                                「也是。」对方重新握好拨片，「那就再来。」

                                下一遍仍有一两个不太干净的音，但这次你们没有停在每个小失误上。最后一个和弦落下，对方翻回那一页。

                                「比刚才顺一点了。下次有空，还可以一起练。」
                                """.strip())));
    }
}
