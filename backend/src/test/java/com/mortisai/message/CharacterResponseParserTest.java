package com.mortisai.message;

import static com.mortisai.message.CharacterResponse.*;
import static com.mortisai.message.CharacterResponseParser.parse;
import static org.assertj.core.api.Assertions.*;

import com.mortisai.ResponseSourceFixture;
import java.util.List;
import java.util.Locale;
import java.util.stream.Collectors;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;
import org.junit.jupiter.params.provider.ValueSource;

class CharacterResponseParserTest {
    static final String HEADER = "[[mortis-expression:v1]]\n";

    @ParameterizedTest(name = "{0}")
    @MethodSource("com.mortisai.ResponseSourceFixture#cases")
    void corpusDefinesVisibleBodiesAndACompletePartitionOfTheSource(ResponseSourceFixture fixture) {
        String source = fixture.source();
        var reply = parse(source);
        var expected = fixture.canonical();
        assertThat(reply).isEqualTo(parse(source));
        assertThat(reply.source()).isSameAs(source);
        assertThat(reply.format()).isEqualTo(expected.format());
        assertThat(reply.hasVisibleContent()).isEqualTo(expected.hasVisibleContent());
        assertThat(reply.visibleText())
                .isEqualTo(expected.segments().stream()
                        .map(ResponseSourceFixture.ExpectedSegment::text)
                        .collect(Collectors.joining()));
        assertThat(reply.segments()).hasSameSizeAs(expected.segments());
        int cursor = reply.headerEnd();
        if (expected.format() == Format.V1)
            assertThat(source.substring(0, cursor).strip()).isEqualTo(HEADER.strip());
        else assertThat(cursor).isZero();
        for (int i = 0; i < reply.segments().size(); i++) {
            var part = reply.segments().get(i);
            var gold = expected.segments().get(i);
            assertThat(part.start()).isEqualTo(cursor);
            assertThat(part.kind()).isEqualTo(gold.kind());
            assertThat(part.reading()).isEqualTo(gold.reading());
            assertThat(part.text(source)).isEqualTo(gold.text());
            String name = part.kind().name().toLowerCase(Locale.ROOT);
            String prefix = "", suffix = "";
            switch (part.reading()) {
                case PAIRED -> {
                    prefix = "[" + name + "]";
                    suffix = "[/" + name + "]";
                }
                case RECOVERED -> prefix = "[" + name + "]"; // corpus recovery cases omit a final close
                case LEGACY -> {
                    if (expected.format() == Format.ASTERISKS) {
                        prefix = "*";
                        suffix = "*";
                    } else prefix = "[" + name + "]";
                }
                default -> {}
            }
            assertThat(source.substring(part.start(), part.bodyStart())).isEqualTo(prefix);
            assertThat(source.substring(part.bodyEnd(), part.end())).isEqualTo(suffix);
            cursor = part.end();
        }
        assertThat(cursor).isEqualTo(source.length());
    }

    @Test
    void ignorableScalarsAloneCannotEstablishVisibility() {
        for (String ignorable : List.of("\uFE0E", "\u180B", "\uDB40\uDD00", "\u115F", "\u3164", "\u200D")) {
            assertThat(parse(HEADER + "[action]" + ignorable + "[/action]").hasVisibleContent())
                    .isFalse();
            assertThat(parse("雨" + ignorable).visibleText()).isEqualTo("雨" + ignorable);
            assertThat(parse("雨" + ignorable).hasVisibleContent()).isTrue();
        }
        assertThat(parse("\u0600").hasVisibleContent()).isTrue();
        assertThat(parse("\u0301").hasVisibleContent()).isTrue();
    }

    @Test
    void adjacentBodiesKeepTheirOwnSpansAndParticipationBoundary() {
        var reply = parse(HEADER + "[action]One[/action][dialogue][/dialogue][dialogue]Two[/dialogue]");
        assertThat(reply.visibleText()).isEqualTo("OneTwo");
        assertThat(reply.participationText()).isEqualTo("One\nTwo");
        assertThat(parse(HEADER + "[dialogue]One [/dialogue][action]Two[/action]")
                        .participationText())
                .isEqualTo("One Two");
        assertThat(parse("OneTwo").participationText()).isEqualTo("OneTwo");
    }

