package com.mortisai.summary;

import com.mortisai.common.exception.*;
import com.mortisai.memory.MemoryHash;
import com.mortisai.message.MessageRole;
import com.mortisai.message.dto.MessageResponse;
import jakarta.validation.constraints.*;
import java.sql.Timestamp;
import java.time.*;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.ObjectMapper;

@Service
public class ConversationSummaryStore {
    public enum Mode {
        OFF,
        MANUAL
    }

    public record View(
            UUID conversationId,
            String text,
            long coveredThrough,
            int coveredMessageCount,
            long version,
            Mode mode,
            String source,
            Instant updatedAt,
            int eligibleOlderTurns,
            int recentTurns,
            int minTurns,
            int maxCharacters) {}

    public record Version(@NotNull @PositiveOrZero Long version) {}

    public record Edit(
            @NotNull @PositiveOrZero Long version,
            @NotBlank @Size(max = 3000) String text) {}

    public record Settings(
            @NotNull @PositiveOrZero Long version, @NotNull Mode mode) {}

    public record Turn(UUID requestId, long sequence, MessageResponse user, MessageResponse assistant) {}

    public record Job(UUID id, String status) {}

    public record Batch(View previous, List<Turn> turns) {}

    private final JdbcTemplate jdbc;
    private final ObjectMapper json;
    private final Clock clock;
    private final SummarySettings settings;

    public ConversationSummaryStore(JdbcTemplate jdbc, ObjectMapper json, Clock clock, SummarySettings settings) {
        this.jdbc = jdbc;
        this.json = json;
        this.clock = clock;
        this.settings = settings;
    }

    public void require(UUID conversation, boolean lock) {
        com.mortisai.security.OwnerAccess.conversation(jdbc, conversation, lock);
    }

    private void ensure(UUID conversation) {
        jdbc.update(
                "INSERT INTO conversation_summaries(conversation_id) VALUES (?) ON CONFLICT DO NOTHING", conversation);
    }

    public List<Turn> turns(UUID conversation, long after, long through, int limit, boolean descending) {
        require(conversation, false);
        return jdbc.query(
                "SELECT g.request_id,g.completed_sequence,u.id AS uid,u.content AS utext,u.created_at AS uat,a.id AS aid,a.content AS atext,a.created_at AS aat FROM chat_generations g JOIN messages u ON u.id=g.user_message_id AND u.conversation_id=g.conversation_id JOIN messages a ON a.id=g.assistant_message_id AND a.conversation_id=g.conversation_id WHERE g.conversation_id=? AND g.status='completed' AND g.completed_sequence>? AND g.completed_sequence<=? ORDER BY g.completed_sequence "
                        + (descending ? "DESC" : "ASC") + " LIMIT ?",
                (rs, n) -> new Turn(
                        rs.getObject("request_id", UUID.class),
                        rs.getLong("completed_sequence"),
                        new MessageResponse(
                                rs.getObject("uid", UUID.class),
                                conversation,
                                MessageRole.USER,
                                rs.getString("utext"),
                                rs.getTimestamp("uat").toInstant()),
                        new MessageResponse(
                                rs.getObject("aid", UUID.class),
                                conversation,
                                MessageRole.ASSISTANT,
                                rs.getString("atext"),
                                rs.getTimestamp("aat").toInstant())),
                conversation,
                after,
                through,
                limit);
    }

    private long cutoff(UUID conversation) {
        var rows = jdbc.query(
                "SELECT completed_sequence FROM chat_generations WHERE conversation_id=? AND status='completed' AND assistant_message_id IS NOT NULL AND completed_sequence IS NOT NULL ORDER BY completed_sequence DESC OFFSET ? LIMIT 1",
                (rs, n) -> rs.getLong(1),
                conversation,
                settings.recentTurns);
        return rows.isEmpty() ? 0 : rows.getFirst();
    }

