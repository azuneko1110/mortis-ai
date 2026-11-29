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

    void play(String id, String choice) {
        UUID attempt = UUID.randomUUID();
        int version = RelationshipMilestoneEvents.VERSION;
        gameplay.start(CHARACTER, id, new EventGameplay.StartRequest(version, 0L, attempt));
        gameplay.choose(CHARACTER, id, new EventGameplay.ChoiceRequest(version, 0L, attempt, choice));
    }

    @Test
    void aUserCreatedCharacterCanReachEveryStageThroughMilestones() {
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
        play(RelationshipMilestoneEvents.ACQUAINTANCE_ID, "ask-back");
        var relationship = states.get(CHARACTER).relationship();
        assertThat(relationship.stage()).isEqualTo(Stage.ACQUAINTANCE);
        assertThat(relationship.familiarity()).isEqualTo(12);
        assertThat(relationship.trust()).isEqualTo(7);

        save(35, 25, Stage.ACQUAINTANCE);
        play(RelationshipMilestoneEvents.FAMILIAR_ID, "listen");
        assertThat(states.get(CHARACTER).relationship().stage()).isEqualTo(Stage.FAMILIAR);

        save(70, 60, Stage.FAMILIAR);
        play(RelationshipMilestoneEvents.CLOSE_ID, "thank");
        relationship = states.get(CHARACTER).relationship();
        assertThat(relationship.stage()).isEqualTo(Stage.CLOSE);
        assertThat(relationship.trust()).isEqualTo(64);
        assertThat(gameplay.list(CHARACTER)).allMatch(EventGameplay.Summary::completed);

        assertThat(eventMemories.context(CHARACTER))
                .startsWith("Verified shared experiences")
                .contains(RelationshipMilestoneEvents.SUMMARIES
                        .get(RelationshipMilestoneEvents.ACQUAINTANCE_ID)
                        .get("ask-back"))
                .contains(RelationshipMilestoneEvents.SUMMARIES
                        .get(RelationshipMilestoneEvents.FAMILIAR_ID)
                        .get("listen"))
                .contains(RelationshipMilestoneEvents.SUMMARIES
                        .get(RelationshipMilestoneEvents.CLOSE_ID)
                        .get("thank"));
    }
}
