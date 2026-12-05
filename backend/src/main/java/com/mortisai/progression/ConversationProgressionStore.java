package com.mortisai.progression;

import static com.mortisai.progression.ConversationProgressionPolicy.*;

import com.mortisai.characterstate.CharacterStateService;
import java.sql.Timestamp;
import java.time.*;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.ObjectMapper;

/** Durable queue and receipts. Background authorization comes from persisted owner scope, never a saved session. */
@Service
public class ConversationProgressionStore {
    public record Work(UUID generation, UUID character, UUID owner, UUID claim) {}

    /** The columns of a character_turn_progression row that claiming and processing read. */
    private record QueuedTurn(
            UUID generationId,
            int attempts,
            Instant leaseUntil,
            long epoch,
            long controlRevision,
            long policyVersion,
            long completedSequence,
            Instant completedAt,
            String fingerprint,
            Object shingles) {}

    private record OwnedCharacter(UUID id, UUID ownerId) {}

    private record LockedCharacter(UUID id, String ownerStatus) {}

    private static final RowMapper<QueuedTurn> QUEUED_TURN = (rs, n) -> new QueuedTurn(
            rs.getObject("generation_id", UUID.class),
            rs.getInt("attempts"),
            instant(rs.getTimestamp("lease_until")),
            rs.getLong("epoch"),
            rs.getLong("control_revision"),
            rs.getLong("policy_version"),
            rs.getLong("completed_sequence"),
            instant(rs.getTimestamp("completed_at")),
            rs.getString("fingerprint"),
            rs.getObject("shingles"));

    private final JdbcTemplate jdbc;
    private final Clock clock;
    private final ObjectMapper json;
    private final ProgressionScope scopes;
    private final ConversationProgressionPolicy policy;
    private final CharacterStateService states;

    public ConversationProgressionStore(
            JdbcTemplate jdbc,
            Clock clock,
            ObjectMapper json,
            ProgressionScope scopes,
            ConversationProgressionPolicy policy,
            CharacterStateService states) {
        this.jdbc = jdbc;
        this.clock = clock;
        this.json = json;
        this.scopes = scopes;
        this.policy = policy;
        this.states = states;
    }
    /** Joins GenerationStore.complete: do not call from an SSE callback. */
    @Transactional
    public void enqueue(
            UUID generation,
            UUID liveCharacter,
            Map<String, Object> receipt,
            Instant completedAt,
            String user,
            String assistant) {
        if (!Boolean.TRUE.equals(receipt.get("progression_enabled"))
                || liveCharacter == null
                || !liveCharacter.equals(receipt.get("progression_character_id"))) return;
        UUID owner = (UUID) receipt.get("progression_owner_id");
        var current = scopes.capture(liveCharacter, owner);
        if (current == null) return;
        long epoch = ((Number) receipt.get("progression_epoch")).longValue(),
                revision = ((Number) receipt.get("progression_revision")).longValue();
        boolean valid = current.enabled() && current.epoch() == epoch && current.revision() == revision;
        var facts = valid
                ? policy.prepare(user, assistant, current.key())
                : new ConversationProgressionPolicy.Facts("CONTROL_CHANGED", null, List.of());
        long sequence = jdbc.queryForObject(
                "SELECT completed_sequence FROM chat_generations WHERE request_id=?", Long.class, generation);
        jdbc.update(
                "INSERT INTO character_turn_progression(generation_id,owner_id,character_id,epoch,control_revision,policy_version,completed_sequence,completed_at,status,reason,fingerprint,shingles,next_attempt_at,processed_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?::jsonb,?,?) ON CONFLICT(generation_id) DO NOTHING",
                generation,
                owner,
                liveCharacter,
                epoch,
                revision,
                receipt.get("progression_policy"),
                sequence,
                at(completedAt),
                valid ? "PENDING" : "STALE",
                facts.reason(),
                facts.fingerprint(),
                facts.fingerprint() == null ? null : json.writeValueAsString(facts.shingles()),
                at(clock.instant()),
                valid ? null : at(clock.instant()));
    }

