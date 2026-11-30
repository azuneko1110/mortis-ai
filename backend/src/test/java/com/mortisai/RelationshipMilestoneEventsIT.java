package com.mortisai;

import static com.mortisai.characterstate.CharacterState.*;
import static org.assertj.core.api.Assertions.*;

import com.mortisai.characterevent.*;
import com.mortisai.characterstate.*;
import com.mortisai.security.CurrentUser;
import java.util.*;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.resttestclient.autoconfigure.AutoConfigureTestRestTemplate;
import org.springframework.boot.test.context.*;
import org.springframework.context.annotation.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.*;
import org.testcontainers.junit.jupiter.*;
import org.testcontainers.postgresql.PostgreSQLContainer;

@Testcontainers
@AutoConfigureTestRestTemplate
@Import({AuthTestConfiguration.class, ConversationProgressionIT.Beans.class})
@TestExecutionListeners(
        listeners = AuthenticatedFixture.class,
        mergeMode = TestExecutionListeners.MergeMode.MERGE_WITH_DEFAULTS)
@org.springframework.test.annotation.DirtiesContext(
        classMode = org.springframework.test.annotation.DirtiesContext.ClassMode.AFTER_CLASS)
@SpringBootTest(
        webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = {
            "mortis.security.cookie-secure=false",
            "mortis.progression.worker.enabled=false",
            "mortis.events.milestones.enabled=true"
        })
class RelationshipMilestoneEventsIT {
    static final UUID CHARACTER = UUID.randomUUID();

    @Container
    static final PostgreSQLContainer postgres = new PostgreSQLContainer(
            org.testcontainers.utility.DockerImageName.parse("pgvector/pgvector:0.8.7-pg17-trixie")
                    .asCompatibleSubstituteFor("postgres"));

    @DynamicPropertySource
    static void configuration(DynamicPropertyRegistry p) {
        p.add("spring.datasource.url", postgres::getJdbcUrl);
        p.add("spring.datasource.username", postgres::getUsername);
        p.add("spring.datasource.password", postgres::getPassword);
    }

    @Autowired
    CharacterStateService states;

    @Autowired
    CharacterEventGameplayService gameplay;

    @Autowired
    CharacterEventMemoryResolver eventMemories;

    @Autowired
    JdbcTemplate jdbc;

    @BeforeEach
    void seed() {
        jdbc.execute("TRUNCATE characters,conversations,messages CASCADE");
        jdbc.update(
                "INSERT INTO characters(id,owner_id,name,description,personality,system_prompt,created_at,updated_at) VALUES (?,?,'User-made companion','','Quiet and curious','',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)",
                CHARACTER,
                CurrentUser.id());
    }

    void save(int f, int t, Stage stage) {
        var state = states.get(CHARACTER);
        states.update(
                CHARACTER,
                new Input(
                        f,
                        t,
                        stage,
                        Mood.NEUTRAL,
                        0,
                        Mode.MANUAL,
                        state.relationship().version(),
                        state.emotion().version(),
                        state.settings().version()));
    }

    EventGameplay.Summary summary(String id) {
        return gameplay.list(CHARACTER).stream()
                .filter(s -> s.eventId().equals(id))
                .findFirst()
                .orElseThrow();
    }

    EventGameplay.Resolution play(String id, String choice) {
        UUID attempt = UUID.randomUUID();
        int version = RelationshipMilestoneEvents.VERSION;
        long epoch = summary(id).epoch();
        var detail = gameplay.start(CHARACTER, id, new EventGameplay.StartRequest(version, epoch, attempt, "en"));
        assertThat(detail.choices())
                .extracting(EventGameplay.ChoiceView::id)
                .containsExactlyElementsOf(RelationshipMilestoneEvents.SLOTS);
        return gameplay.choose(CHARACTER, id, new EventGameplay.ChoiceRequest(version, epoch, attempt, choice));
    }

    long scenes() {
        return jdbc.queryForObject(
                "SELECT count(*) FROM character_event_scenes WHERE character_id=?", Long.class, CHARACTER);
    }

