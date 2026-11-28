package com.mortisai.character;

import com.fasterxml.jackson.annotation.JsonCreator;

public enum InitiativeLevel {
    LOW,
    MEDIUM,
    HIGH;

    @JsonCreator
    public static InitiativeLevel parse(String value) {
        return value == null ? null : valueOf(value);
    }
}
