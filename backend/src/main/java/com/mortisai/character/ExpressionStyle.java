package com.mortisai.character;

import com.fasterxml.jackson.annotation.JsonCreator;

public enum ExpressionStyle {
    DIALOGUE,
    ROLEPLAY,
    LIGHT_NOVEL;

    @JsonCreator
    public static ExpressionStyle parse(String value) {
        return value == null ? null : valueOf(value);
    }
}
