package com.mortisai;

import org.springframework.dao.PessimisticLockingFailureException;
import org.springframework.jdbc.core.JdbcTemplate;

/**
 * Shared per-test cleanup for ITs whose application context keeps background workers running.
 *
 * <p>TRUNCATE takes ACCESS EXCLUSIVE locks in the order the tables are listed. The application
 * locks a character before its child rows (see {@code ConversationProgressionStore.claimNext},
 * which {@code ConversationProgressionWorker} polls every second), so cleanup must lock
 * {@code characters} first too. Listing it last let the poller hold {@code characters} while
 * waiting for {@code character_turn_progression}, which TRUNCATE already held: a deadlock.
 */
final class TestDatabase {
    /** Parents first, matching the application's character -> child lock order. */
    private static final String TABLES =
            "characters,conversations,messages,message_images,chat_generations,character_event_invitations,character_event_invitation_turns,character_turn_progression,character_progression_controls,character_event_scenes,character_event_progress,character_event_epochs,portrait_cleanup,chat_image_cleanup,character_portraits,character_lore_entries,conversation_summary_jobs,conversation_summaries,character_state_evaluation_turns,character_state_evaluations,character_state_settings,character_emotions,character_relationships,character_romance_events,memory_llm_turns,memory_llm_jobs,memory_embeddings,memory_extraction_receipts,memory_exclusions,character_memories,character_memory_settings";

    private static final int ATTEMPTS = 5;

    private TestDatabase() {}

    /** Truncates all character-owned data, plus any extra tables, retrying a lost deadlock. */
    static void reset(JdbcTemplate jdbc, String... extraTables) {
        String sql = "TRUNCATE " + TABLES + (extraTables.length == 0 ? "" : "," + String.join(",", extraTables));
        for (int attempt = 1; ; attempt++) {
            try {
                jdbc.execute(sql);
                return;
            } catch (PessimisticLockingFailureException e) {
                // Backstop for an in-flight one-shot worker (e.g. memory extraction) that locked a
                // child table before its FK check reached characters. Postgres aborted only our
                // statement; the worker finishes and the retry succeeds.
                if (attempt == ATTEMPTS) throw e;
                try {
                    Thread.sleep(50L * attempt);
                } catch (InterruptedException interrupted) {
                    Thread.currentThread().interrupt();
                    throw e;
                }
            }
        }
    }
}
