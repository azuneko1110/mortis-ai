package com.mortisai.memory;

import com.mortisai.common.exception.*;
import jakarta.validation.constraints.*;
import java.time.Clock;
import java.time.Instant;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.ObjectMapper;

@Service
@Transactional(readOnly = true)
public class MemoryService {
    public enum Category {
        USER_FACT,
        USER_PREFERENCE,
        RELATIONSHIP,
        SHARED_EXPERIENCE,
        OTHER
    }

    public record Input(
            @NotNull Category category,

            @NotBlank @Size(max = 1000) @Pattern(regexp = "[^\u0000]*")
            String content,

            UUID conversationId) {}

    public record Memory(
            UUID id,
            UUID characterId,
            UUID conversationId,
            Category category,
            String content,
            String source,
            Instant createdAt,
            Instant updatedAt) {}

    public enum ExtractionMode {
        OFF,
        RULE_BASED,
        LLM_ASSISTED
    }

    public record Settings(Boolean autoExtraction, ExtractionMode extractionMode) {
        public Settings(Boolean autoExtraction) {
            this(autoExtraction, null);
        }

        public ExtractionMode mode() {
            return extractionMode != null
                    ? extractionMode
                    : Boolean.TRUE.equals(autoExtraction) ? ExtractionMode.RULE_BASED : ExtractionMode.OFF;
        }
    }

    private final JdbcTemplate jdbc;
    private final Clock clock;
    private final ObjectMapper json;
    private final org.springframework.context.ApplicationEventPublisher events;

    public MemoryService(
            JdbcTemplate jdbc,
            Clock clock,
            ObjectMapper json,
            org.springframework.context.ApplicationEventPublisher events) {
        this.jdbc = jdbc;
        this.clock = clock;
        this.json = json;
        this.events = events;
    }

    public void requireCharacter(UUID id, boolean lock) {
        com.mortisai.security.OwnerAccess.character(jdbc, id, lock);
    }

    private Memory map(java.sql.ResultSet rs, int row) throws java.sql.SQLException {
        return new Memory(
                rs.getObject("id", UUID.class),
                rs.getObject("character_id", UUID.class),
                rs.getObject("conversation_id", UUID.class),
                Category.valueOf(rs.getString("category")),
                rs.getString("content"),
                rs.getString("source"),
                rs.getTimestamp("created_at").toInstant(),
                rs.getTimestamp("updated_at").toInstant());
    }

    public List<Memory> list(UUID character) {
        requireCharacter(character, false);
        return jdbc.query(
                "SELECT * FROM character_memories WHERE character_id=? ORDER BY updated_at DESC,id DESC LIMIT 200",
                this::map,
                character);
    }

    public Settings settings(UUID character) {
        requireCharacter(character, false);
        var rows = jdbc.queryForList(
                "SELECT auto_extraction,extraction_mode FROM character_memory_settings WHERE character_id=?",
                character);
        return rows.isEmpty()
                ? new Settings(false, ExtractionMode.OFF)
                : new Settings((Boolean) rows.getFirst().get("auto_extraction"), ExtractionMode.valueOf((String)
                        rows.getFirst().get("extraction_mode")));
    }

    @Transactional
    public Settings settings(UUID character, Settings input) {
        requireCharacter(character, true);
        if (input.autoExtraction() == null && input.extractionMode() == null)
            throw new InvalidReferenceException("Extraction mode is required.");
        var mode = input.mode();
        boolean on = mode != ExtractionMode.OFF;
        jdbc.update(
                "INSERT INTO character_memory_settings(character_id,auto_extraction,enabled_at,extraction_mode) VALUES (?,?,?,?) ON CONFLICT(character_id) DO UPDATE SET auto_extraction=excluded.auto_extraction,completed_turns=CASE WHEN character_memory_settings.extraction_mode<>excluded.extraction_mode THEN 0 ELSE character_memory_settings.completed_turns END,enabled_at=CASE WHEN character_memory_settings.extraction_mode<>excluded.extraction_mode THEN excluded.enabled_at ELSE character_memory_settings.enabled_at END,extraction_mode=excluded.extraction_mode",
                character,
                on,
                java.sql.Timestamp.from(clock.instant()),
                mode.name());
        return new Settings(on, mode);
    }