    @ParameterizedTest
    @ValueSource(
            strings = {
                "「她说：“用 [/dialogue] 和 [thought]。”」",
                "\"Write '[action]' and [/dialogue] here.\"",
                "请键入'Type [/dialogue]'然后继续。",
                "Don't hide [A], [甲] or 🌙.",
                "It's James' desk.",
                "`[/dialogue]`",
                "Write \\[dialogue] here.",
                "The note says \"use \\\"[/dialogue]\\\" here.\""
            })
    void quotedTokensAndAuthoredPunctuationRemainInTheBody(String body) {
        var reply = parse(HEADER + "[dialogue]" + body + "[/dialogue]");
        assertThat(reply.segments())
                .singleElement()
                .extracting(Segment::reading)
                .isEqualTo(Reading.PAIRED);
        assertThat(reply.visibleText()).isEqualTo(body);
    }

    @Test
    void localizedAmbiguityDoesNotChangeAnEarlierSegment() {
        for (String tail : new String[] {
            "[action]turn [/unknown]", "[action]Type “[/action]", "[action]move [thou", "[dialogue]a[action]b[/action]"
        }) {
            var reply = parse(HEADER + "[thought]🌙[A][/thought]" + tail);
            assertThat(reply.segments()).extracting(Segment::kind).containsExactly(Kind.THOUGHT, Kind.LITERAL);
            assertThat(reply.visibleText()).isEqualTo("🌙[A]" + tail);
        }
    }

    @Test
    void boundsAreInUtf16UnitsAndDoNotTruncateAcceptedSource() {
        String limit = "🌙".repeat(1024);
        for (String body : new String[] {limit, limit + "x"}) {
            var reply = parse(HEADER + "[action]" + body + "[/action]");
            assertThat(reply.segments())
                    .singleElement()
                    .extracting(Segment::reading)
                    .isEqualTo(body.length() == 2048 ? Reading.PAIRED : Reading.RECOVERED);
            assertThat(reply.visibleText()).isEqualTo(body);
        }
        assertThat(parse(HEADER + "[action]" + limit).visibleText()).isEqualTo(limit);
        assertThat(parse(HEADER + "[action]" + limit + "x").visibleText()).isEqualTo("[action]" + limit + "x");
        assertThat(parse("*" + "\n".repeat(15_999)).source()).hasSize(16_000);
        assertThat(parse("🌙".repeat(8000)).visibleText()).hasSize(16_000);
        assertThatIllegalArgumentException().isThrownBy(() -> parse("🌙".repeat(8000) + "x"));
        assertThatIllegalArgumentException().isThrownBy(() -> parse(null));
    }

    @ParameterizedTest
    @ValueSource(
            strings = {
                "[[mortis-expression:v1]]",
                " \t[[mortis-expression:v1]] \t\r\n",
                "[[mortis-expression:v1]]\n[thought]\u00a0\u202f\u200b[/thought]",
                "[[mortis-expression:v1]]\n[dialogue]"
            })
    void recognizedFramesWithoutProseAreEmpty(String raw) {
        assertThat(parse(raw).hasVisibleContent()).isFalse();
    }

    @Test
    void literalOrAmbiguousTextIsInspectableAndOnlyWholeAsteriskParagraphsQualify() {
        for (String raw : new String[] {
            "[[mortis-expression:v2]]\n[dialogue][/dialogue]",
            "[action]",
            "[thought]Old",
            " *not* and *not*",
            "    *code*",
            "````md\n\n*code*\n\n```\n\n*still code*",
            "line\n[action]example",
            "*wave*\n“Hello.”",
            "**bold**",
            "He read “\n\n*example*\n\n” aloud."
        }) {
            assertThat(parse(raw).visibleText()).isEqualTo(raw);
            assertThat(parse(raw).hasVisibleContent()).isTrue();
        }
        var raw = "````md\n\n*code*\n\n```\n\n*still code*\n\n````\n\n  *A wave.* \r\n \r\nHi";
        assertThat(parse(raw).visibleText()).isEqualTo(raw.replace("*A wave.*", "A wave."));
        assertThat(parse("*She says “use [A]”.*").visibleText()).isEqualTo("She says “use [A]”.");
    }
}
