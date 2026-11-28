package com.mortisai.memory;

import com.mortisai.common.exception.*;
import java.util.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class MemoryLlmStore {
    public record Job(UUID id, String status, int savedCount) {}

    private final JdbcTemplate jdbc;
    private final MemoryService memories;
    private final int minimum;

    public MemoryLlmStore(
            JdbcTemplate jdbc, MemoryService memories, @Value("${mortis.memory.llm-min-turns:5}") int minimum) {
        this.jdbc = jdbc;
        this.memories = memories;
        this.minimum = Math.clamp(minimum, 1, 5);
    }

    private boolean enabled(UUID character) {
        return jdbc.queryForObject(
                        "SELECT count(*) FROM character_memory_settings WHERE character_id=? AND extraction_mode='LLM_ASSISTED'",
                        Integer.class,
                        character)
                > 0;
    }

    public Job get(UUID character, UUID id) {
        memories.requireCharacter(character, false);
        var rows = jdbc.query(
                "SELECT id,status,saved_count FROM memory_llm_jobs WHERE character_id=? AND id=?",
                (rs, n) -> new Job(rs.getObject(1, UUID.class), rs.getString(2), rs.getInt(3)),
                character,
                id);
        if (rows.isEmpty()) throw new ResourceNotFoundException("Extraction");
        return rows.getFirst();
    }

    public List<Job> latest(UUID character) {
        memories.requireCharacter(character, false);
        return jdbc.query(
                "SELECT id,status,saved_count FROM memory_llm_jobs WHERE character_id=? ORDER BY created_at DESC,id DESC LIMIT 1",
                (rs, n) -> new Job(rs.getObject(1, UUID.class), rs.getString(2), rs.getInt(3)),
                character);
    }

    @Transactional
    public Job prepare(UUID character, UUID id) {
        memories.requireCharacter(character, true);
        if (jdbc.queryForObject("SELECT count(*) FROM memory_llm_jobs WHERE id=?", Integer.class, id) > 0)
            return get(character, id);
        if (!enabled(character)) throw new InvalidReferenceException("LLM extraction requires explicit opt-in.");
        if (jdbc.queryForObject(
                        "SELECT count(*) FROM memory_llm_jobs WHERE character_id=? AND status IN ('queued','running')",
                        Integer.class,
                        character)
                > 0) throw new InvalidReferenceException("An extraction is already active.");
        var turns = jdbc.query(
                "SELECT g.request_id FROM chat_generations g JOIN conversations c ON c.id=g.conversation_id JOIN messages m ON m.id=g.user_message_id JOIN character_memory_settings s ON s.character_id=c.character_id LEFT JOIN memory_llm_turns t ON t.request_id=g.request_id WHERE c.character_id=? AND g.status='completed' AND g.assistant_message_id IS NOT NULL AND m.created_at>=s.enabled_at AND t.request_id IS NULL ORDER BY g.created_at,g.request_id LIMIT 5",
                (rs, n) -> rs.getObject(1, UUID.class),
                character);
        if (turns.size() < minimum)
            throw new InvalidReferenceException("Not enough new completed turns for extraction.");
        jdbc.update("INSERT INTO memory_llm_jobs(id,character_id,status) VALUES (?,?,'queued')", id, character);
        for (UUID turn : turns) jdbc.update("INSERT INTO memory_llm_turns VALUES (?,?)", turn, id);
        return new Job(id, "queued", 0);
    }

    @Transactional
    public List<MemoryCandidates.Source> start(UUID character, UUID id) {
        memories.requireCharacter(character, false);
        if (!enabled(character)) {
            fail(id);
            return null;
        }
        if (jdbc.update(
                        "UPDATE memory_llm_jobs SET status='running' WHERE character_id=? AND id=? AND status='queued'",
                        character,
                        id)
                == 0) return null;
        return sources(character, id);
    }

    public List<MemoryCandidates.Source> sources(UUID character, UUID id) {
        memories.requireCharacter(character, false);
        return jdbc
                .query(
                        "SELECT m.id,g.conversation_id,m.content FROM memory_llm_turns t JOIN memory_llm_jobs j ON j.id=t.job_id JOIN chat_generations g ON g.request_id=t.request_id JOIN conversations c ON c.id=g.conversation_id JOIN messages m ON m.id=g.user_message_id JOIN character_memory_settings s ON s.character_id=c.character_id WHERE t.job_id=? AND j.character_id=? AND c.character_id=? AND s.extraction_mode='LLM_ASSISTED' AND j.created_at>=s.enabled_at AND g.status='completed' AND g.assistant_message_id IS NOT NULL ORDER BY g.created_at,g.request_id",
                        (rs, n) -> new MemoryCandidates.Source(
                                rs.getObject(1, UUID.class), rs.getObject(2, UUID.class), rs.getString(3)),
                        id,
                        character,
                        character)
                .stream()
                .filter(s -> MemoryCandidates.safeSource(s.content()))
                .toList();
    }

    @Transactional
    public void complete(UUID character, UUID id, List<MemoryCandidates.Candidate> candidates) {
        memories.requireCharacter(character, true);
        var state = jdbc.queryForList(
                "SELECT status FROM memory_llm_jobs WHERE character_id=? AND id=? FOR UPDATE", character, id);
        if (state.isEmpty() || !"running".equals(state.getFirst().get("status"))) return;
        var current = sources(character, id);
        int saved = 0;
        if (enabled(character))
            for (var candidate : candidates) {
                var source = current.stream()
                        .filter(s -> s.messageId().equals(candidate.messageId())
                                && s.content().strip().equals(candidate.content()))
                        .findFirst();
                if (source.isPresent()
                        && memories.addExtracted(
                                character, source.get().conversationId(), candidate.category(), candidate.content()))
                    saved++;
            }
        jdbc.update(
                "UPDATE memory_llm_jobs SET status='completed',saved_count=? WHERE character_id=? AND id=? AND status='running'",
                saved,
                character,
                id);
    }

    @Transactional
    public void fail(UUID id) {
        jdbc.update("UPDATE memory_llm_jobs SET status='failed' WHERE id=? AND status IN ('queued','running')", id);
    }

    @Transactional
    public void recover() {
        jdbc.update("UPDATE memory_llm_jobs SET status='failed' WHERE status IN ('queued','running')");
    }
}
