package com.mortisai.characterevent;

import static com.mortisai.characterevent.CharacterEvent.*;
import static com.mortisai.characterstate.CharacterState.Stage.*;

import com.mortisai.characterstate.CharacterState;
import com.mortisai.characterstate.CharacterState.Stage;
import java.util.*;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.*;

/**
 * Generic stage milestones for every owned character, including user-created ones. Text never assumes a
 * character's hobbies, appearance or gender. A character-scoped progression event for the same stage replaces
 * the generic milestone for that character (see {@link CharacterEventRegistry#forCharacter}).
 */
@Configuration(proxyBeanMethods = false)
@ConditionalOnProperty(name = "mortis.events.milestones.enabled", havingValue = "true")
public class RelationshipMilestoneEvents {
    public static final String ACQUAINTANCE_ID = "milestone-acquaintance";
    public static final String FAMILIAR_ID = "milestone-familiar";
    public static final String CLOSE_ID = "milestone-close";
    public static final int VERSION = 1;

    /** Fixed recall facts per (event, choice, outcome); never interpolated from stored text. */
    public static final Map<String, Map<String, String>> SUMMARIES = Map.of(
            ACQUAINTANCE_ID,
            Map.of(
                    "linger",
                    "After one of their first longer conversations, the player suggested staying a little longer instead of saying goodbye.",
                    "next-time",
                    "After one of their first longer conversations, the player said they would like to talk again next time.",
                    "ask-back",
                    "After one of their first longer conversations, the player asked the character a question about themselves in return."),
            FAMILIAR_ID,
            Map.of(
                    "listen",
                    "When the character shared a small everyday worry, the player listened without rushing to fix it.",
                    "share-own",
                    "When the character shared a small everyday worry, the player shared a similar experience of their own.",
                    "lighten",
                    "When the character shared a small everyday worry, the player gently lightened the mood together with them."),
            CLOSE_ID,
            Map.of(
                    "stay",
                    "When the character admitted something they rarely tell anyone, the player stayed and simply kept them company.",
                    "thank",
                    "When the character admitted something they rarely tell anyone, the player thanked them for trusting them with it.",
                    "honest",
                    "When the character admitted something they rarely tell anyone, the player answered with an honest feeling of their own."));

    @Bean
    Definition milestoneAcquaintance() {
        return acquaintance();
    }

    @Bean
    Definition milestoneFamiliar() {
        return familiar();
    }

    @Bean
    Definition milestoneClose() {
        return close();
    }

    public static Definition acquaintance() {
        return milestone(
                ACQUAINTANCE_ID,
                STRANGER,
                ACQUAINTANCE,
                new Scene(
                        "聊着聊着",
                        "Talking a While Longer",
                        List.of(
                                Block.narration("不知不觉已经聊了好一阵。对方停下来，像是才意识到时间过去了多久。"),
                                Block.dialogue("……原来已经说了这么多。平时我不太会跟刚认识的人聊这么久。"),
                                Block.narration("对方的语气比一开始放松了一些，似乎在等你接下来怎么说。")),
                        List.of(
                                Block.narration(
                                        "You've been talking for quite a while. They pause, as if only now noticing how much time has passed."),
                                Block.dialogue(
                                        "...We've talked a lot already. I don't usually talk this long with someone I've just met."),
                                Block.narration(
                                        "Their tone is more relaxed than at the start. They seem to be waiting to hear what you'll say.")),
                        List.of(
                                new Line(
                                        "linger",
                                        "「那就再多聊一会儿吧，我还不想走。」",
                                        "Then let's talk a little longer. I'm not ready to go yet.",
                                        2,
                                        1),
                                new Line(
                                        "next-time",
                                        "「跟你聊天挺开心的，下次还想再聊。」",
                                        "I've enjoyed this. I'd like to talk again next time.",
                                        1,
                                        2),
                                new Line(
                                        "ask-back",
                                        "「一直是我在说，换我问问你吧——你呢？」",
                                        "I've been doing most of the talking. Let me ask you something for a change.",
                                        2,
                                        2))),
                Map.of(
                        "linger",
                        outcome(
                                List.of(Block.dialogue("嗯……好啊。"), Block.narration("对方往后靠了靠，话题又自然地接了下去。比起刚才，这次少了几分客气。")),
                                List.of(
                                        Block.dialogue("Mm... all right."),
                                        Block.narration(
                                                "They settle back and the conversation picks up again, a little less formal than before."))),
                        "next-time",
                        outcome(
                                List.of(Block.narration("对方愣了一下，然后笑了。"), Block.dialogue("好，那就说定了。下次见。")),
                                List.of(
                                        Block.narration("They blink, then smile."),
                                        Block.dialogue("Okay, it's a deal. See you next time."))),
                        "ask-back",
                        outcome(
                                List.of(Block.dialogue("问我？……好吧，你想知道什么？"), Block.narration("对方想了想，说起了一件平时很少主动提起的小事。")),
                                List.of(
                                        Block.dialogue("Me? ...All right, what do you want to know?"),
                                        Block.narration(
                                                "They think for a moment, then start telling you about something small they rarely bring up.")))));
    }