    void reset() {
        var s = states.get(CHARACTER);
        states.reset(
                CHARACTER,
                new Versions(
                        s.relationship().version(),
                        s.emotion().version(),
                        s.settings().version()));
    }

    String recall(String event, String slot) {
        return RelationshipMilestoneEvents.TEMPLATE_SUMMARIES.get(event).get(slot);
    }

    @Test
    void aUserCreatedCharacterCanReachEveryStageThroughSlotMilestones() {
        assertThat(gameplay.list(CHARACTER))
                .extracting(EventGameplay.Summary::eventId)
                .containsExactlyInAnyOrder(
                        RelationshipMilestoneEvents.ACQUAINTANCE_ID,
                        RelationshipMilestoneEvents.FAMILIAR_ID,
                        RelationshipMilestoneEvents.CLOSE_ID);
        assertThat(summary(RelationshipMilestoneEvents.ACQUAINTANCE_ID).available())
                .isFalse();

        save(10, 5, Stage.STRANGER);
        assertThat(summary(RelationshipMilestoneEvents.ACQUAINTANCE_ID).available())
                .isTrue();
        assertThat(summary(RelationshipMilestoneEvents.FAMILIAR_ID).available()).isFalse();
        var first = play(RelationshipMilestoneEvents.ACQUAINTANCE_ID, RelationshipMilestoneEvents.HONEST);
        assertThat(first.definitionVersion()).isEqualTo(RelationshipMilestoneEvents.VERSION);
        assertThat(first.content())
                .isEqualTo(RelationshipMilestoneEvents.acquaintance()
                        .presentation()
                        .outcomeContent()
                        .get(RelationshipMilestoneEvents.HONEST));
        var relationship = states.get(CHARACTER).relationship();
        assertThat(relationship.stage()).isEqualTo(Stage.ACQUAINTANCE);
        assertThat(relationship.familiarity()).isEqualTo(12);
        assertThat(relationship.trust()).isEqualTo(7);

        save(35, 25, Stage.ACQUAINTANCE);
        play(RelationshipMilestoneEvents.FAMILIAR_ID, RelationshipMilestoneEvents.SUPPORTIVE);
        assertThat(states.get(CHARACTER).relationship().stage()).isEqualTo(Stage.FAMILIAR);

        save(70, 60, Stage.FAMILIAR);
        play(RelationshipMilestoneEvents.CLOSE_ID, RelationshipMilestoneEvents.PLAYFUL);
        relationship = states.get(CHARACTER).relationship();
        assertThat(relationship.stage()).isEqualTo(Stage.CLOSE);
        assertThat(relationship.familiarity()).isEqualTo(73);
        assertThat(relationship.trust()).isEqualTo(62);
        assertThat(gameplay.list(CHARACTER)).allMatch(EventGameplay.Summary::completed);

        assertThat(jdbc.queryForList(
                        "SELECT source||':'||theme_id||':'||language FROM character_event_scenes WHERE character_id=?",
                        String.class,
                        CHARACTER))
                .hasSize(3)
                .allMatch("TEMPLATE:template:en"::equals);
        assertThat(eventMemories.context(CHARACTER))
                .startsWith("Verified shared experiences")
                .contains(recall(RelationshipMilestoneEvents.ACQUAINTANCE_ID, RelationshipMilestoneEvents.HONEST))
                .contains(recall(RelationshipMilestoneEvents.FAMILIAR_ID, RelationshipMilestoneEvents.SUPPORTIVE))
                .contains(recall(RelationshipMilestoneEvents.CLOSE_ID, RelationshipMilestoneEvents.PLAYFUL));

        // Template summaries describe only template scenes; other scene text is never recalled as fact.
        jdbc.update(
                "UPDATE character_event_scenes SET source='GENERATED', recall='{}'::jsonb WHERE character_id=? AND event_id=?",
                CHARACTER,
                RelationshipMilestoneEvents.CLOSE_ID);
        assertThat(eventMemories.context(CHARACTER))
                .doesNotContain(recall(RelationshipMilestoneEvents.CLOSE_ID, RelationshipMilestoneEvents.PLAYFUL))
                .contains(recall(RelationshipMilestoneEvents.FAMILIAR_ID, RelationshipMilestoneEvents.SUPPORTIVE));

        reset();
        assertThat(scenes()).isZero();
        assertThat(eventMemories.context(CHARACTER)).isEmpty();
    }

