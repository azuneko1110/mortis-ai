package com.mortisai.characterstate;

import static com.mortisai.characterstate.CharacterState.*;

import com.mortisai.common.exception.*;
import java.sql.Timestamp;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.ObjectMapper;

@Service
public class StateEvaluationStore {
    public record Job(UUID id, String status) {}

    public record Batch(View state, String personality, List<StateEvidence.Turn> turns) {}

    private final JdbcTemplate jdbc;
    private final CharacterStateService states;
    private final ObjectMapper json;

    public StateEvaluationStore(JdbcTemplate jdbc, CharacterStateService states, ObjectMapper json) {
        this.jdbc = jdbc;
        this.states = states;
        this.json = json;
    }

    public List<Job> latest(UUID character) {
        states.require(character, false);
        return jdbc.query(
                "SELECT id,status FROM character_state_evaluations WHERE character_id=? ORDER BY created_at DESC,id DESC LIMIT 1",
                (rs, n) -> new Job(rs.getObject(1, UUID.class), rs.getString(2)),
                character);
    }

    public Job get(UUID character, UUID id) {
        states.require(character, false);
        var rows = jdbc.query(
                "SELECT id,status FROM character_state_evaluations WHERE character_id=? AND id=?",
                (rs, n) -> new Job(rs.getObject(1, UUID.class), rs.getString(2)),
                character,
                id);
        if (rows.isEmpty()) throw new ResourceNotFoundException("Evaluation");
        return rows.getFirst();
    }

    /**
     * The conversation's character when an automatic evaluation should start now: saved LLM_ASSISTED mode, no
     * evaluation in flight and at least three completed turns not yet evaluated.
     */
    public Optional<UUID> autoCandidate(UUID conversation) {
        return jdbc
                .query(
                        "SELECT c.character_id FROM conversations c JOIN character_state_settings s ON s.character_id=c.character_id WHERE c.id=? AND s.mode='LLM_ASSISTED' AND NOT EXISTS (SELECT 1 FROM character_state_evaluations e WHERE e.character_id=c.character_id AND e.status IN ('queued','running')) AND (SELECT count(*) FROM chat_generations g JOIN conversations gc ON gc.id=g.conversation_id JOIN messages m ON m.id=g.user_message_id LEFT JOIN character_state_evaluation_turns t ON t.request_id=g.request_id WHERE gc.character_id=c.character_id AND g.status='completed' AND g.assistant_message_id IS NOT NULL AND m.created_at>=s.enabled_at AND t.request_id IS NULL)>=3",
                        (rs, n) -> rs.getObject(1, UUID.class),
                        conversation)
                .stream()
                .findFirst();
    }

    @Transactional
    public Job prepare(UUID character, UUID id) {
        states.require(character, true);
        states.ensure(character);
        var before = states.get(character);
        if (jdbc.queryForObject("SELECT count(*) FROM character_state_evaluations WHERE id=?", Integer.class, id) > 0)
            return get(character, id);
        if (before.settings().mode() != Mode.LLM_ASSISTED)
            throw new InvalidReferenceException("State evaluation requires explicit opt-in.");
        if (jdbc.queryForObject(
                        "SELECT count(*) FROM character_state_evaluations WHERE character_id=? AND status IN ('queued','running')",
                        Integer.class,
                        character)
                > 0) throw new StateConflict();
        var turns = jdbc.query(
                "SELECT g.request_id FROM chat_generations g JOIN conversations c ON c.id=g.conversation_id JOIN messages m ON m.id=g.user_message_id JOIN character_state_settings s ON s.character_id=c.character_id LEFT JOIN character_state_evaluation_turns t ON t.request_id=g.request_id WHERE c.character_id=? AND g.status='completed' AND g.assistant_message_id IS NOT NULL AND m.created_at>=s.enabled_at AND t.request_id IS NULL ORDER BY g.created_at,g.request_id LIMIT 3",
                (rs, n) -> rs.getObject(1, UUID.class),
                character);
        if (turns.size() < 3)
            throw new InvalidReferenceException("Three new completed turns are required for evaluation.");
        var updated = jdbc.queryForObject("SELECT updated_at FROM characters WHERE id=?", Timestamp.class, character);
        jdbc.update(
                "INSERT INTO character_state_evaluations(id,character_id,status,relationship_version,emotion_version,settings_version,personality_updated_at) VALUES (?,?,'queued',?,?,?,?)",
                id,
                character,
                before.relationship().version(),
                before.emotion().version(),
                before.settings().version(),
                updated);
        for (UUID turn : turns) jdbc.update("INSERT INTO character_state_evaluation_turns VALUES (?,?)", turn, id);
        return new Job(id, "queued");
    }

    private boolean matches(UUID character, Map<String, Object> job, View current) {
        var updated = jdbc.queryForObject("SELECT updated_at FROM characters WHERE id=?", Timestamp.class, character);
        return current.settings().mode() == Mode.LLM_ASSISTED
                && relationshipMatches(
                        character,
                        ((Number) job.get("relationship_version")).longValue(),
                        current.relationship().version())
                && ((Number) job.get("emotion_version")).longValue()
                        == current.emotion().version()
                && ((Number) job.get("settings_version")).longValue()
                        == current.settings().version()
                && updated.equals(job.get("personality_updated_at"));
    }