    public static Definition familiar() {
        return milestone(
                FAMILIAR_ID,
                ACQUAINTANCE,
                FAMILIAR,
                new Scene(
                        "一点小烦恼",
                        "A Small Worry",
                        List.of(
                                Block.narration("今天的对方比平时安静一些，回话前总要顿一顿。"),
                                Block.dialogue("其实……最近有件小事一直卡在心里。说出来可能有点无聊，你愿意听吗？"),
                                Block.narration("对方说得很简单，但看得出来，这件事对他们来说并不算小。")),
                        List.of(
                                Block.narration(
                                        "They're quieter than usual today, pausing a little before each reply."),
                                Block.dialogue(
                                        "Actually... there's something small that's been on my mind lately. It might be boring, but would you listen?"),
                                Block.narration("They keep it brief, but you can tell it doesn't feel small to them.")),
                        List.of(
                                new Line("listen", "「我在听。不用急，慢慢说。」", "I'm listening. Take your time.", 1, 3),
                                new Line(
                                        "share-own",
                                        "「我也遇到过差不多的事，那时候我也挺烦的。」",
                                        "I've been through something like that too. It bothered me as well.",
                                        3,
                                        2),
                                new Line(
                                        "lighten",
                                        "「先别想了，我们找点开心的事聊聊？」",
                                        "Let's set it aside for now. Want to talk about something fun?",
                                        2,
                                        1))),
                Map.of(
                        "listen",
                        outcome(
                                List.of(
                                        Block.narration("对方断断续续地说完了。说到最后，声音比开头轻快了一点。"),
                                        Block.dialogue("……谢谢。说出来好像就没那么重了。")),
                                List.of(
                                        Block.narration(
                                                "They talk it through in pieces. By the end, their voice sounds a little lighter."),
                                        Block.dialogue("...Thanks. Saying it out loud makes it feel less heavy."))),
                        "share-own",
                        outcome(
                                List.of(
                                        Block.dialogue("真的？原来不只是我会这样。"),
                                        Block.narration("你们交换了各自的经历，不知不觉就从烦恼聊到了别的事情上。")),
                                List.of(
                                        Block.dialogue("Really? So it's not just me."),
                                        Block.narration(
                                                "You trade stories, and before long the conversation has drifted from the worry to other things."))),
                        "lighten",
                        outcome(
                                List.of(Block.narration("对方笑了一声，点点头。"), Block.dialogue("也是，想多了也没用。那你说，聊什么？")),
                                List.of(
                                        Block.narration("They laugh softly and nod."),
                                        Block.dialogue(
                                                "You're right, overthinking won't help. So, what shall we talk about?")))));
    }

