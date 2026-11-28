package com.mortisai.message;

import static com.mortisai.message.CharacterResponse.*;

import com.mortisai.message.dto.MessageResponse;
import java.util.Locale;

/** Provider input only. A new wrapper must parse back to the same ordered, authored bodies. */
public final class CharacterHistoryText {
    private CharacterHistoryText() {}

    public static String forTurn(MessageResponse message, boolean characterChat) {
        String source = message.content();
        if (!characterChat || message.role() != MessageRole.ASSISTANT || source.length() > Message.MAX_CONTENT_LENGTH)
            return source;

        var original = CharacterResponseParser.parse(source);
        var segments = original.segments();
        if (original.format() == Format.PLAIN || segments.isEmpty()) return source;

        String candidate;
        if (original.format() == Format.V1) {
            var last = segments.getLast();
            // RECOVERED also describes an over-length body with a real closer.
            if (last.reading() != Reading.RECOVERED || last.bodyEnd() != last.end()) return source;
            candidate = source + "[/" + tag(last) + "]";
        } else {
            var out = new StringBuilder("[[mortis-expression:v1]]\n");
            for (var s : segments) {
                if (s.kind() == Kind.LITERAL) return source;
                String tag = tag(s);
                out.append('[')
                        .append(tag)
                        .append(']')
                        .append(source, s.bodyStart(), s.bodyEnd())
                        .append("[/")
                        .append(tag)
                        .append(']');
                if (out.length() > Message.MAX_CONTENT_LENGTH) return source;
            }
            candidate = out.toString();
        }
        if (candidate.length() > Message.MAX_CONTENT_LENGTH || !original.hasVisibleContent()) return source;
        return sameBodies(original, CharacterResponseParser.parse(candidate)) ? candidate : source;
    }

    private static String tag(Segment segment) {
        return segment.kind().name().toLowerCase(Locale.ROOT);
    }

    private static boolean sameBodies(CharacterResponse before, CharacterResponse after) {
        if (before.segments().size() != after.segments().size()) return false;
        for (int i = 0; i < before.segments().size(); i++) {
            var a = before.segments().get(i);
            var b = after.segments().get(i);
            if (a.kind() != b.kind() || !a.text(before.source()).equals(b.text(after.source()))) return false;
            if (a.kind() == Kind.LITERAL) {
                if (!a.text(before.source()).isBlank()) return false;
            } else if (b.reading() != Reading.PAIRED) return false;
        }
        return true;
    }
}