    /**
     * Basic progression usually credits the turn that started an automatic evaluation while the evaluation runs. Those
     * credits only add to the scores, and a proposal is a delta applied to the current scores, so both can stand. Any
     * version step without its own credited receipt (an edit, a reset, a romance change) still makes the job stale.
     */
    private boolean relationshipMatches(UUID character, long recorded, long current) {
        if (recorded == current) return true;
        if (recorded > current) return false;
        long credits = jdbc.queryForObject(
                "SELECT count(DISTINCT relationship_version_after) FROM character_turn_progression WHERE character_id=? AND credited AND relationship_version_after=relationship_version_before+1 AND relationship_version_before>=? AND relationship_version_after<=?",
                Long.class,
                character,
                recorded,
                current);
        return credits == current - recorded;
    }

    /** Reserved source turns still present: deleting a source conversation removes its reservation. */
    private int reserved(UUID id) {
        return jdbc.queryForObject(
                "SELECT count(*) FROM character_state_evaluation_turns WHERE evaluation_id=?", Integer.class, id);
    }

    private static String clip(String text) {
        int end = Math.min(700, text.length());
        if (end > 0 && Character.isHighSurrogate(text.charAt(end - 1))) end--;
        return text.substring(0, end);
    }

    public List<StateEvidence.Turn> sources(UUID character, UUID id) {
        states.require(character, false);
        return jdbc
                .query(
                        "SELECT g.request_id,u.id,a.id,u.content,a.content FROM character_state_evaluation_turns t JOIN character_state_evaluations e ON e.id=t.evaluation_id JOIN chat_generations g ON g.request_id=t.request_id JOIN conversations c ON c.id=g.conversation_id JOIN messages u ON u.id=g.user_message_id JOIN messages a ON a.id=g.assistant_message_id WHERE t.evaluation_id=? AND e.character_id=? AND c.character_id=? AND g.status='completed' ORDER BY g.created_at,g.request_id",
                        (rs, n) -> new StateEvidence.Turn(
                                rs.getObject(1, UUID.class),
                                rs.getObject(2, UUID.class),
                                rs.getObject(3, UUID.class),
                                clip(rs.getString(4)),
                                clip(rs.getString(5))),
                        id,
                        character,
                        character)
                .stream()
                .filter(t -> StateEvidence.safeExcerpt(t.user()) && StateEvidence.safeExcerpt(t.assistant()))
                .toList();
    }

    @Transactional
    public Batch start(UUID character, UUID id) {
        states.require(character, true);
        var rows = jdbc.queryForList(
                "SELECT * FROM character_state_evaluations WHERE character_id=? AND id=? FOR UPDATE", character, id);
        if (rows.isEmpty() || !"queued".equals(rows.getFirst().get("status"))) return null;
        var current = states.get(character);
        if (!matches(character, rows.getFirst(), current)) {
            stale(id);
            return null;
        }
        // Turns with private-looking text are never sent; evaluate the rest, as long as one remains.
        var turns = sources(character, id);
        if (reserved(id) != 3 || turns.isEmpty()) {
            fail(id);
            return null;
        }
        var personality = jdbc.queryForMap(
                "SELECT name,description,personality,system_prompt FROM characters WHERE id=?", character);
        String stable = "Name: " + personality.get("name") + "\nDescription: " + personality.get("description")
                + "\nPersonality: " + personality.get("personality") + "\nSystem prompt: "
                + personality.get("system_prompt");
        jdbc.update("UPDATE character_state_evaluations SET status='running' WHERE id=?", id);
        return new Batch(current, stable, turns);
    }

    @Transactional
    public void complete(UUID character, UUID id, StateEvidence.Proposal proposal) {
        states.require(character, true);
        var rows = jdbc.queryForList(
                "SELECT * FROM character_state_evaluations WHERE character_id=? AND id=? FOR UPDATE", character, id);
        if (rows.isEmpty() || !"running".equals(rows.getFirst().get("status"))) return;
        var current = states.get(character);
        var turns = sources(character, id);
        if (!matches(character, rows.getFirst(), current) || reserved(id) != 3 || turns.isEmpty()) {
            stale(id);
            return;
        }
        // Revalidate against current owned source records and effective mood at commit.
        StateEvidence.parse(json.writeValueAsString(proposal), turns, current, json);
        int familiarity = Math.clamp(current.relationship().familiarity() + proposal.familiarityDelta(), 0, 100),
                trust = Math.clamp(current.relationship().trust() + proposal.trustDelta(), 0, 100);
        states.write(
                character,
                current,
                familiarity,
                trust,
                CharacterState.promoted(current.relationship().stage(), familiarity, trust),
                proposal.mood(),
                proposal.intensity(),
                current.settings().mode(),
                proposal.mood() == current.emotion().mood()
                        && proposal.intensity() == current.emotion().intensity());
        String refs = json.writeValueAsString(proposal.evidence().stream()
                .map(e -> Map.of("requestId", e.requestId(), "kind", e.kind()))
                .toList());
        jdbc.update(
                "UPDATE character_state_evaluations SET status='completed',evidence_refs=?::jsonb WHERE id=?",
                refs,
                id);
    }

    private void stale(UUID id) {
        jdbc.update("UPDATE character_state_evaluations SET status='stale' WHERE id=?", id);
    }

    @Transactional
    public void fail(UUID id) {
        jdbc.update(
                "UPDATE character_state_evaluations SET status='failed' WHERE id=? AND status IN ('queued','running')",
                id);
    }

    @Transactional
    public void recover() {
        jdbc.update("UPDATE character_state_evaluations SET status='failed' WHERE status IN ('queued','running')");
    }
}
