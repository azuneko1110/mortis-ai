package com.mortisai.characterevent;

import static com.mortisai.characterevent.CharacterEvent.*;

import java.sql.Timestamp;
import java.time.*;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.ObjectMapper;

/**
 * Per-attempt scenes for definitions with {@link Generation} metadata. A scene is stored once per attempt so
 * retries, reloads and receipts always show the same text. Scene text never selects rewards: choice IDs are the
 * definition's fixed slots.
 */
@Component
public class EventSceneStore {
    public static final String TEMPLATE_THEME = "template";
    public static final Set<String> LANGUAGES = Set.of("en", "zh-CN");
    static final Duration ORPHAN_AGE = Duration.ofHours(24);

    public enum Source {
        GENERATED,
        TEMPLATE
    }

    public record Scene(
            UUID attemptId,
            UUID characterId,
            String eventId,
            int definitionVersion,
            long epoch,
            String themeId,
            String language,
            Source source,
            String failure,
            Content scene,
            Map<String, Content> outcomes,
            Map<String, String> recall,
            Instant createdAt) {
        boolean matches(UUID character, Definition definition, long expectedEpoch) {
            return characterId.equals(character)
                    && eventId.equals(definition.id())
                    && definitionVersion == definition.version()
                    && epoch == expectedEpoch;
        }
    }

    private static final TypeReference<Map<String, Content>> OUTCOMES = new TypeReference<>() {};
    private static final TypeReference<Map<String, String>> RECALL = new TypeReference<>() {};

    private final JdbcTemplate jdbc;
    private final ObjectMapper json;
    private final Clock clock;

    public EventSceneStore(JdbcTemplate jdbc, ObjectMapper json, Clock clock) {
        this.jdbc = jdbc;
        this.json = json;
        this.clock = clock;
    }

    public Optional<Scene> find(UUID attempt) {
        return jdbc
                .query(
                        "SELECT attempt_id,character_id,event_id,definition_version,epoch,theme_id,language,source,failure,scene,outcomes,recall,created_at FROM character_event_scenes WHERE attempt_id=?",
                        (rs, row) -> new Scene(
                                rs.getObject("attempt_id", UUID.class),
                                rs.getObject("character_id", UUID.class),
                                rs.getString("event_id"),
                                rs.getInt("definition_version"),
                                rs.getLong("epoch"),
                                rs.getString("theme_id"),
                                rs.getString("language"),
                                Source.valueOf(rs.getString("source")),
                                rs.getString("failure"),
                                json.readValue(rs.getString("scene"), Content.class),
                                json.readValue(rs.getString("outcomes"), OUTCOMES),
                                rs.getString("recall") == null ? null : json.readValue(rs.getString("recall"), RECALL),
                                rs.getTimestamp("created_at").toInstant()),
                        attempt)
                .stream()
                .findFirst();
    }

    /** Returns the attempt's stored scene, storing the definition's authored template when none exists yet. */
    public Scene ensure(UUID character, Definition definition, long epoch, UUID attempt, String language) {
        var existing = find(attempt);
        if (existing.isEmpty()) {
            insertTemplate(character, definition, epoch, attempt, language, null);
            existing = find(attempt);
        }
        var scene = existing.orElseThrow();
        if (!scene.matches(character, definition, epoch)) throw new EventProblem(EventProblem.Code.STALE_ATTEMPT);
        return scene;
    }

    void insertTemplate(
            UUID character, Definition definition, long epoch, UUID attempt, String language, String failure) {
        var presentation = definition.presentation();
        insert(
                character,
                definition,
                epoch,
                attempt,
                TEMPLATE_THEME,
                language,
                Source.TEMPLATE,
                failure,
                presentation.sceneContent(),
                presentation.outcomeContent(),
                null);
    }

    void insert(
            UUID character,
            Definition definition,
            long epoch,
            UUID attempt,
            String theme,
            String language,
            Source source,
            String failure,
            Content scene,
            Map<String, Content> outcomes,
            Map<String, String> recall) {
        if (definition.generation() == null) throw new IllegalArgumentException("Definition has no scene slots.");
        var now = clock.instant();
        // Scenes whose attempt never started (eligibility changed between scene and start) are kept briefly
        // so retries reuse them, then dropped here instead of by a background job.
        jdbc.update(
                "DELETE FROM character_event_scenes s WHERE s.character_id=? AND s.created_at<? AND NOT EXISTS (SELECT 1 FROM character_event_progress p WHERE p.attempt_id=s.attempt_id)",
                character,
                Timestamp.from(now.minus(ORPHAN_AGE)));
        jdbc.update(
                "INSERT INTO character_event_scenes(attempt_id,character_id,event_id,definition_version,epoch,theme_id,language,source,failure,scene,outcomes,recall,created_at) VALUES (?,?,?,?,?,?,?,?,?,?::jsonb,?::jsonb,?::jsonb,?) ON CONFLICT (attempt_id) DO NOTHING",
                attempt,
                character,
                definition.id(),
                definition.version(),
                epoch,
                theme,
                language(language),
                source.name(),
                failure,
                json.writeValueAsString(scene),
                json.writeValueAsString(outcomes),
                recall == null ? null : json.writeValueAsString(recall),
                Timestamp.from(now));
    }

    /** A supported scene language; anything else (including none) is the default zh-CN. */
    public static String language(String requested) {
        return LANGUAGES.contains(requested) ? requested : "zh-CN";
    }

    /** The playable presentation for one attempt: fixed slot IDs, scene-specific text. */
    public static Presentation presentation(Definition definition, Scene scene) {
        var fallback = scene.scene().fallback();
        var choices = definition.presentation().choices().stream()
                .map(choice -> new Choice(choice.id(), fallback.choices().get(choice.id()), choice.outcomeKey()))
                .toList();
        var narration = new HashMap<String, String>();
        scene.outcomes()
                .forEach((slot, content) ->
                        narration.put(slot, plain(content.fallback().blocks())));
        return new Presentation(
                fallback.title(), plain(fallback.blocks()), choices, narration, scene.scene(), scene.outcomes());
    }

    /** Plain-text fallback for older clients: dialogue in corner brackets, blocks separated by blank lines. */
    static String plain(List<Block> blocks) {
        var out = new StringBuilder();
        for (var block : blocks) {
            if (!out.isEmpty()) out.append("\n\n");
            out.append("dialogue".equals(block.type()) ? "「" + block.text() + "」" : block.text());
        }
        return out.toString();
    }
}
