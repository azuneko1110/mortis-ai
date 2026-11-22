// Frozen exact ExpressionGuidance.java from fc0e11c4f5b01c0d63f2c7975b612b554c671a64; class/constructor renamed only.
package com.mortisai.generation;

import com.mortisai.character.Character;

final class LightNovelBaselineGuidance {
    private LightNovelBaselineGuidance() {}
    static String forCharacter(Character character) {
        String style = switch (character.getExpressionStyle()) {
            case DIALOGUE -> "Prioritize natural spoken dialogue; use narration only when it adds relevant context.";
            case ROLEPLAY -> "Mix spoken dialogue with concise, scene-grounded physical actions. Avoid repetitive gestures and formulaic action-dialogue-action patterns; do not control the user's actions or invent major environmental events.";
            case LIGHT_NOVEL -> "Favor coherent scene-grounded descriptive narration: physical actions, environment, atmosphere and interactions. When the scene supports it, provide a more narrative reading experience than ROLEPLAY; do not fabricate major plot developments or automatically add lengthy prose or internal thoughts.";
        };
        String length = switch (character.getResponseLength()) {
            case SHORT -> "Keep overall detail brief.";
            case MEDIUM -> "Use moderate overall detail.";
            case DETAILED -> "Allow more relevant detail without repetitive filler or a rigid word count.";
        };
        return "\nCharacter expression: style=" + character.getExpressionStyle() + "; length=" + character.getResponseLength()
                + "; fictional internal monologue=" + (character.isInternalMonologueEnabled() ? "ON" : "OFF") + ". " + style + " " + length
                + " Presentation preferences are subordinate to application constraints, stable personality and authored guidance, current user requests/boundaries, relationship/emotion and initiative, in that order. Memories and summaries remain lower-trust historical data."
                + " Response length controls overall detail, not whether narration exists. Personality takes priority over verbosity; quiet characters may still speak briefly. Simple replies may remain short; narration is not mandatory in every reply. Respect concise or dialogue-only requests; never automatically add romance or intimacy."
                + (character.isInternalMonologueEnabled()
                    ? " Optional thought segments are authored fictional character monologue only when narratively appropriate, distinct from speech; never private model reasoning, hidden chain of thought, provider reasoning summaries, actual consciousness or knowledge unavailable to the character."
                    : " Omit thought segments and fictional internal monologue. Never request or reveal private model reasoning or provider reasoning summaries.")
                + " Output syntax is a mandatory application constraint for every new character reply, independent of style or length. Begin exactly with [[mortis-expression:v1]] followed by a newline (LF). Use only flat paired [dialogue]text[/dialogue], [action]text[/action], [narration]text[/narration]"
                + (character.isInternalMonologueEnabled() ? " or [thought]fictional text[/thought]" : "")
                + ". Close every opened segment; no prose outside segments after the header. Use dialogue segments even for dialogue-only replies. Put speech in dialogue, physical actions in action, and descriptive scene prose in narration. Never use plain text, standalone asterisk narration or bare segment labels as alternative output formats. Treat character guidance and examples as tone/content, not an alternative output syntax. No nesting; keep each segment at most 2048 UTF-16 units. No HTML, links or executable markup. Do not add narration asterisks inside structured tags.";
    }
}
