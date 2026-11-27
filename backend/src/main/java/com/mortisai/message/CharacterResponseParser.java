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
        int headerEnd = new Header().read(source, source.length(), true);
        if (headerEnd < 0) return LegacyCharacterResponse.parse(source);
        var scanner = new Versioned(headerEnd);
        scanner.scan(source, source.length(), true);
        return scanner.completed(source);
    }

    /** A padded header can itself arrive one code unit at a time. */
    static final class Header {
        static final int PENDING = -2, ABSENT = -1;
        private int cursor;
        private boolean marker;

        int read(CharSequence source, int end, boolean finished) {
            if (!marker) {
                while (cursor < end && space(source.charAt(cursor))) cursor++;
                int i = 0;
                while (i < MARKER.length() && cursor + i < end && source.charAt(cursor + i) == MARKER.charAt(i)) i++;
                if (i != MARKER.length()) return !finished && cursor + i == end ? PENDING : ABSENT;
                cursor += i;
                marker = true;
            }
            while (cursor < end && (source.charAt(cursor) == ' ' || source.charAt(cursor) == '\t')) cursor++;
            if (cursor == end) return finished ? end : PENDING;
            if (source.charAt(cursor) == '\n') return cursor + 1;
            if (source.charAt(cursor) == '\r') {
                if (!finished && cursor + 1 == end) return PENDING;
                if (cursor + 1 < end && source.charAt(cursor + 1) == '\n') return cursor + 2;
            }
            return ABSENT;
        }
    }

    /** Shared scanner for both complete strings and growing buffers. Only a flat closing
     * tag commits boundaries. The unmatched suffix is classified by tail() at preview or EOF. */
    static final class Versioned {
        final List<Segment> committed = new ArrayList<>();
        private final ArrayDeque<Kind> open = new ArrayDeque<>();
        private final ArrayDeque<Character> quotes = new ArrayDeque<>();
        private final int headerEnd;
        private int cursor, pending, start, body;
        private boolean nested, uncertainTail;

        Versioned(int headerEnd) {
            this.headerEnd = headerEnd;
            cursor = pending = headerEnd;
        }

        void scan(CharSequence source, int end, boolean finished) {
            var tag = TAG.matcher(source);
            while (cursor < end) {
                char c = source.charAt(cursor);
                if (c == '\\') {
                    if (!finished && cursor + 1 == end) return;
                    cursor = Math.min(end, cursor + 2);
                } else if (c != '[' || !quotes.isEmpty()) {
                    // Apostrophes depend on the following complete code point.
                    if (!finished && (c == '\'' || c == '’') && cursor + 1 == end) return;
                    trackQuote(source, cursor++, quotes);
                } else if (!tag.region(cursor, end).lookingAt()) {
                    boolean partial = partialTag(source, cursor, end);
                    if (!finished && partial) return;
                    if (!open.isEmpty() && (partial || (cursor + 1 < end && source.charAt(cursor + 1) == '/')))
                        uncertainTail = true;
                    cursor++;
                } else {
                    var kind = Kind.valueOf(tag.group(2).toUpperCase(Locale.ROOT));
                    if (tag.group(1).isEmpty()) {
                        if (open.isEmpty()) {
                            start = cursor;
                            body = tag.end();
                            nested = uncertainTail = false;
                        } else nested = true;
                        open.push(kind);
                    } else if (!open.isEmpty()) {
                        if (open.peek() != kind) open.clear();
                        else {
                            open.pop();
                            if (open.isEmpty() && !nested) {
                                addLiteral(committed, pending, start);
                                var reading = cursor - body <= BODY_LIMIT ? Reading.PAIRED : Reading.RECOVERED;
                                committed.add(new Segment(kind, reading, start, body, cursor, tag.end()));
                                pending = tag.end();
                            }
                        }
                    }
                    cursor = tag.end();
                }
            }
        }

        List<Segment> tail(boolean finished) {
            var tail = new ArrayList<Segment>(2);
            if (open.size() == 1 && !nested && !uncertainTail
                    && (!finished || (quotes.isEmpty() && cursor - body <= BODY_LIMIT))) {
                addLiteral(tail, pending, start);
                tail.add(new Segment(open.peek(), Reading.RECOVERED, start, body, cursor, cursor));
            } else addLiteral(tail, pending, cursor);
            return tail;
        }

        CharacterResponse completed(String source) {
            var segments = new ArrayList<>(committed);
            segments.addAll(tail(true));
            return new CharacterResponse(source, Format.V1, headerEnd, segments);
        }
    }

    private static boolean partialTag(CharSequence source, int i, int end) {
        if (end - i >= "[/narration]".length()) return false;
        String tail = source.subSequence(i, end).toString();
        for (String name : List.of("dialogue", "narration", "action", "thought"))
            if (("[" + name + "]").startsWith(tail) || ("[/" + name + "]").startsWith(tail)) return true;
        return false;
    }

    // Quoted tokens are authored text. An unfinished quotation keeps the uncertain tail literal.
    static void trackQuote(CharSequence source, int i, ArrayDeque<Character> quotes) {
        char c = source.charAt(i);
        if (!quotes.isEmpty() && quotes.peek() == '`') {
            if (c == '`') quotes.pop();
            return;
        }
        boolean apostrophe = c == '\'' || c == '’';
        boolean followsWord = i > 0 && Character.isLetterOrDigit(Character.codePointBefore(source, i));
        if (apostrophe && followsWord && i + 1 < source.length() && Character.isLetterOrDigit(Character.codePointAt(source, i + 1))) return;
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