    private void validate(Input input) {
        if (input.category() == null
                || input.content() == null
                || input.content().isBlank()
                || input.content().length() > 1000
                || input.content().indexOf(0) >= 0
                || MemoryRules.normalize(input.content()).isEmpty())
            throw new InvalidReferenceException("Memory content or category is invalid.");
    }

    private void provenance(UUID character, UUID conversation) {
        if (conversation != null
                && jdbc.queryForObject(
                                "SELECT count(*) FROM conversations WHERE id=? AND character_id=?",
                                Integer.class,
                                conversation,
                                character)
                        == 0) throw new InvalidReferenceException("Conversation must belong to this character.");
    }

    private void capacity(UUID character) {
        if (jdbc.queryForObject(
                        "SELECT count(*) FROM character_memories WHERE character_id=?", Integer.class, character)
                >= 200) throw new InvalidReferenceException("Character memory limit reached.");
    }

    @Transactional
    public Memory create(UUID character, Input input) {
        requireCharacter(character, true);
        validate(input);
        provenance(character, input.conversationId());
        capacity(character);
        UUID id = UUID.randomUUID();
        var at = java.sql.Timestamp.from(clock.instant());
        jdbc.update(
                "INSERT INTO character_memories(id,character_id,conversation_id,category,content,normalized_content,source,created_at,updated_at) VALUES (?,?,?,?,?,?,'MANUAL',?,?)",
                id,
                character,
                input.conversationId(),
                input.category().name(),
                input.content().strip(),
                MemoryRules.normalize(input.content()),
                at,
                at);
        events.publishEvent(new MemoryChanged(id));
        return get(character, id);
    }

    private Memory get(UUID character, UUID id) {
        var rows =
                jdbc.query("SELECT * FROM character_memories WHERE character_id=? AND id=?", this::map, character, id);
        if (rows.isEmpty()) throw new ResourceNotFoundException("Memory");
        return rows.getFirst();
    }

    @Transactional
    public Memory update(UUID character, UUID id, Input input) {
        requireCharacter(character, true);
        validate(input);
        provenance(character, input.conversationId());
        var old = get(character, id);
        exclude(character, old.content());
        jdbc.update(
                "UPDATE character_memories SET category=?,content=?,normalized_content=?,conversation_id=?,updated_at=GREATEST(?,updated_at+interval '1 microsecond') WHERE character_id=? AND id=?",
                input.category().name(),
                input.content().strip(),
                MemoryRules.normalize(input.content()),
                input.conversationId(),
                java.sql.Timestamp.from(clock.instant()),
                character,
                id);
        events.publishEvent(new MemoryChanged(id));
        return get(character, id);
    }

    private String fingerprint(String content) {
        try {
            return java.util.HexFormat.of()
                    .formatHex(java.security.MessageDigest.getInstance("SHA-256")
                            .digest(MemoryRules.normalize(content).getBytes(java.nio.charset.StandardCharsets.UTF_8)));
        } catch (java.security.NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 is required", e);
        }
    }

    private void exclude(UUID character, String content) {
        jdbc.update(
                "INSERT INTO memory_exclusions VALUES (?,?) ON CONFLICT DO NOTHING", character, fingerprint(content));
    }