    @Transactional(timeout = 5)
    public Work claimNext() {
        Instant now = clock.instant();
        // Never lock a work row before its character: Reset/events use character -> child rows.
        var chars = jdbc.query(
                "SELECT c.id,c.owner_id FROM characters c WHERE EXISTS (SELECT 1 FROM character_turn_progression p WHERE p.character_id=c.id AND p.status IN ('PENDING','RUNNING') AND p.next_attempt_at<=? AND (p.lease_until IS NULL OR p.lease_until<=?) AND NOT EXISTS (SELECT 1 FROM character_turn_progression older WHERE older.character_id=c.id AND older.status IN ('PENDING','RUNNING') AND older.completed_sequence<p.completed_sequence)) ORDER BY c.id LIMIT 1 FOR UPDATE OF c SKIP LOCKED",
                (rs, n) -> new OwnedCharacter(rs.getObject("id", UUID.class), rs.getObject("owner_id", UUID.class)),
                at(now),
                at(now));
        if (chars.isEmpty()) return null;
        UUID character = chars.getFirst().id(), owner = chars.getFirst().ownerId();
        var row = jdbc.queryForObject(
                "SELECT * FROM character_turn_progression WHERE character_id=? AND status IN ('PENDING','RUNNING') ORDER BY completed_sequence LIMIT 1 FOR UPDATE",
                QUEUED_TURN,
                character);
        UUID generation = row.generationId();
        if (row.attempts() >= MAX_ATTEMPTS) {
            terminal(generation, "FAILED", "RETRY_EXHAUSTED");
            return null;
        }
        UUID claim = UUID.randomUUID();
        jdbc.update(
                "UPDATE character_turn_progression SET status='RUNNING',claim_id=?,lease_until=?,attempts=attempts+1 WHERE generation_id=?",
                claim,
                at(now.plus(LEASE)),
                generation);
        return new Work(generation, character, owner, claim);
    }

    @Transactional(timeout = 5)
    public boolean process(Work work) {
        var locked = jdbc.query(
                "SELECT c.id,u.status FROM characters c JOIN app_users u ON u.id=c.owner_id WHERE c.id=? AND c.owner_id=? FOR UPDATE OF c",
                (rs, n) -> new LockedCharacter(rs.getObject("id", UUID.class), rs.getString("status")),
                work.character(),
                work.owner());
        if (locked.isEmpty()) return false;
        var rows = jdbc.query(
                "SELECT * FROM character_turn_progression WHERE generation_id=? AND character_id=? AND owner_id=? AND status='RUNNING' AND claim_id=? FOR UPDATE",
                QUEUED_TURN,
                work.generation(),
                work.character(),
                work.owner(),
                work.claim());
        if (rows.isEmpty()) return false;
        var row = rows.getFirst();
        if (!row.leaseUntil().isAfter(clock.instant())) return false;
        if (!"ACTIVE".equals(locked.getFirst().ownerStatus())) {
            terminal(work.generation(), "STALE", "OWNER_INACTIVE");
            return true;
        }
        var current = scopes.capture(work.character(), work.owner());
        if (current == null
                || !current.enabled()
                || current.epoch() != row.epoch()
                || current.revision() != row.controlRevision()) {
            terminal(work.generation(), "STALE", "CONTROL_CHANGED");
            return true;
        }
        if (row.policyVersion() != VERSION) {
            terminal(work.generation(), "STALE", "POLICY_CHANGED");
            return true;
        }
        Instant completed = row.completedAt();
        if (completed.isBefore(clock.instant().minus(RETENTION))) {
            terminal(work.generation(), "SKIPPED", "RETENTION_EXPIRED");
            return true;
        }
        // Older retries overwrote the reason. Within retention only excluded content lacks a fingerprint.
        var facts = new ConversationProgressionPolicy.Facts(
                row.fingerprint() == null ? "CONTENT" : null, row.fingerprint(), shingles(row.shingles()));
        var prior = jdbc.query(
                "SELECT fingerprint,shingles FROM character_turn_progression WHERE character_id=? AND completed_sequence<? AND completed_at>=? AND fingerprint IS NOT NULL ORDER BY completed_sequence DESC LIMIT ?",
                (rs, n) -> new ConversationProgressionPolicy.Prior(rs.getString(1), shingles(rs.getObject(2))),
                work.character(),
                row.completedSequence(),
                at(completed.minus(RETENTION)),
                HISTORY_LIMIT);
        var previous = jdbc.queryForList(
                "SELECT completed_at FROM character_turn_progression WHERE character_id=? AND credited ORDER BY completed_sequence DESC LIMIT 1",
                Timestamp.class,
                work.character());
        int rolling = jdbc.queryForObject(
                "SELECT count(*) FROM character_turn_progression WHERE character_id=? AND credited AND completed_at>? AND completed_at<=?",
                Integer.class,
                work.character(),
                at(completed.minus(WINDOW)),
                at(completed));
        int appliedRolling = jdbc.queryForObject(
                "SELECT count(*) FROM character_turn_progression WHERE character_id=? AND credited AND processed_at>?",
                Integer.class,
                work.character(),
                at(clock.instant().minus(WINDOW)));
        long earned = jdbc.queryForObject(
                "SELECT count(*) FROM character_turn_progression WHERE character_id=? AND epoch=? AND credited",
                Long.class,
                work.character(),
                current.epoch());
        var decision = policy.decide(
                facts,
                prior,
                completed,
                previous.isEmpty() ? null : previous.getFirst().toInstant(),
                Math.max(rolling, appliedRolling),
                earned);
        if (!decision.credited()) {
            terminal(work.generation(), "SKIPPED", decision.reason());
            return true;
        }
        long before = jdbc.queryForObject(
                "SELECT COALESCE(r.version,0) AS version FROM characters c LEFT JOIN character_relationships r ON r.character_id=c.id WHERE c.id=?",
                Long.class,
                work.character());
        var after = states.applyBasicProgression(
                work.character(), work.owner(), before, decision.familiarity(), decision.trust());
        jdbc.update(
                "UPDATE character_turn_progression SET status='APPLIED',reason='CREDITED',credited=TRUE,familiarity_change=?,trust_change=?,affection_change=?,relationship_version_before=?,relationship_version_after=?,claim_id=NULL,lease_until=NULL,processed_at=? WHERE generation_id=?",
                after.familiarityChange(),
                after.trustChange(),
                after.affectionChange(),
                before,
                after.version(),
                at(clock.instant()),
                work.generation());
        return true;
    }