    public View get(UUID conversation) {
        require(conversation, false);
        var rows = jdbc.query(
                "SELECT summary_text,covered_through,covered_message_count,summary_version,mode,source,updated_at FROM conversation_summaries WHERE conversation_id=?",
                (rs, n) -> new View(
                        conversation,
                        rs.getString(1),
                        rs.getLong(2),
                        rs.getInt(3),
                        rs.getLong(4),
                        Mode.valueOf(rs.getString(5)),
                        rs.getString(6),
                        rs.getTimestamp(7).toInstant(),
                        0,
                        settings.recentTurns,
                        settings.minTurns,
                        settings.maxCharacters),
                conversation);
        var current = rows.isEmpty()
                ? new View(
                        conversation,
                        "",
                        0,
                        0,
                        0,
                        Mode.MANUAL,
                        "NONE",
                        Instant.EPOCH,
                        0,
                        settings.recentTurns,
                        settings.minTurns,
                        settings.maxCharacters)
                : rows.getFirst();
        int eligible = jdbc.queryForObject(
                "SELECT count(*) FROM chat_generations WHERE conversation_id=? AND status='completed' AND assistant_message_id IS NOT NULL AND completed_sequence>? AND completed_sequence<=?",
                Integer.class,
                conversation,
                current.coveredThrough(),
                cutoff(conversation));
        return new View(
                conversation,
                current.text(),
                current.coveredThrough(),
                current.coveredMessageCount(),
                current.version(),
                current.mode(),
                current.source(),
                current.updatedAt(),
                eligible,
                settings.recentTurns,
                current.coveredThrough() > 0 ? 1 : settings.minTurns,
                settings.maxCharacters);
    }

    private void check(View current, long version) {
        if (current.version() != version) throw new SummaryConflict();
    }

    @Transactional
    public View edit(UUID conversation, Edit input) {
        require(conversation, true);
        ensure(conversation);
        var before = get(conversation);
        check(before, input.version());
        if (input.text() == null
                || input.text().isBlank()
                || input.text().length() > settings.maxCharacters
                || input.text().indexOf(0) >= 0)
            throw new InvalidReferenceException("Summary text is invalid or too long.");
        jdbc.update(
                "UPDATE conversation_summaries SET summary_text=?,source='MANUAL',summary_version=summary_version+1,updated_at=? WHERE conversation_id=? AND summary_version=?",
                input.text().strip(),
                Timestamp.from(clock.instant()),
                conversation,
                before.version());
        return get(conversation);
    }

    @Transactional
    public View clear(UUID conversation, Version input) {
        require(conversation, true);
        ensure(conversation);
        var before = get(conversation);
        check(before, input.version());
        jdbc.update(
                "UPDATE conversation_summaries SET summary_text='',source='NONE',covered_through=0,covered_message_count=0,summary_version=summary_version+1,updated_at=? WHERE conversation_id=?",
                Timestamp.from(clock.instant()),
                conversation);
        return get(conversation);
    }

    @Transactional
    public View settings(UUID conversation, Settings input) {
        require(conversation, true);
        ensure(conversation);
        var before = get(conversation);
        check(before, input.version());
        jdbc.update(
                "UPDATE conversation_summaries SET mode=?,summary_version=summary_version+1,updated_at=? WHERE conversation_id=?",
                input.mode().name(),
                Timestamp.from(clock.instant()),
                conversation);
        return get(conversation);
    }

    public List<Job> latest(UUID conversation) {
        require(conversation, false);
        return jdbc.query(
                "SELECT id,status FROM conversation_summary_jobs WHERE conversation_id=? ORDER BY created_at DESC,id DESC LIMIT 1",
                (rs, n) -> new Job(rs.getObject(1, UUID.class), rs.getString(2)),
                conversation);
    }

    public Job job(UUID conversation, UUID id) {
        require(conversation, false);
        var rows = jdbc.query(
                "SELECT id,status FROM conversation_summary_jobs WHERE conversation_id=? AND id=?",
                (rs, n) -> new Job(rs.getObject(1, UUID.class), rs.getString(2)),
                conversation,
                id);
        if (rows.isEmpty()) throw new ResourceNotFoundException("Summary job");
        return rows.getFirst();
    }

    private String hash(List<Turn> turns) {
        return MemoryHash.hash(json.writeValueAsString(turns));
    }

    public String input(View previous, List<Turn> turns) {
        return json.writeValueAsString(Map.of(
                "previousSummary",
                SummaryContent.safe(previous.text()),
                "completedTurns",
                turns.stream()
                        .map(t -> Map.of(
                                "requestId",
                                t.requestId(),
                                "user",
                                SummaryContent.safe(t.user().content()),
                                "assistant",
                                SummaryContent.safe(t.assistant().content())))
                        .toList()));
    }