    @Transactional
    public void delete(UUID character, UUID id) {
        requireCharacter(character, true);
        exclude(character, get(character, id).content());
        jdbc.update("DELETE FROM character_memories WHERE character_id=? AND id=?", character, id);
    }
    // Called inside the extraction job's transaction and character lock.
    public boolean addExtracted(UUID character, UUID conversation, Category category, String text) {
        requireCharacter(character, false);
        provenance(character, conversation);
        if (jdbc.queryForObject(
                        "SELECT count(*) FROM character_memories WHERE character_id=?", Integer.class, character)
                >= 200) return false;
        if (jdbc.queryForObject(
                        "SELECT count(*) FROM memory_exclusions WHERE character_id=? AND content_hash=?",
                        Integer.class,
                        character,
                        fingerprint(text))
                > 0) return false;
        if (list(character).stream().anyMatch(m -> MemoryCandidates.overlaps(m.content(), text))) return false;
        UUID id = UUID.randomUUID();
        var at = java.sql.Timestamp.from(clock.instant());
        int saved = jdbc.update(
                "INSERT INTO character_memories(id,character_id,conversation_id,category,content,normalized_content,source,created_at,updated_at) VALUES (?,?,?,?,?,?,'AUTO',?,?) ON CONFLICT(character_id,normalized_content) DO NOTHING",
                id,
                character,
                conversation,
                category.name(),
                text,
                MemoryRules.normalize(text),
                at,
                at);
        if (saved > 0) events.publishEvent(new MemoryChanged(id));
        return saved > 0;
    }
    // Small indexed query, newest updated first; no provider-specific retrieval.
    public String context(UUID character) {
        requireCharacter(character, false);
        var rows = jdbc.query(
                "SELECT * FROM character_memories WHERE character_id=? ORDER BY updated_at DESC,id DESC LIMIT 8",
                this::map,
                character);
        var selected = new ArrayList<Map<String, String>>();
        for (var row : rows) {
            var candidate = Map.of("category", row.category().name(), "content", row.content());
            selected.add(candidate);
            if (json.writeValueAsString(selected).length() > 4000) selected.removeLast();
        }
        return selected.isEmpty() ? null : json.writeValueAsString(selected);
    }
    // Runs in its own transaction after the chat commit. The character lock also
    // serializes opt-out, deduplication and deletion with this bounded batch.
    @Transactional
    public void extract(UUID request) {
        var rows = jdbc.queryForList(
                "SELECT g.conversation_id,c.character_id,m.created_at AS user_created_at FROM chat_generations g JOIN conversations c ON c.id=g.conversation_id JOIN messages m ON m.id=g.user_message_id WHERE g.request_id=? AND g.status='completed' AND g.assistant_message_id IS NOT NULL",
                request);
        if (rows.isEmpty() || rows.getFirst().get("character_id") == null) return;
        UUID character = (UUID) rows.getFirst().get("character_id");
        requireCharacter(character, false);
        if (jdbc.queryForList("SELECT id FROM characters WHERE id=? FOR UPDATE", character)
                .isEmpty()) return;
        var enabled = jdbc.queryForList(
                "SELECT enabled_at FROM character_memory_settings WHERE character_id=? AND auto_extraction=true AND extraction_mode='RULE_BASED'",
                character);
        if (enabled.isEmpty()) return;
        var since = enabled.getFirst().get("enabled_at");
        if (((java.sql.Timestamp) rows.getFirst().get("user_created_at")).before((java.sql.Timestamp) since)) return;
        if (jdbc.update("INSERT INTO memory_extraction_receipts VALUES (?) ON CONFLICT DO NOTHING", request) == 0)
            return;
        long count = jdbc.queryForObject(
                "UPDATE character_memory_settings SET completed_turns=completed_turns+1 WHERE character_id=? RETURNING completed_turns",
                Long.class,
                character);
        if (count != 1 && count % 5 != 0) return;
        var completed = jdbc.queryForList(
                "SELECT g.request_id,g.conversation_id,m.content FROM chat_generations g JOIN conversations c ON c.id=g.conversation_id JOIN messages m ON m.id=g.user_message_id WHERE c.character_id=? AND g.status='completed' AND g.assistant_message_id IS NOT NULL AND m.created_at>=? ORDER BY g.created_at DESC,g.request_id DESC LIMIT 5",
                character,
                since);
        for (var turn : completed) {
            var fact = MemoryRules.preference((String) turn.get("content"));
            if (fact.isEmpty()) continue;
            String text = fact.get(), normalized = MemoryRules.normalize(text);
            if (jdbc.queryForObject(
                            "SELECT count(*) FROM character_memories WHERE character_id=?", Integer.class, character)
                    >= 200) break;
            if (jdbc.queryForObject(
                            "SELECT count(*) FROM memory_exclusions WHERE character_id=? AND content_hash=?",
                            Integer.class,
                            character,
                            fingerprint(text))
                    > 0) continue;
            var at = java.sql.Timestamp.from(clock.instant());
            jdbc.update(
                    "INSERT INTO character_memories(id,character_id,conversation_id,category,content,normalized_content,source,created_at,updated_at) VALUES (?,?,?,'USER_PREFERENCE',?,?,'AUTO',?,?) ON CONFLICT(character_id,normalized_content) DO NOTHING",
                    UUID.randomUUID(),
                    character,
                    turn.get("conversation_id"),
                    text,
                    normalized,
                    at,
                    at);
            jdbc.query(
                            "SELECT id FROM character_memories WHERE character_id=? AND normalized_content=?",
                            (rs, n) -> rs.getObject(1, UUID.class),
                            character,
                            normalized)
                    .forEach(id -> events.publishEvent(new MemoryChanged(id)));
        }
    }
}