    @Test
    void anAttemptKeepsItsStoredSceneAcrossRetriesAndReads() {
        save(10, 5, Stage.STRANGER);
        UUID attempt = UUID.randomUUID();
        String id = RelationshipMilestoneEvents.ACQUAINTANCE_ID;
        var start = new EventGameplay.StartRequest(RelationshipMilestoneEvents.VERSION, 0L, attempt, "zh-CN");
        var started = gameplay.start(CHARACTER, id, start);
        assertThat(started.content())
                .isEqualTo(RelationshipMilestoneEvents.acquaintance()
                        .presentation()
                        .sceneContent());
        assertThat(gameplay.start(CHARACTER, id, start)).isEqualTo(started);
        assertThat(gameplay.get(CHARACTER, id)).isEqualTo(started);
        assertThat(scenes()).isOne();

        // The stored scene, not the definition, supplies the text of this attempt.
        jdbc.update(
                "UPDATE character_event_scenes SET scene=jsonb_set(scene,'{locales,zh-CN,blocks,0,text}','\"一段只属于这次尝试的开场。\"') WHERE attempt_id=?",
                attempt);
        assertThat(gameplay.get(CHARACTER, id)
                        .content()
                        .fallback()
                        .blocks()
                        .getFirst()
                        .text())
                .isEqualTo("一段只属于这次尝试的开场。");
        assertThat(gameplay.get(CHARACTER, id).introduction()).startsWith("一段只属于这次尝试的开场。");
    }

    @Test
    void aStartRejectedAfterTheSceneLeavesNoScene() {
        save(9, 5, Stage.STRANGER);
        assertThatThrownBy(() -> gameplay.start(
                        CHARACTER,
                        RelationshipMilestoneEvents.ACQUAINTANCE_ID,
                        new EventGameplay.StartRequest(RelationshipMilestoneEvents.VERSION, 0L, UUID.randomUUID())))
                .isInstanceOf(EventProblem.class);
        assertThat(scenes()).isZero();
    }

    @Test
    void aVersionOneAttemptStillCompletesWithVersionOneChoices() {
        save(10, 5, Stage.STRANGER);
        UUID attempt = UUID.randomUUID();
        jdbc.update(
                "INSERT INTO character_event_progress(character_id,event_id,definition_version,epoch,attempt_id,status,started_at) VALUES (?,?,1,0,?,'IN_PROGRESS',CURRENT_TIMESTAMP)",
                CHARACTER,
                RelationshipMilestoneEvents.ACQUAINTANCE_ID,
                attempt);
        var detail = gameplay.get(CHARACTER, RelationshipMilestoneEvents.ACQUAINTANCE_ID);
        assertThat(detail.choices())
                .extracting(EventGameplay.ChoiceView::id)
                .containsExactly("linger", "next-time", "ask-back");
        var receipt = gameplay.choose(
                CHARACTER,
                RelationshipMilestoneEvents.ACQUAINTANCE_ID,
                new EventGameplay.ChoiceRequest(RelationshipMilestoneEvents.LEGACY_VERSION, 0L, attempt, "ask-back"));
        assertThat(receipt.definitionVersion()).isEqualTo(RelationshipMilestoneEvents.LEGACY_VERSION);
        assertThat(states.get(CHARACTER).relationship().stage()).isEqualTo(Stage.ACQUAINTANCE);
        assertThat(eventMemories.context(CHARACTER))
                .contains(RelationshipMilestoneEvents.LEGACY_SUMMARIES
                        .get(RelationshipMilestoneEvents.ACQUAINTANCE_ID)
                        .get("ask-back"));
        assertThat(scenes()).isZero();
    }
}
