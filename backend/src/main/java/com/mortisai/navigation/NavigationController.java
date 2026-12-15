package com.mortisai.navigation;

import com.mortisai.common.exception.InvalidReferenceException;
import com.mortisai.conversation.dto.ConversationResponse;
import com.mortisai.security.CurrentUser;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

/** Compact, bounded navigation reads. Full documents are fetched separately by the detail routes. */
@RestController
@RequestMapping("/api/v1/navigation")
@Transactional(readOnly = true)
public class NavigationController {
    private static final int SIZE = 50;
    private final JdbcTemplate jdbc;
    private final boolean imagesEnabled;

    public NavigationController(
            JdbcTemplate jdbc,
            @org.springframework.beans.factory.annotation.Value("${mortis.chat-images.enabled:true}")
                    boolean imagesEnabled) {
        this.jdbc = jdbc;
        this.imagesEnabled = imagesEnabled;
    }

    public record Card(
            UUID id, String name, String description, String avatar, Instant createdAt, UUID latestConversationId) {}

    public record Cards(List<Card> items, String nextCursor, Card focused) {}

    public record Chats(
            List<ConversationResponse> items, String nextCursor, ConversationResponse focused, boolean imagesEnabled) {}

    private record Cursor(Instant at, UUID id) {
        static Cursor parse(String value) {
            try {
                if (value.length() > 80) throw new IllegalArgumentException();
                var fields = value.split("[|]", -1);
                if (fields.length != 2) throw new IllegalArgumentException();
                var at = Instant.parse(fields[0]);
                if (at.isBefore(Instant.parse("0001-01-01T00:00:00Z"))
                        || at.isAfter(Instant.parse("9999-12-31T23:59:59.999999Z")))
                    throw new IllegalArgumentException();
                return new Cursor(at, UUID.fromString(fields[1]));
            } catch (RuntimeException invalid) {
                throw new InvalidReferenceException("Invalid navigation cursor.");
            }
        }
    }

    private <T> List<T> page(String sql, String order, String cursor, RowMapper<T> mapper) {
        var args = new ArrayList<Object>();
        args.add(CurrentUser.id());
        if (cursor != null) {
            var position = Cursor.parse(cursor);
            sql += " AND (" + order + ",c.id)<(?,?)";
            args.add(Timestamp.from(position.at()));
            args.add(position.id());
        }
        sql += " ORDER BY " + order + " DESC,c.id DESC LIMIT ?";
        args.add(SIZE + 1);
        return jdbc.query(sql, mapper, args.toArray());
    }

    // Resolve Continue independently of how many conversation pages are currently open.
    private static final String CARDS = """
            SELECT c.id,c.name,c.description,c.avatar,c.created_at,
                (SELECT v.id FROM conversations v WHERE v.character_id=c.id AND v.owner_id=c.owner_id
                 ORDER BY v.updated_at DESC,v.id DESC LIMIT 1) AS latest
            FROM characters c WHERE c.owner_id=?
            """;
    private static final RowMapper<Card> CARD = (rs, n) -> new Card(
            rs.getObject("id", UUID.class),
            rs.getString("name"),
            rs.getString("description"),
            rs.getString("avatar"),
            rs.getTimestamp("created_at").toInstant(),
            rs.getObject("latest", UUID.class));

    @GetMapping("/characters")
    public Cards cards(
            @RequestParam(required = false) String cursor,
            @RequestParam(required = false) UUID characterId,
            @RequestParam(required = false) UUID conversationId) {
        var items = page(CARDS, "c.created_at", cursor, CARD);
        String next = null;
        if (items.size() > SIZE) {
            items.removeLast();
            next = items.getLast().createdAt() + "|" + items.getLast().id();
        }
        Card focused = null;
        if (characterId != null && items.stream().noneMatch(c -> c.id().equals(characterId))) {
            focused = jdbc.query(CARDS + " AND c.id=?", CARD, CurrentUser.id(), characterId).stream()
                    .findFirst()
                    .orElse(null);
        } else if (conversationId != null) {
            focused = jdbc
                    .query(
                            CARDS
                                    + " AND c.id=(SELECT character_id FROM conversations WHERE owner_id=c.owner_id AND id=?)",
                            CARD,
                            CurrentUser.id(),
                            conversationId)
                    .stream()
                    .findFirst()
                    .orElse(null);
        }
        return new Cards(items, next, focused);
    }

    private static final String CHATS =
            "SELECT c.id,c.title,c.character_id,c.created_at,c.updated_at FROM conversations c WHERE c.owner_id=?";
    private static final RowMapper<ConversationResponse> CHAT = (rs, n) -> new ConversationResponse(
            rs.getObject("id", UUID.class),
            rs.getString("title"),
            rs.getObject("character_id", UUID.class),
            rs.getTimestamp("created_at").toInstant(),
            rs.getTimestamp("updated_at").toInstant());

    @GetMapping("/conversations")
    public Chats chats(
            @RequestParam(required = false) String cursor, @RequestParam(required = false) UUID conversationId) {
        var items = page(CHATS, "c.updated_at", cursor, CHAT);
        String next = null;
        if (items.size() > SIZE) {
            items.removeLast();
            next = items.getLast().updatedAt() + "|" + items.getLast().id();
        }
        var focused = conversationId != null && items.stream().noneMatch(c -> c.id().equals(conversationId))
                ? jdbc.query(CHATS + " AND c.id=?", CHAT, CurrentUser.id(), conversationId).stream()
                        .findFirst()
                        .orElse(null)
                : null;
        return new Chats(items, next, focused, imagesEnabled);
    }
}
