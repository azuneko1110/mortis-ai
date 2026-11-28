package com.mortisai.chatarchive;

import com.mortisai.common.exception.InvalidReferenceException;
import com.mortisai.common.exception.ResourceNotFoundException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@Transactional(readOnly = true)
public class ChatSearch {
    public record Hit(
            UUID messageId,
            UUID conversationId,
            String conversationTitle,
            UUID characterId,
            String characterName,
            String messageRole,
            Instant createdAt,
            String previewText) {}

    public record Page(List<Hit> results, String nextCursor) {}

    record Position(Instant at, UUID id) {}

    private final JdbcTemplate jdbc;

    public ChatSearch(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    static InvalidReferenceException invalid() {
        return new InvalidReferenceException(
                "Use a nonblank query of at most 200 characters, a supported scope, page size 1–50 and a valid cursor.");
    }

    static String literal(String query) {
        return "%" + query.replace("!", "!!").replace("%", "!%").replace("_", "!_") + "%";
    }

    static String fingerprint(String query, String scope, UUID conversation) {
        try {
            return HexFormat.of()
                    .formatHex(MessageDigest.getInstance("SHA-256")
                            .digest((query + "\n" + scope + "\n" + conversation).getBytes(StandardCharsets.UTF_8)));
        } catch (Exception error) {
            throw new IllegalStateException(error);
        }
    }

    static String cursor(Position position, String fingerprint) {
        return Base64.getUrlEncoder()
                .withoutPadding()
                .encodeToString(
                        (position.at() + "|" + position.id() + "|" + fingerprint).getBytes(StandardCharsets.UTF_8));
    }

    static Position decode(String cursor, String fingerprint) {
        if (cursor == null) return null;
        try {
            if (cursor.length() > 512) throw invalid();
            String[] parts = new String(Base64.getUrlDecoder().decode(cursor), StandardCharsets.UTF_8).split("\\|", -1);
            if (parts.length != 3 || !parts[2].equals(fingerprint)) throw invalid();
            Instant at = Instant.parse(parts[0]);
            if (at.isBefore(Instant.parse("0001-01-01T00:00:00Z")) || at.isAfter(Instant.parse("9999-12-31T23:59:59Z")))
                throw invalid();
            return new Position(at, UUID.fromString(parts[1]));
        } catch (RuntimeException error) {
            throw invalid();
        }
    }

    public Page search(String q, String scope, UUID conversation, int limit, String cursor) {
        String query = q == null ? "" : q.strip();
        if (query.codePoints().allMatch(cp -> Character.isWhitespace(cp) || Character.isSpaceChar(cp))
                || query.codePointCount(0, query.length()) > 200
                || limit < 1
                || limit > 50
                || !Set.of("CURRENT_CONVERSATION", "ALL_CONVERSATIONS").contains(scope)) throw invalid();
        boolean current = scope.equals("CURRENT_CONVERSATION");
        if (current && conversation != null) com.mortisai.security.OwnerAccess.conversation(jdbc, conversation, false);
        if (current && conversation == null || !current && conversation != null) throw invalid();
        if (current
                && jdbc.queryForObject("SELECT count(*) FROM conversations WHERE id=?", Integer.class, conversation)
                        == 0) throw new ResourceNotFoundException("Conversation");
        String fingerprint = fingerprint(query + "\n" + com.mortisai.security.CurrentUser.id(), scope, conversation);
        Position position = decode(cursor, fingerprint);
        jdbc.execute("SET LOCAL statement_timeout = '3000'");
        String sql =
                "SELECT m.id,m.conversation_id,c.title,c.character_id,ch.name,m.role,m.created_at,substring(m.content from greatest(1,strpos(lower(m.content),lower(?))-10) for 220) AS preview FROM messages m JOIN conversations c ON c.id=m.conversation_id LEFT JOIN characters ch ON ch.id=c.character_id WHERE c.owner_id=? AND lower(m.content) LIKE lower(?) ESCAPE '!'";
        var args = new ArrayList<Object>(List.of(query, com.mortisai.security.CurrentUser.id(), literal(query)));
        if (current) {
            sql += " AND m.conversation_id=?";
            args.add(conversation);
        }
        if (position != null) {
            sql += " AND (m.created_at,m.id)<(?,?)";
            args.add(Timestamp.from(position.at()));
            args.add(position.id());
        }
        sql += " ORDER BY m.created_at DESC,m.id DESC LIMIT ?";
        args.add(limit + 1);
        var rows = jdbc.query(
                sql,
                (rs, n) -> new Hit(
                        rs.getObject("id", UUID.class),
                        rs.getObject("conversation_id", UUID.class),
                        rs.getString("title"),
                        rs.getObject("character_id", UUID.class),
                        rs.getString("name"),
                        rs.getString("role"),
                        rs.getTimestamp("created_at").toInstant(),
                        rs.getString("preview")),
                args.toArray());
        boolean more = rows.size() > limit;
        var hits = List.copyOf(rows.subList(0, Math.min(limit, rows.size())));
        var last = hits.isEmpty() ? null : hits.getLast();
        return new Page(hits, more ? cursor(new Position(last.createdAt(), last.messageId()), fingerprint) : null);
    }
}
