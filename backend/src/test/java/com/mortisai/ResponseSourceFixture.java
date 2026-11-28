package com.mortisai;

import com.mortisai.message.CharacterResponse.*;
import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.Objects;
import tools.jackson.databind.json.JsonMapper;

/** The frontend consumes the presentation observations from this same corpus. */
public record ResponseSourceFixture(String id, String source, String characterHistory, Canonical canonical) {
    public record ExpectedSegment(Kind kind, Reading reading, String text, int start, int end) {}

    public record Canonical(Format format, List<ExpectedSegment> segments, boolean hasVisibleContent) {}

    public static List<ResponseSourceFixture> cases() throws IOException {
        try (var input = Objects.requireNonNull(
                ResponseSourceFixture.class.getResourceAsStream("/expression/response-source-v1.json"))) {
            var fixtures = new ArrayList<ResponseSourceFixture>();
            var json = JsonMapper.builder().build();
            for (var row : json.readTree(input).required("cases")) {
                fixtures.add(new ResponseSourceFixture(
                        row.required("id").asString(),
                        row.required("source").asString(),
                        row.required("characterHistory").asString(),
                        json.treeToValue(row.required("canonical"), Canonical.class)));
            }
            return fixtures;
        }
    }

    public record GenericCase(String source, List<com.mortisai.message.ReplyPresentation.Span> segments) {}

    public static List<GenericCase> genericCases() throws IOException {
        try (var input = Objects.requireNonNull(
                ResponseSourceFixture.class.getResourceAsStream("/expression/response-source-v1.json"))) {
            var mapper = JsonMapper.builder().build();
            return mapper.readerForListOf(GenericCase.class)
                    .readValue(mapper.readTree(input).required("genericCases"));
        }
    }

    public List<String> utf16Chunks() {
        return source.chars().mapToObj(unit -> String.valueOf((char) unit)).toList();
    }

    @Override
    public String toString() {
        return id;
    }
}