    public static Definition close() {
        return milestone(
                CLOSE_ID,
                FAMILIAR,
                CLOSE,
                new Scene(
                        "很少对人说的话",
                        "Something Rarely Said",
                        List.of(
                                Block.narration("话题停了一会儿。对方像是在犹豫要不要开口，最后还是说了。"),
                                Block.dialogue("有件事，我一直没怎么跟别人提过。不是什么大事……只是觉得，可以告诉你。"),
                                Block.narration("说完，对方没有看你，像是给你留了不用立刻回应的余地。")),
                        List.of(
                                Block.narration(
                                        "The conversation goes quiet for a moment. They seem to hesitate, then speak anyway."),
                                Block.dialogue(
                                        "There's something I haven't really told anyone. It's nothing big... I just feel I can tell you."),
                                Block.narration(
                                        "When they finish, they don't look at you, as if leaving you room not to answer right away.")),
                        List.of(
                                new Line(
                                        "stay",
                                        "（什么都不用说，就安静地陪在一旁。）",
                                        "(Say nothing for now. Just stay beside them.)",
                                        2,
                                        3),
                                new Line("thank", "「谢谢你愿意告诉我。」", "Thank you for telling me.", 1, 4),
                                new Line(
                                        "honest",
                                        "「其实我也有一件一直没说的事……」",
                                        "There's something I've never said either...",
                                        3,
                                        3))),
                Map.of(
                        "stay",
                        outcome(
                                List.of(Block.narration("沉默并不尴尬。过了一会儿，对方轻轻呼了口气。"), Block.dialogue("……嗯。这样就很好。")),
                                List.of(
                                        Block.narration(
                                                "The silence isn't awkward. After a while, they let out a quiet breath."),
                                        Block.dialogue("...Yeah. This is good."))),
                        "thank",
                        outcome(
                                List.of(Block.narration("对方这才抬起头，表情有点不好意思。"), Block.dialogue("该说谢谢的是我。……有你在真好。")),
                                List.of(
                                        Block.narration("Only then do they look up, a little embarrassed."),
                                        Block.dialogue("I should be the one saying thanks. ...I'm glad you're here."))),
                        "honest",
                        outcome(
                                List.of(Block.narration("对方安静地听你说完，然后笑了。"), Block.dialogue("那我们现在算是互相保管秘密的人了。")),
                                List.of(
                                        Block.narration("They listen quietly until you finish, then smile."),
                                        Block.dialogue("So now we're each keeping the other's secret.")))));
    }

    private record Line(String id, String zh, String en, int familiarity, int trust) {}

    private record Scene(String zhTitle, String enTitle, List<Block> zh, List<Block> en, List<Line> lines) {}

    private record Narrated(List<Block> zh, List<Block> en) {}

    private static Narrated outcome(List<Block> zh, List<Block> en) {
        return new Narrated(zh, en);
    }

    /** Each choice maps to an outcome with the same identifier, so recall summaries key on one value. */
    private static Definition milestone(
            String id, Stage required, Stage promotion, Scene scene, Map<String, Narrated> narration) {
        var minimum = CharacterState.promotionMinimum(promotion);
        var outcomes = new LinkedHashMap<String, Outcome>();
        var choices = new ArrayList<Choice>();
        var zhChoices = new HashMap<String, String>();
        var enChoices = new HashMap<String, String>();
        for (var line : scene.lines()) {
            outcomes.put(line.id(), new Outcome(line.familiarity(), line.trust(), promotion));
            choices.add(new Choice(line.id(), line.zh(), line.id()));
            zhChoices.put(line.id(), line.zh());
            enChoices.put(line.id(), line.en());
        }
        var content = content(scene, scene.zh(), zhChoices, scene.en(), enChoices);
        var outcomeContent = new HashMap<String, Content>();
        var outcomeNarration = new HashMap<String, String>();
        narration.forEach((key, value) -> {
            outcomeContent.put(key, content(scene, value.zh(), Map.of(), value.en(), Map.of()));
            outcomeNarration.put(key, plain(value.zh()));
        });
        return new Definition(
                id,
                VERSION,
                null,
                required,
                minimum.familiarity(),
                minimum.trust(),
                Set.of(),
                Type.RELATIONSHIP_PROGRESSION,
                outcomes,
                new Presentation(
                        scene.zhTitle(), plain(scene.zh()), choices, outcomeNarration, content, outcomeContent));
    }

    private static String plain(List<Block> blocks) {
        var out = new StringBuilder();
        for (var block : blocks) {
            if (!out.isEmpty()) out.append("\n\n");
            out.append("dialogue".equals(block.type()) ? "「" + block.text() + "」" : block.text());
        }
        return out.toString();
    }

    private static Content content(
            Scene scene, List<Block> zh, Map<String, String> zhChoices, List<Block> en, Map<String, String> enChoices) {
        return new Content(
                "zh-CN",
                Map.of(
                        "zh-CN",
                        new LocalizedContent(scene.zhTitle(), zh, zhChoices),
                        "en",
                        new LocalizedContent(scene.enTitle(), en, enChoices)));
    }
}