    @Transactional
    public Job prepare(UUID conversation, UUID id) {
        require(conversation, true);
        ensure(conversation);
        if (jdbc.queryForObject("SELECT count(*) FROM conversation_summary_jobs WHERE id=?", Integer.class, id) > 0)
            return job(conversation, id);
        var previous = get(conversation);
        if (previous.mode() == Mode.OFF) throw new InvalidReferenceException("Summary generation is disabled.");
        if (jdbc.queryForObject(
                        "SELECT count(*) FROM conversation_summary_jobs WHERE conversation_id=? AND status IN ('queued','running')",
                        Integer.class,
                        conversation)
                > 0) throw new SummaryConflict();
        if (previous.eligibleOlderTurns() < previous.minTurns())
            throw new InvalidReferenceException("Not enough older completed turns for summarization.");
        if (jdbc.queryForObject(
                        "SELECT count(*) FROM messages m WHERE m.conversation_id=? AND NOT EXISTS (SELECT 1 FROM chat_generations g WHERE g.conversation_id=m.conversation_id AND (g.user_message_id=m.id OR g.assistant_message_id=m.id))",
                        Integer.class,
                        conversation)
                > 0) throw new InvalidReferenceException("Unreceipted history cannot be summarized automatically.");
        var candidates = turns(conversation, previous.coveredThrough(), cutoff(conversation), 8, false);
        var selected = new ArrayList<Turn>();
        for (var turn : candidates) {
            selected.add(turn);
            if (input(previous, selected).length() > 64000) {
                selected.removeLast();
                break;
            }
        }
        if (selected.isEmpty())
            throw new InvalidReferenceException("The next complete turn exceeds the bounded summary input budget.");
        jdbc.update(
                "INSERT INTO conversation_summary_jobs(id,conversation_id,status,base_version,base_cursor,end_cursor,turn_count,source_hash) VALUES (?,?,'queued',?,?,?,?,?)",
                id,
                conversation,
                previous.version(),
                previous.coveredThrough(),
                selected.getLast().sequence(),
                selected.size(),
                hash(selected));
        return new Job(id, "queued");
    }

    private Batch snapshot(UUID conversation, Map<String, Object> job) {
        var previous = get(conversation);
        if (previous.mode() == Mode.OFF
                || previous.version() != ((Number) job.get("base_version")).longValue()
                || previous.coveredThrough() != ((Number) job.get("base_cursor")).longValue()) return null;
        var turns =
                turns(conversation, previous.coveredThrough(), ((Number) job.get("end_cursor")).longValue(), 8, false);
        if (turns.size() != ((Number) job.get("turn_count")).intValue()
                || !hash(turns).equals(job.get("source_hash"))) return null;
        return new Batch(previous, List.copyOf(turns));
    }

    @Transactional
    public Batch start(UUID conversation, UUID id) {
        require(conversation, true);
        var jobs = jdbc.queryForList(
                "SELECT * FROM conversation_summary_jobs WHERE conversation_id=? AND id=? FOR UPDATE",
                conversation,
                id);
        if (jobs.isEmpty() || !"queued".equals(jobs.getFirst().get("status"))) return null;
        var batch = snapshot(conversation, jobs.getFirst());
        if (batch == null) {
            stale(id);
            return null;
        }
        jdbc.update("UPDATE conversation_summary_jobs SET status='running' WHERE id=?", id);
        return batch;
    }

    @Transactional
    public void complete(UUID conversation, UUID id, String output) {
        require(conversation, true);
        var jobs = jdbc.queryForList(
                "SELECT * FROM conversation_summary_jobs WHERE conversation_id=? AND id=? FOR UPDATE",
                conversation,
                id);
        if (jobs.isEmpty() || !"running".equals(jobs.getFirst().get("status"))) return;
        var batch = snapshot(conversation, jobs.getFirst());
        if (batch == null) {
            stale(id);
            return;
        }
        String text =
                SummaryContent.validate(output, batch.previous().text(), batch.turns(), settings.maxCharacters, json);
        int changed = jdbc.update(
                "UPDATE conversation_summaries SET summary_text=?,source='AI',covered_through=?,covered_message_count=covered_message_count+?,summary_version=summary_version+1,updated_at=? WHERE conversation_id=? AND summary_version=?",
                text,
                batch.turns().getLast().sequence(),
                batch.turns().size() * 2,
                Timestamp.from(clock.instant()),
                conversation,
                batch.previous().version());
        if (changed != 1) throw new SummaryConflict();
        jdbc.update("UPDATE conversation_summary_jobs SET status='completed' WHERE id=?", id);
    }

    private void stale(UUID id) {
        jdbc.update("UPDATE conversation_summary_jobs SET status='stale' WHERE id=?", id);
    }

    @Transactional
    public void fail(UUID id) {
        jdbc.update(
                "UPDATE conversation_summary_jobs SET status='failed' WHERE id=? AND status IN ('queued','running')",
                id);
    }

    @Transactional
    public void recover() {
        jdbc.update("UPDATE conversation_summary_jobs SET status='failed' WHERE status IN ('queued','running')");
    }
}
