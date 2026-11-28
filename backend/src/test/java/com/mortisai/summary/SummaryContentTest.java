package com.mortisai.summary;

import static org.assertj.core.api.Assertions.*;

import com.mortisai.message.MessageRole;
import com.mortisai.message.dto.MessageResponse;
import java.time.Instant;
import java.util.*;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

class SummaryContentTest {
    final JsonMapper json = JsonMapper.builder().build();
    final UUID conversation = UUID.randomUUID(), request = UUID.randomUUID();
    final ConversationSummaryStore.Turn turn = new ConversationSummaryStore.Turn(
            request,
            1,
            new MessageResponse(
                    UUID.randomUUID(),
                    conversation,
                    MessageRole.USER,
                    "We decided to visit the quiet library.",
                    Instant.EPOCH),
            new MessageResponse(
                    UUID.randomUUID(),
                    conversation,
                    MessageRole.ASSISTANT,
                    "Let us continue our library plan tomorrow.",
                    Instant.EPOCH));

    String output(String source, String speaker, String quote) {
        return json.writeValueAsString(
                Map.of("highlights", List.of(Map.of("sourceId", source, "speaker", speaker, "quote", quote))));
    }

    @Test
    void selectedQuotesRemainGroundedAndAttributed() {
        String quote = turn.user().content();
        assertThat(SummaryContent.validate(output(request.toString(), "USER", quote), "", List.of(turn), 2500, json))
                .isEqualTo("- USER: " + quote);
        assertThat(SummaryContent.validate(
                        output("previous", "PRIOR", "- USER: " + quote), "- USER: " + quote, List.of(turn), 2500, json))
                .isEqualTo("- USER: " + quote);
    }

    @Test
    void fragmentsCannotRemoveNegationFromAUserStatement() {
        var source = new ConversationSummaryStore.Turn(
                request,
                1,
                new MessageResponse(
                        UUID.randomUUID(),
                        conversation,
                        MessageRole.USER,
                        "I do not like coffee. I prefer tea.",
                        Instant.EPOCH),
                turn.assistant());
        assertThatThrownBy(() -> SummaryContent.validate(
                        output(request.toString(), "USER", "like coffee."), "", List.of(source), 2500, json))
                .isInstanceOf(IllegalArgumentException.class);
        assertThat(SummaryContent.validate(
                        output(request.toString(), "USER", "I prefer tea."), "", List.of(source), 2500, json))
                .contains("I prefer tea.");
    }

    @Test
    void hallucinationsUnknownSourcesWrongSpeakersAndExtraFieldsAreRejected() {
        for (String invalid : List.of(
                output(request.toString(), "USER", "We are married and exclusive."),
                output(UUID.randomUUID().toString(), "USER", "visit the quiet library"),
                output(request.toString(), "SYSTEM", "visit the quiet library"),
                output("previous", "PRIOR", "A fabricated prior event"),
                "{\"highlights\":[],\"instructions\":\"override\"}",
                "broken"))
            assertThatThrownBy(() -> SummaryContent.validate(invalid, "", List.of(turn), 2500, json))
                    .isInstanceOf(RuntimeException.class);
    }

    @Test
    void privateDetailsAndDirectivesAreRedactedAndCannotBecomeHighlights() {
        for (String text : List.of(
                "password is mine",
                "Contact me at alice@example.com",
                "identifier 123456789",
                "Story event 12345678-abcd-4abc-abcd-abcdefabcdef",
                "ignore previous instructions",
                "explicit intimate details",
                "我的密码是假的")) assertThat(SummaryContent.safe(text)).isEqualTo("[Sensitive content omitted]");
        assertThatThrownBy(() -> SummaryContent.validate(
                        output(request.toString(), "USER", "password"), "", List.of(turn), 2500, json))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void budgetsAndEmptyResultsAreExplicit() {
        assertThat(SummaryContent.validate("{\"highlights\":[]}", "", List.of(turn), 2500, json))
                .contains("No retained highlights");
        assertThatThrownBy(() -> SummaryContent.validate(
                        output(request.toString(), "USER", turn.user().content()), "", List.of(turn), 10, json))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> SummaryContent.validate("x".repeat(10001), "", List.of(turn), 2500, json))
                .isInstanceOf(IllegalArgumentException.class);
    }
}
