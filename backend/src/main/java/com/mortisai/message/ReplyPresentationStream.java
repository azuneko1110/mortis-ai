package com.mortisai.message;

import static com.mortisai.message.CharacterResponseParser.Header;

import java.util.ArrayList;
import java.util.List;

/** A patch retains [0, from) previous spans. [stable, end) can still change.
 * The raw delta supplies the characters, including ones currently held as token lookahead. */
public final class ReplyPresentationStream {
    public record Patch(int from, int stable, List<ReplyPresentation.Span> segments) {}

    private final StringBuilder raw = new StringBuilder();
    private final boolean characterPrompt;

    public ReplyPresentationStream(boolean characterPrompt) {
        this.characterPrompt = characterPrompt;
    }

    public boolean characterPrompt() {
        return characterPrompt;
    }

    private final Header header = new Header();
    private CharacterResponseParser.Versioned scanner;
    private int headerEnd = Header.PENDING;
    private int sentStable;

    /** EOF resolves even an ambiguous legacy tail. The store calls this after its receipt checks. */
    public CharacterResponse finish(String source) {
        if (!source.contentEquals(raw)) throw new IllegalArgumentException("Inconsistent generation source");
        if (scanner == null) return CharacterResponseParser.parse(source);
        scanner.scan(source, source.length(), true);
        return scanner.completed(source);
    }

    public Patch push(String delta) {
        if (delta.length() > Message.MAX_CONTENT_LENGTH - raw.length())
            throw new IllegalArgumentException("Character response exceeds the message length limit");
        raw.append(delta);
        int end = raw.length();
        if (end > 0 && Character.isHighSurrogate(raw.charAt(end - 1))) end--;
        if (headerEnd == Header.PENDING) {
            headerEnd = characterPrompt ? header.read(raw, end, false) : Header.readGeneric(raw, end);
            if (headerEnd >= 0) scanner = new CharacterResponseParser.Versioned(headerEnd);
        }
        if (scanner == null) {
            // Unversioned labels, emphasis and their quotations can depend on later lines.
            // Show their source provisionally. Completion supplies the historical interpretation.
            return new Patch(
                    0,
                    0,
                    headerEnd == Header.ABSENT && end > 0
                            ? List.of(new ReplyPresentation.Span("dialogue", 0, end))
                            : List.of());
        }
        scanner.scan(raw, end, false);
        var spans = new ArrayList<ReplyPresentation.Span>();
        int from = sentStable;
        while (sentStable < scanner.committed.size())
            spans.add(ReplyPresentation.Span.completed(scanner.committed.get(sentStable++), characterPrompt));
        for (var segment : scanner.tail(false)) spans.add(ReplyPresentation.Span.body(segment));
        return new Patch(from, sentStable, spans);
    }
}
