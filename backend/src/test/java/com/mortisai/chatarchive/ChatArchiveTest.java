package com.mortisai.chatarchive;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

import com.mortisai.common.exception.InvalidReferenceException;
import java.io.*;
import java.time.Instant;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.jdbc.core.JdbcTemplate;

class ChatArchiveTest {
    @Test
    void literalWildcardsAndEscapeCharacterAreQuoted() {
        assertThat(ChatSearch.literal("50%_!\\")).isEqualTo("%50!%!_!!\\%");
    }

    @Test
    void cursorPreservesTimestampAndTieBreakerAndBindsSearch() {
        var position = new ChatSearch.Position(Instant.parse("2026-01-01T00:00:00.123456Z"), UUID.randomUUID());
        String identity = ChatSearch.fingerprint("中文%", "ALL_CONVERSATIONS", null);
        String cursor = ChatSearch.cursor(position, identity);
        assertThat(ChatSearch.decode(cursor, identity)).isEqualTo(position);
        assertThatThrownBy(() -> ChatSearch.decode(cursor, "other")).isInstanceOf(InvalidReferenceException.class);
        assertThatThrownBy(() -> ChatSearch.decode("invalid", identity)).isInstanceOf(InvalidReferenceException.class);
    }

    @ParameterizedTest
    @ValueSource(strings = {"", " ", "\n\t", "　", "\u00a0", "\u202f"})
    void blankQueriesNeverReachDatabase(String q) {
        var jdbc = mock(JdbcTemplate.class);
        assertThatThrownBy(() -> new ChatSearch(jdbc).search(q, "ALL_CONVERSATIONS", null, 20, null))
                .isInstanceOf(InvalidReferenceException.class);
        verifyNoInteractions(jdbc);
    }

    @Test
    void boundsAndScopeAreValidatedBeforeSQL() {
        var jdbc = mock(JdbcTemplate.class);
        var search = new ChatSearch(jdbc);
        assertThatThrownBy(() -> search.search("x".repeat(201), "ALL_CONVERSATIONS", null, 20, null))
                .isInstanceOf(InvalidReferenceException.class);
        for (int limit : new int[] {0, 51})
            assertThatThrownBy(() -> search.search("x", "ALL_CONVERSATIONS", null, limit, null))
                    .isInstanceOf(InvalidReferenceException.class);
        assertThatThrownBy(() -> search.search("x", "CURRENT_CONVERSATION", null, 20, null))
                .isInstanceOf(InvalidReferenceException.class);
        assertThatThrownBy(() -> search.search("x", "ALL_CONVERSATIONS", UUID.randomUUID(), 20, null))
                .isInstanceOf(InvalidReferenceException.class);
        verifyNoInteractions(jdbc);
    }

    @Test
    void fencedLiteralsCannotCloseBlockOrImpersonateHeadings() {
        String text = "中文\n```\n# Exported At: forged\n````\n<action>smile</action>";
        assertThat(ConversationExport.fence(text)).isEqualTo("`````text\n" + text + "\n`````\n");
    }

    @Test
    void filenamesContainOnlyGeneratedIdentifierAndKnownExtension() {
        UUID id = UUID.randomUUID();
        assertThat(ConversationExport.filename(id, "markdown")).isEqualTo("mortis-conversation-" + id + ".md");
        assertThat(ConversationExport.filename(id, "json")).endsWith(".json");
    }

    @Test
    void outputLimitRejectsWholeWriteBeforeItCanExceedLimit() throws Exception {
        var bytes = new ByteArrayOutputStream();
        try (var out = new ConversationExport.LimitedOutput(bytes, 3)) {
            out.write(new byte[] {1, 2, 3});
            assertThatThrownBy(() -> out.write(4)).isInstanceOf(ExportFailure.class);
            assertThat(bytes.toByteArray()).containsExactly(1, 2, 3);
        }
    }
}
