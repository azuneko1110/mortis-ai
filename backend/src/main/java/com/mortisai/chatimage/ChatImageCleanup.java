package com.mortisai.chatimage;

import java.sql.Timestamp;
import java.time.Clock;
import org.slf4j.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.*;

@Service
public class ChatImageCleanup {
    private static final Logger log = LoggerFactory.getLogger(ChatImageCleanup.class);
    private final JdbcTemplate jdbc;
    private final ChatImageStorage storage;
    private final Clock clock;

    public ChatImageCleanup(JdbcTemplate jdbc, ChatImageStorage storage, Clock clock) {
        this.jdbc = jdbc;
        this.storage = storage;
        this.clock = clock;
    }

    public record Result(int removed, int pending) {}

    /** Expires unsent uploads, then deletes the files of up to 50 retired objects that no row references. */
    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public Result run() {
        var now = Timestamp.from(clock.instant());
        jdbc.queryForList(
                        "DELETE FROM message_images WHERE id IN (SELECT id FROM message_images WHERE message_id IS NULL AND created_at<=? ORDER BY created_at LIMIT 50 FOR UPDATE SKIP LOCKED) RETURNING storage_key",
                        String.class,
                        Timestamp.from(clock.instant().minus(ChatImageStore.PENDING_LIFETIME)))
                .forEach(key -> jdbc.update(
                        "INSERT INTO chat_image_cleanup(storage_key,eligible_after) VALUES (?,?) ON CONFLICT(storage_key) DO UPDATE SET eligible_after=excluded.eligible_after",
                        key,
                        now));
        var keys = jdbc.queryForList(
                "SELECT storage_key FROM chat_image_cleanup WHERE eligible_after<=? ORDER BY eligible_after,storage_key LIMIT 50 FOR UPDATE SKIP LOCKED",
                String.class,
                now);
        int removed = 0;
        for (String key : keys) {
            if (jdbc.queryForObject("SELECT count(*) FROM message_images WHERE storage_key=?", Integer.class, key)
                    == 0) {
                try {
                    storage.delete(key);
                    removed++;
                } catch (ChatImageStorageException error) {
                    // Let later objects make progress even when a full batch cannot be deleted.
                    jdbc.update(
                            "UPDATE chat_image_cleanup SET eligible_after=? WHERE storage_key=?",
                            Timestamp.from(clock.instant().plusSeconds(300)),
                            key);
                    log.warn("Chat image cleanup deferred: storage unavailable");
                    continue;
                }
            }
            jdbc.update("DELETE FROM chat_image_cleanup WHERE storage_key=?", key);
        }
        return new Result(removed, jdbc.queryForObject("SELECT count(*) FROM chat_image_cleanup", Integer.class));
    }
}
