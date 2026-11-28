package com.mortisai.message;

import static org.assertj.core.api.Assertions.assertThat;

import com.mortisai.ResponseSourceFixture;
import com.mortisai.message.dto.MessageResponse;
import java.time.Instant;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;

class CharacterHistoryTextTest {
    private String history(String source, MessageRole role, boolean characterChat) {
        var message = new MessageResponse(UUID.randomUUID(), UUID.randomUUID(), role, source, Instant.EPOCH);
        return CharacterHistoryText.forTurn(message, characterChat);
    }

    @ParameterizedTest(name = "{0}")
    @MethodSource("com.mortisai.ResponseSourceFixture#cases")
    void corpusProjectsOnlyAssistantTurnsInCharacterRequests(ResponseSourceFixture f) {
        String output = history(f.source(), MessageRole.ASSISTANT, true);
        assertThat(output).isEqualTo(f.characterHistory());
        assertThat(history(output, MessageRole.ASSISTANT, true)).isEqualTo(output);
        assertThat(history(f.source(), MessageRole.USER, true)).isEqualTo(f.source());
        assertThat(history(f.source(), MessageRole.ASSISTANT, false)).isEqualTo(f.source());
        var parsed = CharacterResponseParser.parse(output);
        assertThat(parsed.segments())
                .extracting(s -> s.text(output))
                .containsExactlyElementsOf(f.canonical().segments().stream()
                        .map(ResponseSourceFixture.ExpectedSegment::text)
                        .toList());
        assertThat(parsed.segments())
                .extracting(CharacterResponse.Segment::kind)
                .containsExactlyElementsOf(f.canonical().segments().stream()
                        .map(ResponseSourceFixture.ExpectedSegment::kind)
                        .toList());
    }

    @Test
    void unsafeClosersAndOversizedConversionsKeepTheSource() {
        String header = "[[mortis-expression:v1]]\n";
        for (String raw : new String[] {
            header + "[action]ends in a backslash\\",
            "[action]Type [action] here",
            header + "[action]" + "x".repeat(2049) + "[/action]",
            "*a*\n\n".repeat(3200),
            "[action]" + "🌙".repeat(8000),
            header + "[dialogue]  ",
            header + "outside [action]Hi"
        }) {
            assertThat(history(raw, MessageRole.ASSISTANT, true)).isEqualTo(raw);
        }
    }
}
