package com.mortisai.chatimage;

import com.mortisai.common.exception.*;
import com.mortisai.message.dto.MessageImage;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Duration;
import java.util.*;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.jdbc.core.*;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@Transactional(readOnly = true)
public class ChatImageStore {
    /** An upload no message has claimed within this time is removed. */
    public static final Duration PENDING_LIFETIME = Duration.ofHours(1);
    /** Images a conversation may hold before they are sent; bounds storage an idle client can occupy. */
    public static final int MAX_PENDING = 8;
    /** Images one message may carry. */
    public static final int MAX_PER_MESSAGE = 4;

    public record Row(MessageImage image, String storageKey, int fileSize, Integer thumbnailSize) {}

    public record Changed() {}

    private final JdbcTemplate jdbc;
    private final Clock clock;
    private final ApplicationEventPublisher events;

    public ChatImageStore(JdbcTemplate jdbc, Clock clock, ApplicationEventPublisher events) {
        this.jdbc = jdbc;
        this.clock = clock;
        this.events = events;
    }

    public void require(UUID conversation, boolean lock) {
        com.mortisai.security.OwnerAccess.conversation(jdbc, conversation, lock);
    }

    private static final RowMapper<Row> ROW = (rs, n) -> new Row(
            new MessageImage(
                    rs.getObject("id", UUID.class),
                    rs.getString("content_type"),
                    rs.getInt("width"),
                    rs.getInt("height")),
            rs.getString("storage_key"),
            rs.getInt("file_size"),
            (Integer) rs.getObject("thumbnail_size"));

    public Row find(UUID conversation, UUID id) {
        require(conversation, false);
        return jdbc
                .query(
                        "SELECT * FROM message_images WHERE id=? AND conversation_id=? AND (message_id IS NOT NULL OR created_at>?)",
                        ROW,
                        id,
                        conversation,
                        Timestamp.from(clock.instant().minus(PENDING_LIFETIME)))
                .stream()
                .findFirst()
                .orElseThrow(() -> new ResourceNotFoundException("Image"));
    }

    /** Reserves a storage key before its files exist, so a crash mid-upload still gets cleaned up. */
    @Transactional
    public void reserve(UUID conversation, String key) {
        require(conversation, true);
        checkPendingLimit(conversation);
        reserveKey(key);
    }

    private void checkPendingLimit(UUID conversation) {
        Integer pending = jdbc.queryForObject(
                "SELECT count(*) FROM message_images WHERE conversation_id=? AND message_id IS NULL AND created_at>?",
                Integer.class,
                conversation,
                Timestamp.from(clock.instant().minus(PENDING_LIFETIME)));
        if (pending != null && pending >= MAX_PENDING)
            throw new InvalidReferenceException("Send or remove the images already attached first.");
    }

    private void reserveKey(String key) {
        int inserted = jdbc.update(
                "INSERT INTO chat_image_cleanup(storage_key,eligible_after) SELECT ?,? WHERE NOT EXISTS (SELECT 1 FROM message_images WHERE storage_key=?)",
                key,
                Timestamp.from(clock.instant().plus(PENDING_LIFETIME)),
                key);
        if (inserted != 1) throw new ChatImageStorageException();
    }

    @Transactional
    public MessageImage insert(UUID conversation, String key, ChatImages.Encoded image) {
        require(conversation, true);
        // A different reserved upload may have committed while we wrote the files.
        checkPendingLimit(conversation);
        // Cleanup holds the same row lock: an expired reservation cannot commit missing files.
        if (jdbc.update("DELETE FROM chat_image_cleanup WHERE storage_key=?", key) != 1)
            throw new ChatImageStorageException();
        UUID id = UUID.randomUUID();
        jdbc.update(
                "INSERT INTO message_images(id,conversation_id,storage_key,content_type,file_size,thumbnail_size,width,height,created_at) VALUES (?,?,?,?,?,?,?,?,?)",
                id,
                conversation,
                key,
                image.contentType(),
                image.bytes().length,
                image.thumbnail() == null ? null : image.thumbnail().length,
                image.width(),
                image.height(),
                Timestamp.from(clock.instant()));
        return new MessageImage(id, image.contentType(), image.width(), image.height());
    }

    @Transactional
    public void failed(String key) {
        jdbc.update(
                "UPDATE chat_image_cleanup SET eligible_after=? WHERE storage_key=?",
                Timestamp.from(clock.instant()),
                key);
        events.publishEvent(new Changed());
    }

