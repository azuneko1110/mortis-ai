package com.mortisai.character;

import com.mortisai.characterstate.CharacterState.Versions;
import com.mortisai.characterstate.CharacterStateService;
import com.mortisai.chatimage.ChatImageStore;
import com.mortisai.security.CurrentUser;
import java.util.List;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class CompleteCharacterReset {
    private final CharacterStateService states;
    private final JdbcTemplate jdbc;
    private final ChatImageStore images;

    public CompleteCharacterReset(CharacterStateService states, JdbcTemplate jdbc, ChatImageStore images) {
        this.images = images;
        this.states = states;
        this.jdbc = jdbc;
    }

    @Transactional
    public List<UUID> reset(UUID character, Versions expected) {
        // Acquires the owned character lock, checks all versions, advances the epoch.
        states.reset(character, expected);
        UUID owner = CurrentUser.id();
        var removed = jdbc.queryForList(
                "SELECT id FROM conversations WHERE character_id=? AND owner_id=? ORDER BY id FOR UPDATE",
                UUID.class,
                character,
                owner);

        // Retire this character's generation identities so their request IDs cannot be replayed. The registry is the
        // invitation-capture table kept from the retired event feature: a DONE row without a completion sequence is a
        // retired key. The UPDATE below also retires any capture rows written before events were removed.
        jdbc.update("""
                INSERT INTO character_event_invitation_turns
                    (generation_id, character_id, owner_id, epoch, settings_version, enabled, status)
                SELECT retired.id, ?, ?, 0, 0, FALSE, 'DONE' FROM (
                    SELECT generation_id AS id FROM character_turn_progression WHERE character_id=? AND owner_id=?
                    UNION SELECT g.request_id FROM chat_generations g JOIN conversations c ON c.id=g.conversation_id
                        WHERE c.character_id=? AND c.owner_id=?
                ) retired ON CONFLICT DO NOTHING
                """, character, owner, character, owner, character, owner);
        images.retireLockedConversations(removed);
        // Failure cleanup acquires generation receipts before invitation captures.
        jdbc.update("DELETE FROM conversations WHERE character_id=? AND owner_id=?", character, owner);
        jdbc.update("""
                UPDATE character_event_invitation_turns SET status='DONE', enabled=FALSE, matches='[]',
                    epoch=0, settings_version=0, completed_sequence=NULL, completed_at=NULL
                WHERE character_id=? AND owner_id=? AND (status<>'DONE' OR completed_sequence IS NOT NULL)
                """, character, owner);
        // Only discard a progression identity after its own retired capture is durable.
        // A different character may already own the unique invitation capture for this key.
        jdbc.update("""
                DELETE FROM character_turn_progression p USING character_event_invitation_turns t
                WHERE p.character_id=? AND p.owner_id=? AND t.generation_id=p.generation_id
                    AND t.character_id=p.character_id AND t.owner_id=p.owner_id
                    AND t.status='DONE' AND t.completed_sequence IS NULL
                """, character, owner);
        jdbc.update("""
                UPDATE character_turn_progression SET status='STALE', reason='COMPLETE_RESET',
                    credited=FALSE, familiarity_change=0, trust_change=0, affection_change=0, fingerprint=NULL, shingles=NULL,
                    relationship_version_before=NULL, relationship_version_after=NULL, attempts=0,
                    claim_id=NULL, lease_until=NULL, processed_at=CURRENT_TIMESTAMP
                WHERE character_id=? AND owner_id=?
                """, character, owner);
        jdbc.update("UPDATE character_progression_controls SET fingerprint_key=NULL WHERE character_id=?", character);
        jdbc.update("DELETE FROM character_state_evaluations WHERE character_id=?", character);
        jdbc.update("DELETE FROM memory_llm_jobs WHERE character_id=?", character);
        jdbc.update("DELETE FROM character_memories WHERE character_id=?", character);
        jdbc.update("DELETE FROM memory_exclusions WHERE character_id=?", character);
        jdbc.update("DELETE FROM character_memory_settings WHERE character_id=?", character);
        return removed;
    }
}
