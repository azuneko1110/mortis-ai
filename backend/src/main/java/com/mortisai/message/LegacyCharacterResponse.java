package com.mortisai.message;

import static com.mortisai.message.CharacterResponse.*;
import static com.mortisai.message.CharacterResponseParser.addLiteral;

import java.util.ArrayList;
import java.util.BitSet;
import java.util.List;
import java.util.Locale;
import java.util.regex.Pattern;

/** The two historical character conventions. Only complete lines/paragraphs establish a label. */
final class LegacyCharacterResponse {
    private static final Pattern LABEL = Pattern.compile("\\[(action|dialogue|narration)\\]");
    private static final Pattern CLOSER = Pattern.compile("\\[/(action|dialogue|narration|thought)\\]");
    private static final Pattern BREAK = Pattern.compile("\\r?\\n[ \\t]*+\\r?\\n");
    private static final Pattern FENCE = Pattern.compile(" {0,3}(`{3,}+|~{3,}+)([^\\r\\n]*)");

    private record Label(int start, int body, Kind kind) {}

    private LegacyCharacterResponse() {}

    static CharacterResponse parse(String source) {
        boolean labeled = LABEL.matcher(source).lookingAt();
        if (!labeled && source.indexOf('*') < 0) return plain(source);
        var labels = new ArrayList<Label>();
        var protectedText = new BitSet();
        var quotes = new CharacterResponseParser.Quotes();
        char fence = 0;
        int fenceLength = 0;
        for (int line = 0; line < source.length(); ) {
            int lf = source.indexOf('\n', line);
            int end = lf < 0 ? source.length() : lf;
            int next = lf < 0 ? end : lf + 1;
            if (end > line && source.charAt(end - 1) == '\r') end--;
            int body = line;
            var label = LABEL.matcher(source).region(line, end);
            if (labeled && fence == 0 && !quotes.active() && label.lookingAt()) {
                labels.add(
                        new Label(line, label.end(), Kind.valueOf(label.group(1).toUpperCase(Locale.ROOT))));
                body = label.end();
            }
            var delimiter = FENCE.matcher(source).region(body, end);
            if (delimiter.matches()) {
                String marker = delimiter.group(1);
                protectedText.set(body, next);
                if (fence == 0) {
                    fence = marker.charAt(0);
                    fenceLength = marker.length();
                } else if (marker.charAt(0) == fence
                        && marker.length() >= fenceLength
                        && delimiter.group(2).isBlank()) {
                    fence = 0;
                }
            } else if (fence != 0 || source.startsWith("    ", body) || source.startsWith("\t", body)) {
                protectedText.set(body, next);
            } else {
                markQuotedMarkers(source, body, end, labeled ? '[' : '*', quotes, protectedText);
            }
            line = next;
        }
        return labeled ? labels(source, labels, protectedText) : paragraphs(source, protectedText);
    }

    private static void markQuotedMarkers(
            String source,
            int start,
            int end,
            char marker,
            CharacterResponseParser.Quotes quotes,
            BitSet protectedText) {
        for (int i = start; i < end; i++) {
            char c = source.charAt(i);
            if (quotes.backtick(c)) continue;
            if (c == '\\' && i + 1 < end) {
                protectedText.set(++i);
            } else if (c == marker) {
                if (quotes.active()) protectedText.set(i);
            } else quotes.track(source, i);
        }
        quotes.endRun();
    }

    private static CharacterResponse labels(String source, List<Label> labels, BitSet protectedText) {
        var segments = new ArrayList<Segment>();
        var closer = CLOSER.matcher(source);
        int pending = 0;
        for (int i = 0; i < labels.size(); i++) {
            var label = labels.get(i);
            int end = i + 1 < labels.size() ? labels.get(i + 1).start : source.length();
            // A standalone label followed by spacing may be a word being discussed.
            if (labels.size() == 1 && (label.body == end || space(source.charAt(label.body)))) continue;
            closer.region(label.body, end);
            boolean paired = false;
            while (closer.find()) {
                if (!protectedText.get(closer.start())) {
                    paired = true;
                    break;
                }
            }
            if (paired) continue;
            addLiteral(segments, pending, label.start);
            segments.add(new Segment(label.kind, Reading.LEGACY, label.start, label.body, end, end));
            pending = end;
        }
        var format = segments.isEmpty() ? Format.PLAIN : Format.LABELS;
        addLiteral(segments, pending, source.length());
        return new CharacterResponse(source, format, 0, segments);
    }

    private static CharacterResponse paragraphs(String source, BitSet code) {
        var segments = new ArrayList<Segment>();
        var breaks = BREAK.matcher(source);
        int start = 0, pending = 0;
        while (start < source.length()) {
            boolean hasBreak = breaks.find();
            int end = hasBreak ? breaks.start() : source.length();
            int first = start, last = end;
            while (first < last && space(source.charAt(first))) first++;
            while (last > first && space(source.charAt(last - 1))) last--;
            int protectedAt = code.nextSetBit(start);
            if ((protectedAt < 0 || protectedAt >= end)
                    && last - first > 2
                    && source.charAt(first) == '*'
                    && source.charAt(last - 1) == '*') {
                String body = source.substring(first + 1, last - 1);
                if (!space(body.codePointAt(0))
                        && !space(body.codePointBefore(body.length()))
                        && body.indexOf('*') < 0
                        && body.indexOf('`') < 0
                        && body.indexOf('\\') < 0) {
                    if (pending < first) segments.add(dialogue(pending, first));
                    segments.add(new Segment(Kind.NARRATION, Reading.LEGACY, first, first + 1, last - 1, last));
                    pending = last;
                }
            }
            start = hasBreak ? breaks.end() : end;
        }
        if (segments.isEmpty()) return plain(source);
        if (pending < source.length()) segments.add(dialogue(pending, source.length()));
        return new CharacterResponse(source, Format.ASTERISKS, 0, segments);
    }

    private static Segment dialogue(int start, int end) {
        return new Segment(Kind.DIALOGUE, Reading.PLAIN, start, start, end, end);
    }

    private static CharacterResponse plain(String source) {
        return new CharacterResponse(
                source, Format.PLAIN, 0, source.isEmpty() ? List.of() : List.of(dialogue(0, source.length())));
    }
}
