package com.mortisai.publication;

import static com.mortisai.publication.PublicCharacters.*;

import com.mortisai.character.*;
import com.mortisai.common.exception.*;
import com.mortisai.guest.GuestUsage;
import com.mortisai.lore.Lore;
import com.mortisai.portrait.*;
import com.mortisai.security.CurrentUser;
import java.sql.Timestamp;
import java.time.*;
import java.time.temporal.ChronoUnit;
import java.util.*;
import org.springframework.jdbc.core.*;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.ObjectMapper;

@Service
@Transactional(readOnly = true)
public class PublicationStore {
    static final int PAGE_SIZE = 24;
    private final JdbcTemplate jdbc;
    private final ObjectMapper json;
    private final Clock clock;
    private final PortraitStore portraits;
    private final GuestUsage guests;

    public PublicationStore(
            JdbcTemplate jdbc, ObjectMapper json, Clock clock, PortraitStore portraits, GuestUsage guests) {
        this.guests = guests;
        this.jdbc = jdbc;
        this.json = json;
        this.clock = clock;
        this.portraits = portraits;
    }

    /** Null for visitors who are not signed in; nothing is theirs. */
    private static UUID viewer() {
        return CurrentUser.optional().map(CurrentUser.Identity::id).orElse(null);
    }

    /** Newest publication first. */
    public Page page(String cursor) {
        var args = new ArrayList<Object>();
        args.add(viewer());
        String after = "";
        if (cursor != null) {
            after = " AND (c.published_at,c.id)<(?,?)";
            args.addAll(position(cursor));
        }
        args.add(PAGE_SIZE + 1);
        var items = jdbc.query(
                """
                SELECT c.id,c.name,c.description,c.avatar,c.published_at,u.display_name,c.owner_id IS NOT DISTINCT FROM ?::uuid AS mine,p.id AS portrait_id
                FROM characters c JOIN app_users u ON u.id=c.owner_id
                LEFT JOIN character_portraits p ON p.character_id=c.id AND p.expression='DEFAULT'
                WHERE c.published_at IS NOT NULL AND u.status='ACTIVE'
                """ + after + " ORDER BY c.published_at DESC,c.id DESC LIMIT ?",
                (rs, n) -> new Card(
                        rs.getObject("id", UUID.class),
                        rs.getString("name"),
                        rs.getString("description"),
                        rs.getString("avatar"),
                        rs.getString("display_name"),
                        rs.getBoolean("mine"),
                        rs.getTimestamp("published_at").toInstant(),
                        rs.getObject("portrait_id", UUID.class)),
                args.toArray());
        String next = null;
        if (items.size() > PAGE_SIZE) {
            items.removeLast();
            next = items.getLast().publishedAt() + "|" + items.getLast().id();
        }
        return new Page(items, next);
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
            throw new InvalidReferenceException("Invalid public character cursor.");
        }
    }

    public Detail get(UUID id) {
        var published = portraits.listPublished(id).stream()
                .map(row -> new Portrait(row.metadata().id(), row.metadata().expression()))
                .toList();
        var lore = jdbc.query(
                "SELECT * FROM character_lore_entries WHERE character_id=? AND enabled ORDER BY priority DESC,id LIMIT 200",
                (rs, n) -> new LoreEntry(
                        rs.getObject("id", UUID.class),
                        rs.getString("name"),
                        rs.getString("content"),
                        List.of(json.readValue(rs.getString("keywords"), String[].class)),
                        Lore.Category.valueOf(rs.getString("category")),
                        Lore.Canon.valueOf(rs.getString("canon_type")),
                        Lore.Mode.valueOf(rs.getString("activation_mode")),
                        rs.getInt("priority")),
                id);
        // Checked last and in one statement, so nothing read above is returned after an unpublish.
        return jdbc
                .query(
                        """
                        SELECT c.*,u.display_name,c.owner_id IS NOT DISTINCT FROM ?::uuid AS mine
                        FROM characters c JOIN app_users u ON u.id=c.owner_id
                        WHERE c.id=? AND c.published_at IS NOT NULL AND u.status='ACTIVE'
                        """,
                        (rs, n) -> new Detail(
                                rs.getObject("id", UUID.class),
                                rs.getString("name"),
                                rs.getString("description"),
                                rs.getString("avatar"),
                                rs.getString("personality"),
                                rs.getString("system_prompt"),
                                List.of(json.readValue(rs.getString("example_dialogues"), ExampleDialogue[].class)),
                                InitiativeLevel.valueOf(rs.getString("initiative")),
                                ExpressionStyle.valueOf(rs.getString("expression_style")),
                                ResponseLength.valueOf(rs.getString("response_length")),
                                rs.getBoolean("internal_monologue_enabled"),
                                rs.getString("display_name"),
                                rs.getBoolean("mine"),
                                rs.getTimestamp("published_at").toInstant(),
                                published,
                                lore),
                        viewer(),
                        id)
                .stream()
                .findFirst()
                .orElseThrow(() -> new ResourceNotFoundException("Character"));
    }

    /** The caller's newest copy of this public character. */
    public Optional<UUID> copyOf(UUID source) {
        return jdbc
                .queryForList(
                        "SELECT id FROM characters WHERE copied_from_id=? AND owner_id=? ORDER BY created_at DESC,id DESC LIMIT 1",
                        UUID.class,
                        source,
                        CurrentUser.id())
                .stream()
                .findFirst();
    }

    public Optional<UUID> latestConversation(UUID character) {
        return jdbc
                .queryForList(
                        "SELECT id FROM conversations WHERE character_id=? AND owner_id=? ORDER BY updated_at DESC,id DESC LIMIT 1",
                        UUID.class,
                        character,
                        CurrentUser.id())
                .stream()
                .findFirst();
    }

    /** Creates the copy and claims its already written portrait files, or nothing at all. */
    @Transactional
    public void insertCopy(UUID source, UUID copy, Map<Portraits.ObjectRow, String> files) {
        guests.requireCharacterRoom();
        var at = Timestamp.from(clock.instant().truncatedTo(ChronoUnit.MICROS));
        // The share lock keeps the source published, and its settings unchanged, until this commits.
        if (jdbc.queryForList("""
                        SELECT c.id FROM characters c JOIN app_users u ON u.id=c.owner_id
                        WHERE c.id=? AND c.published_at IS NOT NULL AND u.status='ACTIVE' FOR SHARE OF c
                        """, source).isEmpty()) throw new ResourceNotFoundException("Character");
        jdbc.update("""
                INSERT INTO characters(id,owner_id,name,description,avatar,personality,system_prompt,example_dialogues,initiative,
                    expression_style,response_length,internal_monologue_enabled,expression_variants_enabled,copied_from_author,copied_from_id,
                    created_at,updated_at)
                SELECT ?,?,c.name,c.description,c.avatar,c.personality,c.system_prompt,c.example_dialogues,c.initiative,
                    c.expression_style,c.response_length,c.internal_monologue_enabled,c.expression_variants_enabled,
                    u.display_name,c.id,?,?
                FROM characters c JOIN app_users u ON u.id=c.owner_id WHERE c.id=?
                """, copy, CurrentUser.id(), at, at, source);
        jdbc.update("""
                INSERT INTO character_lore_entries(id,character_id,name,content,keywords,category,canon_type,activation_mode,
                    priority,enabled,created_at,updated_at)
                SELECT gen_random_uuid(),?,name,content,keywords,category,canon_type,activation_mode,priority,TRUE,?,?
                FROM character_lore_entries WHERE character_id=? AND enabled
                """, copy, at, at, source);
        files.forEach((row, key) -> portraits.insertCopy(copy, row.metadata(), key));
    }

    /** Administrators can hide a public character, never change or delete it. */
    @Transactional
    public void takeDown(UUID id) {
        if (jdbc.update("UPDATE characters SET published_at=NULL WHERE id=? AND published_at IS NOT NULL", id) != 1)
            throw new ResourceNotFoundException("Character");
    }
}
