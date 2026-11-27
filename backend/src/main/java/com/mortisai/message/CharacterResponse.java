package com.mortisai.message;

import java.util.List;

/** Completed interpretation. Offsets are half-open UTF-16 indices into the exact source.
 * The header occupies [0, headerEnd). Each segment covers the next contiguous source
 * span. Its visible body is [bodyStart, bodyEnd), and its surrounding spans are syntax.
 */
public record CharacterResponse(String source, Format format, int headerEnd, List<Segment> segments) {
    public enum Format { V1, LABELS, ASTERISKS, PLAIN }
    public enum Kind { DIALOGUE, NARRATION, ACTION, THOUGHT, LITERAL }
    public enum Reading { PAIRED, RECOVERED, LEGACY, PLAIN, LITERAL }

    public record Segment(Kind kind, Reading reading, int start, int bodyStart, int bodyEnd, int end) {
        public String text(String source) { return source.substring(bodyStart, bodyEnd); }
    }

    public CharacterResponse {
        segments = List.copyOf(segments);
    }

    public String visibleText() { return project(false); }

    /** A boundary between authored bodies is a separator for participation analysis only. */
    public String participationText() { return project(true); }

    private String project(boolean separate) {
        var text = new StringBuilder();
        for (var segment : segments) {
            if (segment.bodyStart == segment.bodyEnd) continue;
            if (separate && !text.isEmpty() && !space(text.codePointBefore(text.length()))
                    && !space(source.codePointAt(segment.bodyStart))) text.append('\n');
            text.append(source, segment.bodyStart, segment.bodyEnd);
        }
        return text.toString();
    }

    static boolean space(int cp) {
        return Character.isWhitespace(cp) || Character.isSpaceChar(cp) || cp == 0x85;
    }

    public boolean hasVisibleContent() {
        return visibleText().codePoints().anyMatch(cp -> !space(cp) && !Character.isISOControl(cp)
                && Character.getType(cp) != Character.FORMAT);
    }
}
