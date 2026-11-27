package com.mortisai.message;

import static com.mortisai.message.CharacterResponse.*;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.regex.Pattern;

/** Interprets completed character source. No parsing decisions depend on provider or application state. */
public final class CharacterResponseParser {
    private static final String MARKER = "[[mortis-expression:v1]]";
    private static final int BODY_LIMIT = 2048;
    private static final Pattern TAG = Pattern.compile("\\[(/?)(dialogue|narration|action|thought)\\]");
    private CharacterResponseParser() {}

    public static CharacterResponse parse(String source) {
        if (source == null || source.length() > Message.MAX_CONTENT_LENGTH)
            throw new IllegalArgumentException("Character response must be present and within the message length limit");
        int start = 0;
        while (start < source.length() && space(source.charAt(start))) start++;
        if (source.startsWith(MARKER, start)) {
            int end = start + MARKER.length();
            while (end < source.length() && (source.charAt(end) == ' ' || source.charAt(end) == '\t')) end++;
            if (source.startsWith("\r\n", end)) return versioned(source, end + 2);
            if (source.startsWith("\n", end)) return versioned(source, end + 1);
            if (end == source.length()) return versioned(source, end);
        }
        return LegacyCharacterResponse.parse(source);
    }

    private static CharacterResponse versioned(String source, int headerEnd) {
        List<Segment> segments = new ArrayList<>();
        var open = new ArrayDeque<Kind>();
        var quotes = new ArrayDeque<Character>();
        var tag = TAG.matcher(source);
        int pending = headerEnd, start = headerEnd, body = headerEnd;
        boolean nested = false, uncertainTail = false;
        for (int i = headerEnd; i < source.length();) {
            char c = source.charAt(i);
            // Backslash quotes the next character for recognition only. Both units remain in the body.
            if (c == '\\' && i + 1 < source.length()) { i += 2; continue; }
            if (c != '[') {
                trackQuote(source, i++, quotes);
                continue;
            }
            if (!quotes.isEmpty()) { i++; continue; }
            if (!tag.region(i, source.length()).lookingAt()) {
                if (!open.isEmpty() && (source.startsWith("[/", i) || partialTag(source, i))) uncertainTail = true;
                i++;
                continue;
            }
            var kind = Kind.valueOf(tag.group(2).toUpperCase(Locale.ROOT));
            if (tag.group(1).isEmpty()) {
                if (open.isEmpty()) {
                    start = i;
                    body = tag.end();
                    nested = false;
                    uncertainTail = false;
                } else nested = true;
                open.push(kind);
            } else if (!open.isEmpty()) {
                if (open.peek() != kind) {
                    open.clear(); // Leave this entire damaged span verbatim in pending.
                } else {
                    open.pop();
                    if (open.isEmpty() && !nested) {
                        addLiteral(segments, pending, start);
                        var reading = i - body <= BODY_LIMIT ? Reading.PAIRED : Reading.RECOVERED;
                        segments.add(new Segment(kind, reading, start, body, i, tag.end()));
                        pending = tag.end();
                    }
                }
            }
            i = tag.end();
        }
        if (open.size() == 1 && !nested && !uncertainTail && quotes.isEmpty() && source.length() - body <= BODY_LIMIT) {
            addLiteral(segments, pending, start);
            segments.add(new Segment(open.peek(), Reading.RECOVERED, start, body, source.length(), source.length()));
        } else addLiteral(segments, pending, source.length());
        return new CharacterResponse(source, Format.V1, headerEnd, segments);
    }

    private static boolean partialTag(String source, int i) {
        // The longest token is [/narration]. Bound substring creation even for many '[' characters.
        if (source.length() - i >= "[/narration]".length()) return false;
        String tail = source.substring(i);
        for (String name : List.of("dialogue", "narration", "action", "thought"))
            if (("[" + name + "]").startsWith(tail) || ("[/" + name + "]").startsWith(tail)) return true;
        return false;
    }

    // Quoted tokens are authored text. An unfinished quotation keeps the uncertain tail literal.
    static void trackQuote(String source, int i, ArrayDeque<Character> quotes) {
        char c = source.charAt(i);
        if (!quotes.isEmpty() && quotes.peek() == '`') {
            if (c == '`') quotes.pop();
            return;
        }
        boolean apostrophe = c == '\'' || c == '’';
        boolean followsWord = i > 0 && Character.isLetterOrDigit(source.codePointBefore(i));
        if (apostrophe && followsWord && i + 1 < source.length() && Character.isLetterOrDigit(source.codePointAt(i + 1))) return;
        if (!quotes.isEmpty() && quotes.peek() == c) { quotes.pop(); return; }
        char closer = switch (c) {
            case '“' -> '”';
            case '‘' -> '’';
            case '「' -> '」';
            case '『' -> '』';
            case '"', '`' -> c;
            case '\'' -> followsWord ? 0 : c;
            default -> 0;
        };
        if (closer != 0) quotes.push(closer);
    }

    static void addLiteral(List<Segment> segments, int start, int end) {
        if (start < end) segments.add(new Segment(Kind.LITERAL, Reading.LITERAL, start, start, end, end));
    }
}
