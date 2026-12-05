package com.mortisai.chatarchive;

import com.mortisai.common.exception.*;
import com.mortisai.message.MessageRole;
import com.mortisai.message.dto.MessageResponse;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.*;

@Service
@Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
public class MessageWindow {
    public record Window(List<MessageResponse> messages, boolean hasOlder, boolean hasNewer) {}

    private record Anchor(UUID id, Instant createdAt) {}

    private final JdbcTemplate jdbc;
    private final com.mortisai.chatimage.ChatImageStore images;

    public MessageWindow(JdbcTemplate jdbc, com.mortisai.chatimage.ChatImageStore images) {
        this.jdbc = jdbc;
        this.images = images;
    }

    /** Adds sent images to user messages with one query per page. */
    private List<MessageResponse> withImages(List<MessageResponse> page) {
        var attached = images.forMessages(page.stream()
                .filter(m -> m.role() == MessageRole.USER)
                .map(MessageResponse::id)
                .toList());
        if (attached.isEmpty()) return page;
        return page.stream()
                .map(m -> attached.containsKey(m.id()) ? m.withImages(attached.get(m.id())) : m)
                .toList();
    }

    private static final String READ = """
            SELECT m.*, c.character_id IS NOT NULL OR g.progression_character_id IS NOT NULL AS character_reply,
                   g.request_id IS NOT NULL AS generated
            FROM messages m JOIN conversations c ON c.id=m.conversation_id
            LEFT JOIN chat_generations g ON g.conversation_id=m.conversation_id
                AND g.status='completed' AND g.assistant_message_id=m.id
            WHERE m.conversation_id=?
            """;
    private static final RowMapper<MessageResponse> MAP = (rs, n) -> new MessageResponse(
                    rs.getObject("id", UUID.class),
                    rs.getObject("conversation_id", UUID.class),
                    MessageRole.valueOf(rs.getString("role")),
                    rs.getString("content"),
                    rs.getTimestamp("created_at").toInstant())
            .present(rs.getBoolean("character_reply"), rs.getBoolean("generated"));

    public List<MessageResponse> list(UUID conversation) {
        com.mortisai.security.OwnerAccess.conversation(jdbc, conversation, false);
        return withImages(jdbc.query(READ + " ORDER BY m.created_at,m.id", MAP, conversation));
    }

    public Window get(UUID conversation, UUID target, UUID before, UUID after) {
        com.mortisai.security.OwnerAccess.conversation(jdbc, conversation, false);
        if ((target == null ? 0 : 1) + (before == null ? 0 : 1) + (after == null ? 0 : 1) > 1)
            throw new InvalidReferenceException("Choose one message window anchor.");
        UUID anchor = target != null ? target : before != null ? before : after;
        var result = new ArrayList<MessageResponse>();
        if (anchor == null) {
            result.addAll(query(conversation, null, "<", 100));
            Collections.reverse(result);
        } else {
            var pivot = jdbc
                    .query(
                            "SELECT created_at FROM messages WHERE conversation_id=? AND id=?",
                            (rs, n) -> new Anchor(anchor, rs.getTimestamp(1).toInstant()),
                            conversation,
                            anchor)
                    .stream()
                    .findFirst()
                    .orElseThrow(() -> new ResourceNotFoundException("Message"));
            if (target != null) {
                result.addAll(query(conversation, pivot, "<", 50));
                Collections.reverse(result);
                result.addAll(query(conversation, pivot, ">=", 50));
            } else if (before != null) {
                result.addAll(query(conversation, pivot, "<", 100));
                Collections.reverse(result);
            } else result.addAll(query(conversation, pivot, ">", 100));
        }
        return new Window(
                withImages(List.copyOf(result)),
                !result.isEmpty() && exists(conversation, result.getFirst(), "<"),
                !result.isEmpty() && exists(conversation, result.getLast(), ">"));
    }

    private List<MessageResponse> query(UUID conversation, Anchor pivot, String operator, int limit) {
        var args = new ArrayList<Object>();
        args.add(conversation);
        String sql = READ;
        if (pivot != null) {
            sql += " AND (m.created_at,m.id)" + operator + "(?,?)";
            args.add(Timestamp.from(pivot.createdAt()));
            args.add(pivot.id());
        }
        args.add(limit);
        return jdbc.query(
                sql + " ORDER BY m.created_at " + (operator.equals("<") ? "DESC,m.id DESC" : "ASC,m.id ASC")
                        + " LIMIT ?",
                MAP,
                args.toArray());
    }

    private boolean exists(UUID conversation, MessageResponse pivot, String operator) {
        return Boolean.TRUE.equals(jdbc.queryForObject(
                "SELECT EXISTS(SELECT 1 FROM messages WHERE conversation_id=? AND (created_at,id)" + operator
                        + "(?,?))",
                Boolean.class,
                conversation,
                Timestamp.from(pivot.createdAt()),
                pivot.id()));
    }
}
