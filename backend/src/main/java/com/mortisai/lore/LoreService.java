package com.mortisai.lore;

import static com.mortisai.lore.Lore.*;

import com.mortisai.common.exception.*;
import java.sql.Timestamp;
import java.time.Clock;
import java.util.*;
import org.springframework.jdbc.core.*;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.ObjectMapper;

@Service
@Transactional(readOnly = true)
public class LoreService {
    public static final int ENTRY_LIMIT = 200;
    private final JdbcTemplate jdbc;
    private final ObjectMapper json;
    private final Clock clock;

    public LoreService(JdbcTemplate jdbc, ObjectMapper json, Clock clock) {
        this.jdbc = jdbc;
        this.json = json;
        this.clock = clock;
    }

    private void require(UUID character, boolean lock) {
        com.mortisai.security.OwnerAccess.character(jdbc, character, lock);
    }

    public void authorize(UUID character) {
        require(character, false);
    }

    private RowMapper<Entry> mapper() {
        return (rs, n) -> new Entry(
                rs.getObject("id", UUID.class),
                rs.getObject("character_id", UUID.class),
                rs.getString("name"),
                rs.getString("content"),
                json.readTree(rs.getString("keywords"))
                        .valueStream()
                        .map(v -> v.asText())
                        .toList(),
                Category.valueOf(rs.getString("category")),
                Canon.valueOf(rs.getString("canon_type")),
                Mode.valueOf(rs.getString("activation_mode")),
                rs.getInt("priority"),
                rs.getBoolean("enabled"),
                rs.getTimestamp("created_at").toInstant(),
                rs.getTimestamp("updated_at").toInstant(),
                rs.getLong("version"));
    }

    public List<Entry> list(UUID character) {
        require(character, false);
        return jdbc.query(
                "SELECT * FROM character_lore_entries WHERE character_id=? ORDER BY priority DESC,id LIMIT 200",
                mapper(),
                character);
    }

    public Entry get(UUID character, UUID id) {
        require(character, false);
        return find(character, id);
    }

    private Entry find(UUID character, UUID id) {
        var rows = jdbc.query(
                "SELECT * FROM character_lore_entries WHERE character_id=? AND id=?", mapper(), character, id);
        if (rows.isEmpty()) throw new ResourceNotFoundException("Lore entry");
        return rows.getFirst();
    }

    public static Input normalize(Input input) {
        if (input.name() == null
                || input.content() == null
                || input.name().isBlank()
                || input.content().isBlank()
                || input.name().length() > 120
                || input.content().length() > 8000
                || input.name().indexOf(0) >= 0
                || input.content().indexOf(0) >= 0)
            throw new InvalidReferenceException("Lore name or content is invalid.");
        var keywords = new LinkedHashMap<String, String>();
        if (input.keywords() != null) {
            if (input.keywords().size() > 20) throw new InvalidReferenceException("At most 20 keywords are supported.");
            for (String value : input.keywords()) {
                if (value == null || value.length() > 100 || value.indexOf(0) >= 0)
                    throw new InvalidReferenceException("Invalid lore keyword.");
                String normalized = LoreMatcher.whitespace(value);
                if (normalized.isBlank() || normalized.length() > 100)
                    throw new InvalidReferenceException("Invalid lore keyword.");
                keywords.putIfAbsent(LoreMatcher.normalize(normalized), normalized);
            }
        }
        Mode mode = input.activationMode() == null ? Mode.KEYWORD : input.activationMode();
        if (mode == Mode.KEYWORD && keywords.isEmpty())
            throw new InvalidReferenceException("Keyword activation requires at least one keyword.");
        int priority = input.priority() == null ? 50 : input.priority();
        if (priority < 0 || priority > 100 || input.version() != null && input.version() < 0)
            throw new InvalidReferenceException("Invalid lore priority or version.");
        return new Input(
                input.name().strip(),
                input.content().strip(),
                List.copyOf(keywords.values()),
                input.category() == null ? Category.OTHER : input.category(),
                input.canonType() == null ? Canon.CANON : input.canonType(),
                mode,
                priority,
                input.enabled() == null || input.enabled(),
                input.version());
    }

    @Transactional
    public Entry create(UUID character, Input input) {
        input = normalize(input);
        require(character, true);
        if (jdbc.queryForObject(
                        "SELECT count(*) FROM character_lore_entries WHERE character_id=?", Integer.class, character)
                >= ENTRY_LIMIT) throw new InvalidReferenceException("The character Lorebook limit is 200 entries.");
        UUID id = UUID.randomUUID();
        var at = Timestamp.from(clock.instant());
        jdbc.update(
                "INSERT INTO character_lore_entries(id,character_id,name,content,keywords,category,canon_type,activation_mode,priority,enabled,created_at,updated_at) VALUES (?,?,?,?,?::jsonb,?,?,?,?,?,?,?)",
                id,
                character,
                input.name(),
                input.content(),
                json.writeValueAsString(input.keywords()),
                input.category().name(),
                input.canonType().name(),
                input.activationMode().name(),
                input.priority(),
                input.enabled(),
                at,
                at);
        return find(character, id);
    }

    @Transactional
    public Entry update(UUID character, UUID id, Input input) {
        input = normalize(input);
        require(character, false);
        find(character, id);
        if (input.version() == null) throw new InvalidReferenceException("A version is required when updating lore.");
        int changed = jdbc.update(
                "UPDATE character_lore_entries SET name=?,content=?,keywords=?::jsonb,category=?,canon_type=?,activation_mode=?,priority=?,enabled=?,updated_at=GREATEST(?,updated_at+interval '1 microsecond'),version=version+1 WHERE character_id=? AND id=? AND version=?",
                input.name(),
                input.content(),
                json.writeValueAsString(input.keywords()),
                input.category().name(),
                input.canonType().name(),
                input.activationMode().name(),
                input.priority(),
                input.enabled(),
                Timestamp.from(clock.instant()),
                character,
                id,
                input.version());
        if (changed != 1) throw new LoreConflict();
        return find(character, id);
    }

    @Transactional
    public void delete(UUID character, UUID id, long version) {
        require(character, false);
        find(character, id);
        if (version < 0) throw new InvalidReferenceException("Invalid lore version.");
        if (jdbc.update(
                        "DELETE FROM character_lore_entries WHERE character_id=? AND id=? AND version=?",
                        character,
                        id,
                        version)
                != 1) throw new LoreConflict();
    }
}
