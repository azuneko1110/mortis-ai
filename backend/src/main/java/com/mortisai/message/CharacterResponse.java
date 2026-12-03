package com.mortisai.message;

import java.util.List;
import java.util.regex.Pattern;

/** Completed interpretation. Offsets are half-open UTF-16 indices into the exact source.
 * The header occupies [0, headerEnd). Each segment covers the next contiguous source
 * span. Its visible body is [bodyStart, bodyEnd), and its surrounding spans are syntax.
 */
public record CharacterResponse(String source, Format format, int headerEnd, List<Segment> segments) {
    public enum Format {
        V1,
        LABELS,
        ASTERISKS,
        PLAIN
    }

    public enum Kind {
        DIALOGUE,
        NARRATION,
        ACTION,
        THOUGHT,
        LITERAL
    }

    public enum Reading {
        PAIRED,
        RECOVERED,
        LEGACY,
        PLAIN,
        LITERAL
    }

    public record Segment(Kind kind, Reading reading, int start, int bodyStart, int bodyEnd, int end) {
        public String text(String source) {
            return source.substring(bodyStart, bodyEnd);
        }
    }

    // Eclipse JDT's workspace builder crashes when compiling the compact form of this constructor.
    public CharacterResponse(String source, Format format, int headerEnd, List<Segment> segments) {
        this.source = source;
        this.format = format;
        this.headerEnd = headerEnd;
        this.segments = List.copyOf(segments);
    }

    public String visibleText() {
        return project(false);
    }

    /** A boundary between authored bodies is a separator for participation analysis only. */
    public String participationText() {
        return project(true);
    }

    private String project(boolean separate) {
        var text = new StringBuilder();
        for (var segment : segments) {
            if (segment.bodyStart == segment.bodyEnd) continue;
            if (separate
                    && !text.isEmpty()
                    && !space(text.codePointBefore(text.length()))
                    && !space(source.codePointAt(segment.bodyStart))) text.append('\n');
            text.append(source, segment.bodyStart, segment.bodyEnd);
        }
        return text.toString();
    }

    static boolean space(int cp) {
        return Character.isWhitespace(cp) || Character.isSpaceChar(cp) || cp == 0x85;
    }

    // Unicode 16 DerivedCoreProperties.txt, Default_Ignorable_Code_Point.
    // Java's regex engine has no property name for it. Using the ranges preserves
    // potentially visible format characters such as the Arabic number sign.
    private static final String DEFAULT_IGNORABLE =
            "\\x{00AD}\\x{034F}\\x{061C}\\x{115F}-\\x{1160}\\x{17B4}-\\x{17B5}\\x{180B}-\\x{180F}"
                    + "\\x{200B}-\\x{200F}\\x{202A}-\\x{202E}\\x{2060}-\\x{206F}\\x{3164}\\x{FE00}-\\x{FE0F}"
                    + "\\x{FEFF}\\x{FFA0}\\x{FFF0}-\\x{FFF8}\\x{1BCA0}-\\x{1BCA3}\\x{1D173}-\\x{1D17A}\\x{E0000}-\\x{E0FFF}";
    private static final Pattern VISIBLE = Pattern.compile("[^\\p{IsWhite_Space}\\p{javaWhitespace}\\p{Cc}"
            + DEFAULT_IGNORABLE + "\\x{FFF9}-\\x{FFFB}\\x{13430}-\\x{1343F}]"); // annotation/layout controls

    public boolean hasVisibleContent() {
        return VISIBLE.matcher(visibleText()).find();
    }
}
