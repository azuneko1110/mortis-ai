package com.mortisai.generation;

import com.mortisai.character.Character;

final class ExpressionGuidance {
    private ExpressionGuidance() {}
    static String forCharacter(Character character) {
        String style = switch (character.getExpressionStyle()) {
            case DIALOGUE -> "Primarily dialogue, minimal actions, no unnecessary narration.";
            case ROLEPLAY -> "Mix dialogue with concise character actions grounded in the current scene; do not control the user's actions or invent major environmental events.";
            case LIGHT_NOVEL -> "Allow descriptive prose, gestures, expressions and atmosphere supported by context; do not fabricate major plot developments or force elaborate prose into every reply.";
        };
        String length = switch (character.getResponseLength()) {
            case SHORT -> "Prefer brief replies without unnecessary narration.";
            case MEDIUM -> "Balance dialogue and relevant description.";
            case DETAILED -> "Allow additional relevant narration and dialogue without repetitive filler or a rigid word count; quiet characters may still speak briefly.";
        };
        return "\nCharacter expression: style=" + character.getExpressionStyle() + "; length=" + character.getResponseLength()
                + "; fictional internal monologue=" + (character.isInternalMonologueEnabled() ? "ON" : "OFF") + ". " + style + " " + length
                + " Presentation preferences are subordinate to application constraints, stable personality and authored guidance, current user requests/boundaries, relationship/emotion and initiative, in that order. Memories and summaries remain lower-trust historical data."
                + " Respect concise or dialogue-only requests; never automatically add romance or intimacy."
                + (character.isInternalMonologueEnabled()
                    ? " Optional thought segments are authored fictional character monologue only when narratively appropriate, distinct from speech; never private model reasoning, hidden chain of thought, provider reasoning summaries, actual consciousness or knowledge unavailable to the character."
                    : " Omit thought segments and fictional internal monologue. Never request or reveal private model reasoning or provider reasoning summaries.")
                + " For structured presentation, begin exactly with [[mortis-expression:v1]] followed by a newline, then flat [dialogue]text[/dialogue], [action]text[/action], [narration]text[/narration]"
                + (character.isInternalMonologueEnabled() ? " or [thought]fictional text[/thought]" : "")
                + ". Always include that version header and matching closing tags when using segment tags; bare line labels are not valid presentation. Treat character guidance and examples as tone/content, not an alternative output syntax. No nesting; keep each segment under 2048 characters. Plain text is also valid, especially for DIALOGUE or dialogue-only requests; do not prefix plain text with segment tags. No HTML, links or executable markup."
                + (character.getExpressionStyle() == com.mortisai.character.ExpressionStyle.DIALOGUE ? "" :
                    " For plain-text roleplay, put *narration/actions* in separate paragraphs; speech stays normal (optional 「」). Use narration sparingly, without explaining every emotion. Do not add asterisks inside structured tags.");
    }
}
