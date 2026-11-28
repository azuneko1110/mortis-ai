package com.mortisai.message;

import com.fasterxml.jackson.annotation.JsonFormat;
import com.fasterxml.jackson.annotation.JsonPropertyOrder;
import java.util.List;
import java.util.Locale;

/** Public display data. Spans address visible bodies in MessageResponse.content. */
public record ReplyPresentation(String mode, List<Span> segments) {
    // Tuples keep even dense historical paragraph runs within the existing SSE frame bound.
    @JsonFormat(shape = JsonFormat.Shape.ARRAY)
    @JsonPropertyOrder({"type", "start", "end"})
    public record Span(String type, int start, int end) {
        static Span completed(CharacterResponse.Segment s, boolean character) {
            if (!character && s.reading() == CharacterResponse.Reading.RECOVERED)
                return new Span("dialogue", s.start(), s.end());
            return body(s);
        }

        static Span body(CharacterResponse.Segment s) {
            return new Span(s.kind().name().toLowerCase(Locale.ROOT), s.bodyStart(), s.bodyEnd());
        }
    }

    public static ReplyPresentation from(CharacterResponse reply, boolean character) {
        if (!character && !reply.source().startsWith(CharacterResponseParser.GENERIC_HEADER))
            return plain(reply.source(), false);
        return new ReplyPresentation(
                character ? "character" : "generic",
                reply.segments().stream().map(s -> Span.completed(s, character)).toList());
    }

    /** Unknown origin occurs for imported/manual rows. A v1 header or multiple recognized historical
     * label lines supply character formatting evidence there. Generic chat historically supports inline v1. */
    public static ReplyPresentation read(String source, boolean character, boolean knownGeneric) {
        if (source.length() <= Message.MAX_CONTENT_LENGTH) {
            var reply = CharacterResponseParser.parse(source);
            boolean structured = (reply.format() == CharacterResponse.Format.V1
                            && !reply.segments().isEmpty())
                    || (reply.format() == CharacterResponse.Format.LABELS
                            && reply.segments().stream()
                                            .filter(segment -> segment.reading() == CharacterResponse.Reading.LEGACY)
                                            .limit(2)
                                            .count()
                                    == 2);
            return from(reply, character || (!knownGeneric && structured));
        }
        // Older database rows can exceed the generation cap in UTF-16 units.
        return plain(source, character);
    }

    private static ReplyPresentation plain(String source, boolean character) {
        return new ReplyPresentation(
                character ? "character" : "generic", List.of(new Span("dialogue", 0, source.length())));
    }
}