    private void retire(String key) {
        jdbc.update(
                "INSERT INTO chat_image_cleanup(storage_key,eligible_after) VALUES (?,?) ON CONFLICT(storage_key) DO UPDATE SET eligible_after=excluded.eligible_after",
                key,
                Timestamp.from(clock.instant()));
    }

    /** Removes an upload that was never sent. Sent images stay with their message. */
    @Transactional
    public void deletePending(UUID conversation, UUID id) {
        require(conversation, true);
        var keys = jdbc.queryForList(
                "DELETE FROM message_images WHERE id=? AND conversation_id=? AND message_id IS NULL RETURNING storage_key",
                String.class,
                id,
                conversation);
        if (keys.isEmpty()) throw new ResourceNotFoundException("Image");
        keys.forEach(this::retire);
        events.publishEvent(new Changed());
    }

    /**
     * Claims pending uploads for a new user message, in the given order. Must run in the transaction that creates the
     * message, after the conversation is locked.
     */
    @Transactional
    public List<MessageImage> attach(UUID conversation, UUID message, List<UUID> ids) {
        if (ids.size() > MAX_PER_MESSAGE || new HashSet<>(ids).size() != ids.size())
            throw new InvalidReferenceException("Attach at most four different images.");
        var cutoff = Timestamp.from(clock.instant().minus(PENDING_LIFETIME));
        for (int i = 0; i < ids.size(); i++) {
            int updated = jdbc.update(
                    "UPDATE message_images SET message_id=?,position=? WHERE id=? AND conversation_id=? AND message_id IS NULL AND created_at>?",
                    message,
                    i,
                    ids.get(i),
                    conversation,
                    cutoff);
            if (updated != 1) throw new InvalidReferenceException("An attached image is no longer available.");
        }
        return forMessages(List.of(message)).getOrDefault(message, List.of());
    }

    /** Images of the given messages, in their sent order. Callers have already checked conversation access. */
    public Map<UUID, List<MessageImage>> forMessages(Collection<UUID> messages) {
        if (messages.isEmpty()) return Map.of();
        var result = new HashMap<UUID, List<MessageImage>>();
        var ids = List.copyOf(new LinkedHashSet<>(messages));
        // Message windows are at most a few hundred rows, so one bounded IN list per page is enough.
        for (int start = 0; start < ids.size(); start += 500) {
            var page = ids.subList(start, Math.min(ids.size(), start + 500));
            jdbc.query(
                    "SELECT * FROM message_images WHERE message_id IN ("
                            + String.join(",", Collections.nCopies(page.size(), "?"))
                            + ") ORDER BY message_id,position",
                    (RowCallbackHandler) rs -> {
                        UUID message = rs.getObject("message_id", UUID.class);
                        result.computeIfAbsent(message, k -> new ArrayList<>())
                                .add(ROW.mapRow(rs, 0).image());
                    },
                    page.toArray());
        }
        return result;
    }

    /** Stored rows of one message, for building model input. Checks that the current user owns it. */
    public List<Row> rows(UUID conversation, UUID message) {
        require(conversation, false);
        return jdbc.query(
                "SELECT * FROM message_images WHERE conversation_id=? AND message_id=? ORDER BY position",
                ROW,
                conversation,
                message);
    }

    /** Queues every file of a conversation that is about to be deleted; rows go with the conversation. */
    @Transactional
    public void deletingConversation(UUID conversation) {
        require(conversation, true);
        retireLockedConversations(List.of(conversation));
    }

    /** Call before cascading the deletion, in the transaction holding the owned conversation locks. */
    @Transactional(propagation = org.springframework.transaction.annotation.Propagation.MANDATORY, readOnly = false)
    public void retireLockedConversations(List<UUID> conversations) {
        if (conversations.isEmpty()) return;
        var sql = new org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate(jdbc);
        for (int start = 0; start < conversations.size(); start += 500) {
            sql.update(
                    """
                    INSERT INTO chat_image_cleanup(storage_key,eligible_after)
                    SELECT storage_key,:now FROM message_images WHERE conversation_id IN (:ids)
                    ON CONFLICT(storage_key) DO UPDATE SET eligible_after=excluded.eligible_after
                    """,
                    Map.of(
                            "now",
                            Timestamp.from(clock.instant()),
                            "ids",
                            conversations.subList(start, Math.min(start + 500, conversations.size()))));
        }
        events.publishEvent(new Changed());
    }
}