    @Transactional(timeout = 5)
    public void retry(Work work) {
        if (jdbc.queryForList(
                        "SELECT id FROM characters WHERE id=? AND owner_id=? FOR UPDATE",
                        UUID.class,
                        work.character(),
                        work.owner())
                .isEmpty()) return;
        var rows = jdbc.queryForList(
                "SELECT attempts FROM character_turn_progression WHERE generation_id=? AND claim_id=? AND status='RUNNING' FOR UPDATE",
                Integer.class,
                work.generation(),
                work.claim());
        if (rows.isEmpty()) return;
        int attempts = rows.getFirst();
        if (attempts >= MAX_ATTEMPTS) {
            terminal(work.generation(), "FAILED", "RETRY_EXHAUSTED");
            return;
        }
        jdbc.update(
                "UPDATE character_turn_progression SET status='PENDING',claim_id=NULL,lease_until=NULL,next_attempt_at=? WHERE generation_id=?",
                at(clock.instant().plusSeconds(1L << attempts)),
                work.generation());
    }

    @Transactional(timeout = 5)
    public void purgeExpiredFingerprints() {
        jdbc.update(
                "UPDATE character_turn_progression SET fingerprint=NULL,shingles=NULL WHERE generation_id IN (SELECT generation_id FROM character_turn_progression WHERE fingerprint IS NOT NULL AND completed_at<? LIMIT 500 FOR UPDATE SKIP LOCKED)",
                at(clock.instant().minus(RETENTION)));
    }

    private List<String> shingles(Object value) {
        if (value == null) return List.of();
        var node = json.readTree(value.toString());
        if (!node.isArray() || node.size() > SHINGLE_LIMIT)
            throw new IllegalStateException("Invalid progression representation.");
        var list = new ArrayList<String>();
        for (var item : node) {
            if (!item.isString() || !item.asText().matches("[a-f0-9]{64}"))
                throw new IllegalStateException("Invalid progression representation.");
            list.add(item.asText());
        }
        return List.copyOf(list);
    }

    private void terminal(UUID generation, String status, String reason) {
        jdbc.update(
                "UPDATE character_turn_progression SET status=?,reason=?,claim_id=NULL,lease_until=NULL,processed_at=? WHERE generation_id=?",
                status,
                reason,
                at(clock.instant()),
                generation);
    }

    private static Timestamp at(Instant instant) {
        return Timestamp.from(instant);
    }

    private static Instant instant(Timestamp value) {
        return value == null ? null : value.toInstant();
    }
}
