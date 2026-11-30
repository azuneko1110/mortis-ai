package com.mortisai.characterevent;

import com.mortisai.security.CurrentUser;
import java.time.Instant;
import java.time.format.DateTimeParseException;
import java.util.*;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

/** Read-only interpretation of historical gameplay receipts, independent of the live event catalog. */
@Component
public class CharacterEventMemoryResolver {
    private static final String HEADING = "Verified shared experiences";
    static final int MAX_EVENTS = 3;
    static final int MAX_CHARACTERS = 512;

    record Outcome(int version, String choice, String outcome) {}

    record Memory(String eventId, Instant completedAt, String summary) {}

    private static final Map<String, Map<Outcome, String>> SUMMARIES = summaries();

    private static Map<String, Map<Outcome, String>> summaries() {
        var all = new HashMap<String, Map<Outcome, String>>();
        all.put(FirstPracticeCharacterEvent.ID, firstPracticeSummaries());
        // Milestone choices map to identically named outcomes. A future version must opt in.
        RelationshipMilestoneEvents.LEGACY_SUMMARIES.forEach((event, byChoice) -> {
            var summaries = new HashMap<Outcome, String>();
            byChoice.forEach((choice, summary) ->
                    summaries.put(new Outcome(RelationshipMilestoneEvents.LEGACY_VERSION, choice, choice), summary));
            RelationshipMilestoneEvents.TEMPLATE_SUMMARIES
                    .get(event)
                    .forEach((slot, summary) ->
                            summaries.put(new Outcome(RelationshipMilestoneEvents.VERSION, slot, slot), summary));
            all.put(event, Map.copyOf(summaries));
        });
        return Map.copyOf(all);
    }

    /** Scene-backed versions whose fixed summaries describe only the authored template scene. */
    private static boolean requiresTemplateScene(String eventId, int version) {
        return version == RelationshipMilestoneEvents.VERSION
                && RelationshipMilestoneEvents.TEMPLATE_SUMMARIES.containsKey(eventId);
    }

    private static Map<Outcome, String> firstPracticeSummaries() {
        var summaries = new HashMap<Outcome, String>();
        // These four archived stories share the same choice meanings. A future version must opt in.
        for (int version : List.of(1, 2, 3, 4)) {
            summaries.put(
                    new Outcome(version, "encourage", "encouraged"),
                    "During their first guitar practice together, the player encouraged the character to try the passage again at their own pace.");
            summaries.put(
                    new Outcome(version, "keep-time", "in-time"),
                    "During their first guitar practice together, the player counted the beat while the character worked through a chord change.");
            summaries.put(
                    new Outcome(version, "take-it-easy", "easygoing"),
                    "During their first guitar practice together, the player reassured the character about missed notes and they played on.");
        }
        return Map.copyOf(summaries);
    }

    private final JdbcClient jdbc;

    public CharacterEventMemoryResolver(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    public String context(UUID character) {
        // The primary keys bound this query to one row per supported event ID. No story text is selected.
        var memories = jdbc.sql("""
                SELECT p.event_id, p.definition_version, p.choice_id, p.outcome_key,
                       p.completed_at, p.resolution->>'completedAt' AS receipt_time, s.source AS scene_source
                FROM character_event_progress p
                JOIN characters c ON c.id = p.character_id
                LEFT JOIN character_event_scenes s ON s.attempt_id = p.attempt_id AND s.character_id = c.id
                LEFT JOIN character_event_epochs e ON e.character_id = c.id
                WHERE c.id = :character AND c.owner_id = :owner AND p.epoch = COALESCE(e.revision, 0)
                  AND p.event_id IN (:events) AND p.status = 'COMPLETED' AND p.choice_id IS NOT NULL
                  AND p.resolution @> jsonb_build_object(
                      'characterId', c.id, 'eventId', p.event_id, 'definitionVersion', p.definition_version,
                      'epoch', p.epoch, 'attemptId', p.attempt_id, 'status', p.status,
                      'choiceId', p.choice_id, 'outcomeId', p.outcome_key)
                """)
                .param("character", character)
                .param("owner", CurrentUser.id())
                .param("events", SUMMARIES.keySet())
                .query((rs, row) -> {
                    String eventId = rs.getString("event_id");
                    var key = new Outcome(
                            rs.getInt("definition_version"), rs.getString("choice_id"), rs.getString("outcome_key"));
                    String summary = requiresTemplateScene(eventId, key.version())
                                    && !"TEMPLATE".equals(rs.getString("scene_source"))
                            ? null
                            : SUMMARIES.get(eventId).get(key);
                    Instant completed = rs.getTimestamp("completed_at").toInstant();
                    return summary != null && matchesCompletionTime(rs.getString("receipt_time"), completed)
                            ? new Memory(eventId, completed, summary)
                            : null;
                })
                .list();
        return format(memories);
    }

    private static boolean matchesCompletionTime(String receiptTime, Instant completed) {
        if (receiptTime == null) return false;
        try {
            return completed.equals(Instant.parse(receiptTime));
        } catch (DateTimeParseException invalid) {
            return false;
        }
    }

    static String format(List<Memory> memories) {
        var ordered = memories.stream()
                .filter(Objects::nonNull)
                .sorted(Comparator.comparing(Memory::completedAt).reversed().thenComparing(Memory::eventId))
                .limit(MAX_EVENTS)
                .toList();
        var result = new StringBuilder(HEADING);
        for (var memory : ordered) {
            String entry = "\n- " + memory.summary();
            if (result.length() + entry.length() > MAX_CHARACTERS) break;
            result.append(entry);
        }
        return result.length() == HEADING.length() ? "" : result.toString();
    }
}
