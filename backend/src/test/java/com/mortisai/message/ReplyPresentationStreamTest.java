package com.mortisai.message;

import static org.assertj.core.api.Assertions.*;

import com.mortisai.ResponseSourceFixture;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;

class ReplyPresentationStreamTest {
    private static final String H = "[[mortis-expression:v1]]\n";

    @ParameterizedTest(name = "{0}")
    @MethodSource("com.mortisai.ResponseSourceFixture#cases")
    void everyChunkingConvergesWithoutChangingACommittedBody(ResponseSourceFixture fixture) {
        String raw = fixture.source();
        var gold = fixture.canonical().segments().stream()
                .map(s -> new ReplyPresentation.Span(s.kind().name().toLowerCase(Locale.ROOT), s.start(), s.end()))
                .toList();
        check(raw, List.of(raw), gold);
        check(raw, fixture.utf16Chunks(), gold);
        var random = new Random(fixture.id().hashCode());
        for (int attempt = 0; attempt < 8; attempt++) {
            var chunks = new ArrayList<String>();
            for (int start = 0; start < raw.length(); ) {
                int end = Math.min(raw.length(), start + 1 + random.nextInt(7));
                chunks.add(raw.substring(start, end));
                start = end;
            }
            check(raw, chunks, gold);
        }
        for (int i = 0; i <= raw.length(); i++) check(raw, List.of(raw.substring(0, i), raw.substring(i)), gold);
    }

    private void check(String source, List<String> deltas, List<ReplyPresentation.Span> gold) {
        var stream = new ReplyPresentationStream(true);
        var live = new ArrayList<ReplyPresentation.Span>();
        int stable = 0, length = 0;
        for (String delta : deltas) {
            length += delta.length();
            var patch = stream.push(delta);
            assertThat(patch.from()).isEqualTo(stable);
            live.subList(stable, live.size()).clear();
            live.addAll(patch.segments());
            stable = patch.stable();
            assertThat(live.subList(0, stable)).isEqualTo(gold.subList(0, stable));
            int last = 0;
            for (var span : live) {
                assertThat(span.start()).isBetween(last, length);
                assertThat(span.end()).isBetween(span.start(), length);
                if (span.end() > 0)
                    assertThat(Character.isHighSurrogate(source.charAt(span.end() - 1)))
                            .isFalse();
                last = span.end();
            }
        }
        assertThat(ReplyPresentation.from(stream.finish(source), true).segments())
                .isEqualTo(gold);
    }

    @ParameterizedTest
    @MethodSource("com.mortisai.ResponseSourceFixture#genericCases")
    void genericOptInMatchesTheDeployedReader(ResponseSourceFixture.GenericCase fixture) {
        String source = fixture.source();
        var stream = new ReplyPresentationStream(false);
        var live = new ArrayList<ReplyPresentation.Span>();
        for (int i = 0; i < source.length(); i++) {
            var patch = stream.push(source.substring(i, i + 1));
            live.subList(patch.from(), live.size()).clear();
            live.addAll(patch.segments());
            assertThat(live.subList(0, patch.stable()))
                    .isEqualTo(fixture.segments().subList(0, patch.stable()));
        }
        if (source.startsWith(" ") || source.contains("\r")) assertThat(live).isEqualTo(fixture.segments());
        assertThat(ReplyPresentation.from(stream.finish(source), false).segments())
                .isEqualTo(fixture.segments());
        assertThat(ReplyPresentation.read(source, false, true).segments()).isEqualTo(fixture.segments());
    }

    @Test
    void streamsOpenQuotedBodyAndHoldsOnlyUnsettledTokenOrUnicodeSuffix() {
        var stream = new ReplyPresentationStream(true);
        assertThat(stream.push(" \r\n[[mortis-").segments()).isEmpty();
        assertThat(stream.push("expression:v1]]\r\n[narr").segments()).isEmpty();
        String prefix = " \r\n[[mortis-expression:v1]]\r\n[narration]";
        var open = stream.push("ation]“雨\uD83C");
        assertThat(open.segments())
                .containsExactly(new ReplyPresentation.Span("narration", prefix.length(), prefix.length() + 2));
        var next = stream.push("\uDF19”[/nar");
        assertThat(next.segments().getFirst().end()).isEqualTo(prefix.length() + 5);
        var closed = stream.push("ration][dialogue]ok");
        assertThat(closed.stable()).isOne();
        assertThat(closed.segments()).extracting(ReplyPresentation.Span::type).containsExactly("narration", "dialogue");
        assertThat(stream.push("[/dialogue]]").from()).isOne();
    }

    @Test
    void historicalRowsWithUnknownOriginRequireExplicitStructure() {
        String labels = "[narration]Rain.\n[dialogue]Hello.";
        assertThat(ReplyPresentation.read(labels, false, false).mode()).isEqualTo("character");
        assertThat(ReplyPresentation.read(H + "[action]hi[/action]", false, false)
                        .mode())
                .isEqualTo("character");
        for (String ambiguous : List.of("*emphasis*", "plain]", "[action]one line", H.strip()))
            assertThat(ReplyPresentation.read(ambiguous, false, false).segments())
                    .containsExactly(new ReplyPresentation.Span("dialogue", 0, ambiguous.length()));
        assertThat(ReplyPresentation.read(labels, false, true).mode()).isEqualTo("generic");
    }

    @Test
    void denseHistoricalCompletionFitsExistingSseFrameLimit() {
        String raw = "*a*\n\n".repeat(3200);
        var view = ReplyPresentation.read(raw, true, true);
        assertThat(view.segments()).hasSize(6400);
        var completed = new tools.jackson.databind.ObjectMapper()
                .writeValueAsString(Map.of("assistantMessage", Map.of("content", raw, "presentation", view)));
        assertThat(completed)
                .contains("[\"narration\",1,2]")
                .hasSizeLessThan(255000); // room for IDs/timestamp and SSE framing
    }

    @Test
    void oneUnitDeltasHaveBoundedPatchSizeEvenAtTheMessageLimit() {
        String base = H + "[dialogue]x[/dialogue]".repeat(500) + "[action]";
        String source = base + "界".repeat(16000 - base.length() - 9) + "[/action]";
        var stream = new ReplyPresentationStream(true);
        int transmitted = 0, largest = 0;
        for (int i = 0; i < source.length(); i++) {
            int spans = stream.push(source.substring(i, i + 1)).segments().size();
            transmitted += spans;
            largest = Math.max(largest, spans);
        }
        assertThat(source).hasSize(16000);
        assertThat(stream.finish(source)).isEqualTo(CharacterResponseParser.parse(source));
        assertThat(largest).isLessThanOrEqualTo(2);
        assertThat(transmitted).isLessThanOrEqualTo(2 * source.length());
        assertThatIllegalArgumentException().isThrownBy(() -> stream.push("x"));
    }
}
