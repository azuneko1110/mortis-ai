package com.mortisai.portrait;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import java.sql.Timestamp;
import java.time.Clock;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;

class PortraitCleanupTest {
    final JdbcTemplate jdbc = mock(JdbcTemplate.class);
    final PortraitStorage storage = mock(PortraitStorage.class);
    final String key = UUID.randomUUID().toString();

    void queue(int references) {
        when(jdbc.queryForList(startsWith("SELECT storage_key"), any(Timestamp.class)))
                .thenReturn(List.of(Map.of("storage_key", key)));
        when(jdbc.queryForObject(contains("FROM character_portraits"), eq(Integer.class), eq(key)))
                .thenReturn(references);
        when(jdbc.queryForObject("SELECT count(*) FROM portrait_cleanup", Integer.class))
                .thenReturn(1);
    }

    @Test
    void referencedFilesSurviveStaleCleanupRows() {
        queue(1);
        new PortraitCleanup(jdbc, storage, Clock.systemUTC()).run();
        verify(storage, never()).delete(anyString());
        verify(jdbc).update("DELETE FROM portrait_cleanup WHERE storage_key=?", key);
    }

    @Test
    void failedCleanupRetainsItsQueueRow() {
        queue(0);
        doThrow(new PortraitStorageException()).when(storage).delete(key);
        var result = new PortraitCleanup(jdbc, storage, Clock.systemUTC()).run();
        assertThat(result.removed()).isZero();
        assertThat(result.pending()).isEqualTo(1);
        verify(jdbc, never()).update("DELETE FROM portrait_cleanup WHERE storage_key=?", key);
    }
}
