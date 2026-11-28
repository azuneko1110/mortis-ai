package com.mortisai.chatarchive;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import java.io.*;
import java.nio.file.*;
import java.time.*;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.*;
import org.springframework.transaction.support.SimpleTransactionStatus;
import tools.jackson.databind.ObjectMapper;

@org.junit.jupiter.api.extension.ExtendWith(com.mortisai.security.UnitIdentity.class)
class ConversationExportTest {
    JdbcTemplate jdbc = mock(JdbcTemplate.class);
    PlatformTransactionManager transactions = mock(PlatformTransactionManager.class);
    UUID id = UUID.randomUUID();

    ConversationExport service() {
        when(jdbc.queryForList(
                        startsWith("SELECT id FROM conversations"),
                        eq(id),
                        eq(com.mortisai.security.UnitIdentity.OWNER)))
                .thenReturn(List.of(Map.of("id", id)));
        when(transactions.getTransaction(any())).thenAnswer(call -> new SimpleTransactionStatus());
        when(jdbc.queryForList(startsWith("SELECT c.id"), eq(id)))
                .thenReturn(List.of(Map.of("title", "Title", "character_id", UUID.randomUUID(), "name", "Name")));
        when(jdbc.queryForList(startsWith("SELECT id,role"), eq(id))).thenReturn(List.of());
        return new ConversationExport(
                jdbc,
                new ObjectMapper(),
                Clock.fixed(Instant.parse("2026-01-01T00:00:00Z"), ZoneOffset.UTC),
                transactions);
    }

    @Test
    void simultaneousExportLimitIsReleasedByIdempotentClose() throws Exception {
        var service = service();
        var prepared = new ArrayList<ConversationExport.Prepared>();
        try {
            for (int i = 0; i < 4; i++) prepared.add(service.prepare(id, "json"));
            assertThatThrownBy(() -> service.prepare(id, "json")).isInstanceOf(ExportFailure.class);
            prepared.getFirst().close();
            prepared.getFirst().close();
            try (var next = service.prepare(id, "markdown")) {
                var bytes = new ByteArrayOutputStream();
                next.transfer(bytes);
                assertThat(bytes.toString(java.nio.charset.StandardCharsets.UTF_8))
                        .contains("# Mortis AI Conversation");
            }
        } finally {
            prepared.forEach(ConversationExport.Prepared::close);
        }
    }

    Set<Path> temporaryExports() throws IOException {
        try (var paths = Files.list(Path.of(System.getProperty("java.io.tmpdir")))) {
            return paths.filter(p -> p.getFileName().toString().startsWith("mortis-export-"))
                    .collect(java.util.stream.Collectors.toSet());
        }
    }

    @Test
    void failedSnapshotCommitDeletesPreparedFileAndReleasesCapacity() throws Exception {
        var service = service();
        var before = temporaryExports();
        doThrow(new TransactionSystemException("Simulated commit failure"))
                .when(transactions)
                .commit(any());
        for (int i = 0; i < 6; i++)
            assertThatThrownBy(() -> service.prepare(id, "json")).isInstanceOf(TransactionSystemException.class);
        assertThat(temporaryExports()).isEqualTo(before);
    }
}
