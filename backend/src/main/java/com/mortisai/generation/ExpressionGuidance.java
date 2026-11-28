package com.mortisai.generation;

import com.mortisai.character.Character;

final class ExpressionGuidance {
    private ExpressionGuidance() {}

    static String forCharacter(Character character) {
        String style = switch (character.getExpressionStyle()) {
            case DIALOGUE -> "Favor natural speech. Add action or description only when it matters.";
            case ROLEPLAY -> "Use concise physical action and scene detail when they advance the exchange.";
            case LIGHT_NOVEL -> "Develop atmosphere, surroundings and interactions when the scene calls for them.";
        };
        String length = switch (character.getResponseLength()) {
            case SHORT -> "Keep it brief.";
            case MEDIUM -> "Use moderate detail.";
            case DETAILED -> "Give relevant detail without filler.";
        };
        return "\nCharacter expression: style=" + character.getExpressionStyle() + "; length="
                + character.getResponseLength()
                + "; fictional internal monologue=" + (character.isInternalMonologueEnabled() ? "ON" : "OFF") + ". "
                + style + " " + length
                + " Write in the character's own voice. Follow the user's request and boundaries, the relationship, mood and initiative."
                + " Leave the user's actions to them. Avoid stock gestures, invented plot developments and uninvited intimacy."
                + " A short reply, even a single word, can fit any style. Dialogue, action or narration can each stand alone."
                + "\nStart every reply with [[mortis-expression:v1]] on its own line. Put all prose inside flat, matching tag pairs:"
                + " [dialogue]spoken words[/dialogue], [action]physical action[/action], [narration]scene description[/narration]."
                + (character.isInternalMonologueEnabled()
                        ? " Use [thought]fictional thought[/thought] only for an optional thought the character could have."
                        : " Omit fictional thoughts.")
                + " Never include private model reasoning. Use only the segments the reply needs. Character examples guide voice and content."
                + " Keep the format free of Markdown wrappers, HTML and links.";
    }
}
