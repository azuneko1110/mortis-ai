package com.mortisai.character;

import com.fasterxml.jackson.annotation.JsonCreator;

public enum ResponseLength {
    SHORT,
    MEDIUM,
    DETAILED;

    @JsonCreator
    public static ResponseLength parse(String value) {
        return value == null ? null : valueOf(value);
    }
}
