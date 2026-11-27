package com.mortisai;

import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.Objects;
import tools.jackson.databind.json.JsonMapper;

/** The frontend consumes the presentation observations from this same corpus. */
public record ResponseSourceFixture(String id, String source) {
    public static List<ResponseSourceFixture> cases() throws IOException {
        try (var input = Objects.requireNonNull(ResponseSourceFixture.class
                .getResourceAsStream("/expression/response-source-v1.json"))) {
            var fixtures = new ArrayList<ResponseSourceFixture>();
            for (var row : JsonMapper.builder().build().readTree(input).required("cases")) {
                fixtures.add(new ResponseSourceFixture(row.required("id").asString(), row.required("source").asString()));
            }
            return fixtures;
        }
    }

    public List<String> utf16Chunks() {
        return source.chars().mapToObj(unit -> String.valueOf((char) unit)).toList();
    }

    @Override public String toString() { return id; }
}
