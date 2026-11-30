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
    public static final int LEGACY_VERSION = 1;
    public static final int VERSION = 2;
    public static final String SUPPORTIVE = "supportive", PLAYFUL = "playful", HONEST = "honest";
    public static final List<String> SLOTS = List.of(SUPPORTIVE, PLAYFUL, HONEST);

    /** Writing direction per slot for scene generation. Rewards per slot are fixed per event below. */
    public static final Map<String, String> SLOT_GUIDANCE = Map.of(
            SUPPORTIVE, "Caring and attentive; listens and gives the character room.",
            PLAYFUL, "Light and humorous; gently lifts the mood.",
            HONEST, "Candid; the player shares their own thoughts, feelings or experience.");

    /** Version 1 recall facts per (event, choice, outcome); never interpolated from stored text. */
    public static final Map<String, Map<String, String>> LEGACY_SUMMARIES = Map.of(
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

    /** Recall facts for version 2 template scenes, keyed by slot (choice ID = outcome ID). */
    public static final Map<String, Map<String, String>> TEMPLATE_SUMMARIES = Map.of(
            ACQUAINTANCE_ID,
            Map.of(
                    SUPPORTIVE, LEGACY_SUMMARIES.get(ACQUAINTANCE_ID).get("ask-back"),
                    PLAYFUL, LEGACY_SUMMARIES.get(ACQUAINTANCE_ID).get("linger"),
                    HONEST, LEGACY_SUMMARIES.get(ACQUAINTANCE_ID).get("next-time")),
            FAMILIAR_ID,
            Map.of(
                    SUPPORTIVE, LEGACY_SUMMARIES.get(FAMILIAR_ID).get("listen"),
                    PLAYFUL, LEGACY_SUMMARIES.get(FAMILIAR_ID).get("lighten"),
                    HONEST, LEGACY_SUMMARIES.get(FAMILIAR_ID).get("share-own")),
            CLOSE_ID,
            Map.of(
                    SUPPORTIVE, LEGACY_SUMMARIES.get(CLOSE_ID).get("stay"),
                    PLAYFUL,
                            "When the character admitted something they rarely tell anyone, the player gently teased them and promised to keep it secret.",
                    HONEST, LEGACY_SUMMARIES.get(CLOSE_ID).get("honest")));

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

    @Bean
    Definition milestoneAcquaintanceLegacy() {
        return legacyAcquaintance();
    }

    @Bean
    Definition milestoneFamiliarLegacy() {
        return legacyFamiliar();
    }

    @Bean
    Definition milestoneCloseLegacy() {
        return legacyClose();
    }

    public static Definition acquaintance() {
        return slotted(
                legacyAcquaintance(),
                Map.of(SUPPORTIVE, "ask-back", PLAYFUL, "linger", HONEST, "next-time"),
                Map.of(SUPPORTIVE, new int[] {1, 2}, PLAYFUL, new int[] {2, 1}, HONEST, new int[] {2, 2}),
                Map.of());
    }

    public static Definition familiar() {
        return slotted(
                legacyFamiliar(),
                Map.of(SUPPORTIVE, "listen", PLAYFUL, "lighten", HONEST, "share-own"),
                Map.of(SUPPORTIVE, new int[] {1, 3}, PLAYFUL, new int[] {3, 1}, HONEST, new int[] {2, 2}),
                Map.of());
    }

    public static Definition close() {
        var tease = new Extra(
                "「原来你也会不好意思啊。……放心，我会替你保密的。」",
                "So you do get embarrassed sometimes. ...Don't worry, your secret's safe with me.",
                List.of(Block.narration("对方愣了一下，忍不住笑出声，刚才的紧张一下子散了。"), Block.dialogue("……你真是的。不过，谢谢。")),
                List.of(
                        Block.narration(
                                "They blink, then can't help laughing. The tension of a moment ago melts away."),
                        Block.dialogue("...Honestly, you. But thanks.")));
        return slotted(
                legacyClose(),
                Map.of(SUPPORTIVE, "stay", HONEST, "honest"),
                Map.of(SUPPORTIVE, new int[] {2, 4}, PLAYFUL, new int[] {3, 2}, HONEST, new int[] {3, 3}),
                Map.of(PLAYFUL, tease));
    }

    /** An authored replacement for a slot that has no matching version 1 choice. */
    private record Extra(String zh, String en, List<Block> zhOutcome, List<Block> enOutcome) {}

    /**
     * Version 2 reuses the version 1 scene as its template, renaming choices to fixed slots. These templates are
     * the fallback text whenever a per-attempt scene is not generated.
     */
    private static Definition slotted(
            Definition legacy, Map<String, String> fromLegacy, Map<String, int[]> rewards, Map<String, Extra> extras) {
        var old = legacy.presentation();
        var oldScene = old.sceneContent();
        var choices = new ArrayList<Choice>();
        var outcomes = new LinkedHashMap<String, Outcome>();
        var narration = new HashMap<String, String>();
        var outcomeContent = new HashMap<String, Content>();
        var localizedChoices = Map.of("zh-CN", new HashMap<String, String>(), "en", new HashMap<String, String>());
        Stage promotion = legacy.outcomes().values().iterator().next().promotion();
        for (String slot : SLOTS) {
            var reward = rewards.get(slot);
            outcomes.put(slot, new Outcome(reward[0], reward[1], promotion));
            var extra = extras.get(slot);
            if (extra != null) {
                choices.add(new Choice(slot, extra.zh(), slot));
                localizedChoices.get("zh-CN").put(slot, extra.zh());
                localizedChoices.get("en").put(slot, extra.en());
                narration.put(slot, EventSceneStore.plain(extra.zhOutcome()));
                outcomeContent.put(
                        slot,
                        new Content(
                                "zh-CN",
                                Map.of(
                                        "zh-CN",
                                        new LocalizedContent(
                                                oldScene.locales().get("zh-CN").title(), extra.zhOutcome(), Map.of()),
                                        "en",
                                        new LocalizedContent(
                                                oldScene.locales().get("en").title(), extra.enOutcome(), Map.of()))));
                continue;
            }
            String source = fromLegacy.get(slot);
            var sourceChoice = old.choices().stream()
                    .filter(c -> c.id().equals(source))
                    .findFirst()
                    .orElseThrow();
            choices.add(new Choice(slot, sourceChoice.text(), slot));
            localizedChoices.forEach((language, map) ->
                    map.put(slot, oldScene.locales().get(language).choices().get(source)));
            narration.put(slot, old.outcomeNarration().get(sourceChoice.outcomeKey()));
            outcomeContent.put(slot, old.outcomeContent().get(sourceChoice.outcomeKey()));
        }
        var locales = new HashMap<String, LocalizedContent>();
        oldScene.locales()
                .forEach((language, value) -> locales.put(
                        language, new LocalizedContent(value.title(), value.blocks(), localizedChoices.get(language))));
        var scene = new Content(oldScene.defaultLanguage(), locales);
        return new Definition(
                legacy.id(),
                VERSION,
                null,
                legacy.requiredStage(),
                legacy.minimumFamiliarity(),
                legacy.minimumTrust(),
                Set.of(),
                Type.RELATIONSHIP_PROGRESSION,
                outcomes,
                new Presentation(old.title(), old.introduction(), choices, narration, scene, outcomeContent),
                null,
                new Generation(
                        SLOT_GUIDANCE, Set.of("milestone." + promotion.name().toLowerCase(Locale.ROOT))));
    }

    public static Definition legacyAcquaintance() {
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

    public static Definition legacyFamiliar() {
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

    public static Definition legacyClose() {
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
            outcomeNarration.put(key, EventSceneStore.plain(value.zh()));
        });
        return new Definition(
                id,
                LEGACY_VERSION,
                null,
                required,
                minimum.familiarity(),
                minimum.trust(),
                Set.of(),
                Type.RELATIONSHIP_PROGRESSION,
                outcomes,
                new Presentation(
                        scene.zhTitle(),
                        EventSceneStore.plain(scene.zh()),
                        choices,
                        outcomeNarration,
                        content,
                        outcomeContent));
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
