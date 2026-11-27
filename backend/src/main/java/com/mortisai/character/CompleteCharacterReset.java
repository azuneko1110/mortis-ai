package com.mortisai.character;

import com.mortisai.characterstate.CharacterState.Versions;
import com.mortisai.characterstate.CharacterStateService;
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

    public CompleteCharacterReset(CharacterStateService states, JdbcTemplate jdbc) {
        this.states = states;
        this.jdbc = jdbc;
    }

    @Transactional
    public List<UUID> reset(UUID character, Versions expected) {
        // Acquires the owned character lock, checks all versions, advances the epoch.
        states.reset(character, expected);
        UUID owner = CurrentUser.id();
        var removed = jdbc.queryForList("SELECT id FROM conversations WHERE character_id=? AND owner_id=? ORDER BY id FOR UPDATE",
                UUID.class, character, owner);

        // Reuse the unique generation identity on invitation captures. A DONE capture
        // without a completion sequence is a retired key: no work, matches or cooldown.
        jdbc.update("""
                INSERT INTO character_event_invitation_turns
                    (generation_id, character_id, owner_id, epoch, settings_version, enabled, status)
                SELECT retired.id, ?, ?, 0, 0, FALSE, 'DONE' FROM (
                    SELECT generation_id AS id FROM character_turn_progression WHERE character_id=? AND owner_id=?
                    UNION SELECT g.request_id FROM chat_generations g JOIN conversations c ON c.id=g.conversation_id
                        WHERE c.character_id=? AND c.owner_id=?
                ) retired ON CONFLICT DO NOTHING
                """, character, owner, character, owner, character, owner);
        // Failure cleanup acquires generation receipts before invitation captures.
        jdbc.update("DELETE FROM conversations WHERE character_id=? AND owner_id=?", character, owner);
        jdbc.update("""
                UPDATE character_event_invitation_turns SET status='DONE', enabled=FALSE, matches='[]',
                    epoch=0, settings_version=0, completed_sequence=NULL, completed_at=NULL
                WHERE character_id=? AND owner_id=? AND (status<>'DONE' OR completed_sequence IS NOT NULL)
                """, character, owner);
        jdbc.update("DELETE FROM character_event_invitations WHERE character_id=? AND owner_id=?", character, owner);
        jdbc.update("DELETE FROM character_turn_progression WHERE character_id=? AND owner_id=?", character, owner);
        jdbc.update("UPDATE character_progression_controls SET fingerprint_key=NULL WHERE character_id=?", character);
        jdbc.update("DELETE FROM character_state_evaluations WHERE character_id=?", character);
        jdbc.update("DELETE FROM memory_llm_jobs WHERE character_id=?", character);
        jdbc.update("DELETE FROM character_memories WHERE character_id=?", character);
        jdbc.update("DELETE FROM memory_exclusions WHERE character_id=?", character);
        jdbc.update("DELETE FROM character_memory_settings WHERE character_id=?", character);
        return removed;
    }
}
