package com.mortisai.portrait;

import java.sql.Timestamp;
import java.time.Clock;
import org.slf4j.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.*;

@Service
public class PortraitCleanup {
    private static final Logger log = LoggerFactory.getLogger(PortraitCleanup.class);
    private final JdbcTemplate jdbc;
    private final PortraitStorage storage;
    private final Clock clock;

    public PortraitCleanup(JdbcTemplate jdbc, PortraitStorage storage, Clock clock) {
        this.jdbc = jdbc;
        this.storage = storage;
        this.clock = clock;
    }

    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public Portraits.CleanupResult run() {
        var rows = jdbc.queryForList(
                "SELECT storage_key FROM portrait_cleanup WHERE eligible_after<=? ORDER BY eligible_after,storage_key LIMIT 20 FOR UPDATE SKIP LOCKED",
                Timestamp.from(clock.instant()));
        int removed = 0;
        for (var row : rows) {
            String key = (String) row.get("storage_key");
            if (jdbc.queryForObject("SELECT count(*) FROM character_portraits WHERE storage_key=?", Integer.class, key)
                    == 0) {
                try {
                    storage.delete(key);
                    removed++;
                } catch (PortraitStorageException error) {
                    log.warn("Portrait cleanup deferred: storage unavailable");
                    continue;
                }
            }
            jdbc.update("DELETE FROM portrait_cleanup WHERE storage_key=?", key);
        }
        return new Portraits.CleanupResult(
                removed, jdbc.queryForObject("SELECT count(*) FROM portrait_cleanup", Integer.class));
    }
}
