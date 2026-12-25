package com.mortisai.gallery;

import com.mortisai.chatimage.ChatImageStorageException;
import java.sql.Timestamp;
import java.time.Clock;
import org.slf4j.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class GalleryCleanup {
    private static final Logger log = LoggerFactory.getLogger(GalleryCleanup.class);
    private static final int BATCH = 100;
    private final JdbcTemplate jdbc;
    private final GalleryStorage storage;
    private final Clock clock;

    public GalleryCleanup(JdbcTemplate jdbc, GalleryStorage storage, Clock clock) {
        this.jdbc = jdbc;
        this.storage = storage;
        this.clock = clock;
    }

    /** Deletes the files of deleted images and of uploads that never committed. Returns how many were removed. */
    @Scheduled(initialDelayString = "PT1M", fixedDelayString = "PT1M")
    @Transactional
    public int run() {
        var keys = jdbc.queryForList(
                "SELECT storage_key FROM gallery_image_cleanup WHERE eligible_after<=? ORDER BY eligible_after,storage_key LIMIT ? FOR UPDATE SKIP LOCKED",
                String.class,
                Timestamp.from(clock.instant()),
                BATCH);
        int removed = 0;
        for (String key : keys) {
            try {
                storage.delete(key);
                jdbc.update("DELETE FROM gallery_image_cleanup WHERE storage_key=?", key);
                removed++;
            } catch (ChatImageStorageException error) {
                // Let later objects make progress even when a full batch cannot be deleted.
                jdbc.update(
                        "UPDATE gallery_image_cleanup SET eligible_after=? WHERE storage_key=?",
                        Timestamp.from(clock.instant().plusSeconds(300)),
                        key);
                log.warn("Gallery cleanup deferred: storage unavailable");
            }
        }
        return removed;
    }
}
