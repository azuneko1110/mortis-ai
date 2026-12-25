package com.mortisai.gallery;

import com.mortisai.chatimage.ChatImageStorageException;
import com.mortisai.common.exception.*;
import com.mortisai.security.CurrentUser;
import java.sql.Timestamp;
import java.time.*;
import java.util.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.*;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Everyone, signed in or not, can read every image. Only its uploader and administrators can delete one. */
@Service
@Transactional(readOnly = true)
public class GalleryStore {
    static final int PAGE_SIZE = 50;
    /** A reserved upload that has not committed within this time is removed. */
    static final Duration RESERVATION = Duration.ofHours(1);

    public record Row(GalleryImage image, String storageKey, int fileSize, int thumbnailSize, String thumbnailType) {}

    /** {@code focused} is the requested image when it lies outside this page. */
    public record Page(List<GalleryImage> items, String nextCursor, int total, GalleryImage focused) {}

    private final JdbcTemplate jdbc;
    private final Clock clock;
    private final long maxBytes;

    public GalleryStore(
            JdbcTemplate jdbc, Clock clock, @Value("${mortis.gallery.max-bytes:1073741824}") long maxBytes) {
        this.jdbc = jdbc;
        this.clock = clock;
        this.maxBytes = maxBytes;
    }

    private static boolean canDelete(UUID owner) {
        return CurrentUser.optional()
                .filter(user -> user.admin() || user.id().equals(owner))
                .isPresent();
    }

    private static final RowMapper<Row> ROW = (rs, n) -> new Row(
            new GalleryImage(
                    rs.getObject("id", UUID.class),
                    rs.getString("content_type"),
                    rs.getInt("width"),
                    rs.getInt("height"),
                    rs.getTimestamp("created_at").toInstant(),
                    canDelete(rs.getObject("owner_id", UUID.class))),
            rs.getString("storage_key"),
            rs.getInt("file_size"),
            rs.getInt("thumbnail_size"),
            rs.getString("thumbnail_type"));

    private Optional<Row> lookup(UUID id) {
        return jdbc.query("SELECT * FROM gallery_images WHERE id=?", ROW, id).stream()
                .findFirst();
    }

    public Row find(UUID id) {
        return lookup(id).orElseThrow(() -> new ResourceNotFoundException("Image"));
    }

    /** Newest first. */
    public Page page(String cursor, UUID imageId) {
        var args = new ArrayList<Object>();
        String after = "";
        if (cursor != null) {
            after = " WHERE (created_at,id)<(?,?)";
            args.addAll(position(cursor));
        }
        args.add(PAGE_SIZE + 1);
        var items = new ArrayList<>(jdbc
                .query(
                        "SELECT * FROM gallery_images" + after + " ORDER BY created_at DESC,id DESC LIMIT ?",
                        ROW,
                        args.toArray())
                .stream()
                .map(Row::image)
                .toList());
        String next = null;
        if (items.size() > PAGE_SIZE) {
            items.removeLast();
            next = items.getLast().createdAt() + "|" + items.getLast().id();
        }
        int total = jdbc.queryForObject("SELECT count(*) FROM gallery_images", Integer.class);
        var focused =
                imageId == null || items.stream().anyMatch(item -> item.id().equals(imageId))
                        ? null
                        : lookup(imageId).map(Row::image).orElse(null);
        return new Page(items, next, total, focused);
    }

    private static List<Object> position(String cursor) {
        try {
            var fields = cursor.split("[|]", -1);
            if (cursor.length() > 80 || fields.length != 2) throw new IllegalArgumentException();
            var at = Instant.parse(fields[0]);
            if (at.isBefore(Instant.EPOCH) || at.isAfter(Instant.parse("9999-12-31T23:59:59.999999Z")))
                throw new IllegalArgumentException();
            return List.of(Timestamp.from(at), UUID.fromString(fields[1]));
        } catch (RuntimeException invalid) {
            throw new InvalidReferenceException("Invalid gallery cursor.");
        }
    }

    /** Reserves a storage key before its files exist, so a crash mid-upload still gets cleaned up. */
    @Transactional
    public void reserve(String key, long bytes) {
        requireSpace(CurrentUser.id(), bytes);
        jdbc.update(
                "INSERT INTO gallery_image_cleanup(storage_key,eligible_after) VALUES (?,?)",
                key,
                Timestamp.from(clock.instant().plus(RESERVATION)));
    }

    private void requireSpace(UUID owner, long bytes) {
        long used = jdbc.queryForObject(
                "SELECT COALESCE(sum(file_size::bigint+thumbnail_size),0) FROM gallery_images WHERE owner_id=?",
                Long.class,
                owner);
        if (used + bytes > maxBytes) throw new GalleryFull();
    }

    @Transactional
    public GalleryImage insert(String key, GalleryImages.Encoded image) {
        UUID owner = CurrentUser.id();
        // Serializes this owner's inserts, so parallel uploads cannot pass the limit together.
        jdbc.queryForObject(
                "SELECT id FROM app_users WHERE id=? FOR NO KEY UPDATE", (rs, n) -> rs.getObject(1, UUID.class), owner);
        requireSpace(owner, (long) image.bytes().length + image.thumbnail().length);
        // Cleanup holds the same row lock: an expired reservation cannot commit missing files.
        if (jdbc.update("DELETE FROM gallery_image_cleanup WHERE storage_key=?", key) != 1)
            throw new ChatImageStorageException();
        return jdbc.queryForObject(
                        "INSERT INTO gallery_images(id,owner_id,storage_key,content_type,thumbnail_type,file_size,thumbnail_size,width,height,created_at) VALUES (?,?,?,?,?,?,?,?,?,?) RETURNING *",
                        ROW,
                        UUID.randomUUID(),
                        owner,
                        key,
                        image.contentType(),
                        image.thumbnailType(),
                        image.bytes().length,
                        image.thumbnail().length,
                        image.width(),
                        image.height(),
                        Timestamp.from(clock.instant()))
                .image();
    }

    @Transactional
    public void failed(String key) {
        jdbc.update(
                "UPDATE gallery_image_cleanup SET eligible_after=? WHERE storage_key=?",
                Timestamp.from(clock.instant()),
                key);
    }

    /** Removes the row now; the minute sweep removes its files. */
    @Transactional
    public void delete(UUID id) {
        var keys = jdbc.queryForList(
                "DELETE FROM gallery_images WHERE id=? AND (owner_id=? OR ?) RETURNING storage_key",
                String.class,
                id,
                CurrentUser.id(),
                CurrentUser.identity().admin());
        if (keys.isEmpty()) throw new ResourceNotFoundException("Image");
        jdbc.update(
                "INSERT INTO gallery_image_cleanup(storage_key,eligible_after) VALUES (?,?)",
                keys.getFirst(),
                Timestamp.from(clock.instant()));
    }
}
