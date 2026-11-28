package com.mortisai;

import static com.mortisai.characterevent.CharacterEvent.*;
import static com.mortisai.characterstate.CharacterState.*;
import static org.assertj.core.api.Assertions.*;

import com.mortisai.character.CharacterService;
import com.mortisai.character.dto.CharacterRequest;
import com.mortisai.characterevent.*;
import com.mortisai.characterstate.*;
import com.mortisai.common.exception.*;
import com.mortisai.conversation.ConversationService;
import com.mortisai.conversation.dto.CreateConversationRequest;
import com.mortisai.security.CurrentUser;
import java.util.*;
import java.util.concurrent.*;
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
@Import({AuthTestConfiguration.class, CharacterStateIT.Providers.class, CharacterEventIT.Definitions.class})
@TestPropertySource(properties = "mortis.security.cookie-secure=false")
@TestExecutionListeners(
        listeners = AuthenticatedFixture.class,
        mergeMode = TestExecutionListeners.MergeMode.MERGE_WITH_DEFAULTS)
@org.springframework.test.annotation.DirtiesContext(
        classMode = org.springframework.test.annotation.DirtiesContext.ClassMode.AFTER_CLASS)
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
class CharacterEventIT {
    @Container
    static final PostgreSQLContainer postgres = new PostgreSQLContainer(
            org.testcontainers.utility.DockerImageName.parse("pgvector/pgvector:0.8.7-pg17-trixie")
                    .asCompatibleSubstituteFor("postgres"));

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry p) {
        p.add("spring.datasource.url", postgres::getJdbcUrl);
        p.add("spring.datasource.username", postgres::getUsername);
        p.add("spring.datasource.password", postgres::getPassword);
    }

    @Autowired
    CharacterEventService events;

    @Autowired
    CharacterStateService states;

    @Autowired
    CharacterService characters;

    @Autowired
    ConversationService conversations;

    @Autowired
    JdbcTemplate jdbc;

    @TestConfiguration
    static class Definitions {
        @Bean
        Definition intro() {
            return definition("test-intro", Stage.STRANGER, 5, 5, Set.of(), Type.STORY, new Outcome(1, 2, null));
        }

        @Bean
        Definition progression() {
            return definition(
                    "test-progress",
                    Stage.STRANGER,
                    10,
                    10,
                    Set.of("test-intro"),
                    Type.RELATIONSHIP_PROGRESSION,
                    new Outcome(2, 3, Stage.ACQUAINTANCE));
        }

        @Bean
        Definition threshold() {
            return definition(
                    "test-threshold",
                    Stage.STRANGER,
                    0,
                    0,
                    Set.of(),
                    Type.RELATIONSHIP_PROGRESSION,
                    new Outcome(0, 0, Stage.ACQUAINTANCE));
        }

        @Bean
        Definition reward() {
            return definition("test-reward", Stage.STRANGER, 0, 0, Set.of(), Type.STORY, new Outcome(-100, 100, null));
        }

        @Bean
        Definition scoped() {
            return new Definition(
                    "test-scoped",
                    1,
                    UUID.fromString("00000000-0000-0000-0000-000000000001"),
                    Stage.STRANGER,
                    0,
                    0,
                    Set.of(),
                    Type.STORY,
                    Map.of("finish", new Outcome(0, 0, null)));
        }

        static Definition definition(
                String id,
                Stage stage,
                int familiarity,
                int trust,
                Set<String> prerequisites,
                Type type,
                Outcome outcome) {
            return new Definition(
                    id,
                    1,
                    null,
                    stage,
                    familiarity,
                    trust,
                    prerequisites,
                    type,
                    Map.of("finish", outcome, "alternate", outcome));
        }
    }

    @BeforeEach
    void clean() {
        jdbc.execute("TRUNCATE characters,conversations,messages CASCADE");
    }

    UUID character() {
        return characters
                .create(new CharacterRequest("Event fixture", "", "moon", "Stable persona", "Stable guidance"))
                .id();
    }

    Versions versions(View state) {
        return new Versions(
                state.relationship().version(),
                state.emotion().version(),
                state.settings().version());
    }

    Input input(View state, int familiarity, int trust, Stage stage) {
        return new Input(
                familiarity,
                trust,
                stage,
                state.emotion().mood(),
                state.emotion().intensity(),
                state.settings().mode(),
                state.relationship().version(),
                state.emotion().version(),
                state.settings().version());
    }

    View scores(UUID character, int familiarity, int trust, Stage stage) {
        return states.update(character, input(states.get(character), familiarity, trust, stage));
    }

    Progress start(UUID character, String event) {
        return events.start(character, event, events.get(character, event).epoch(), UUID.randomUUID());
    }

    Progress finish(Progress progress) {
        return events.complete(
                progress.characterId(), progress.eventId(), progress.epoch(), progress.attemptId(), "finish");
    }

    List<Map<String, Object>> stateRows(UUID character) {
        return List.of(
                jdbc.queryForMap("SELECT * FROM character_relationships WHERE character_id=?", character),
                jdbc.queryForMap("SELECT * FROM character_emotions WHERE character_id=?", character),
                jdbc.queryForMap("SELECT * FROM character_state_settings WHERE character_id=?", character));
    }

    @Test
    void eligibilityUsesAuthoritativeScoresStageAndPrerequisites() {
        UUID character = character();
        assertThat(events.get(character, "test-intro").status()).isEqualTo(Status.LOCKED);
        assertThatThrownBy(() -> start(character, "test-intro")).isInstanceOf(InvalidReferenceException.class);
        scores(character, 5, 4, Stage.STRANGER);
        assertThat(events.get(character, "test-intro").status()).isEqualTo(Status.LOCKED);
        scores(character, 5, 5, Stage.STRANGER);
        assertThat(events.get(character, "test-intro").status()).isEqualTo(Status.AVAILABLE);
        scores(character, 15, 20, Stage.STRANGER);
        assertThat(events.get(character, "test-progress").status()).isEqualTo(Status.LOCKED);
        finish(start(character, "test-intro"));
        assertThat(events.get(character, "test-progress").status()).isEqualTo(Status.AVAILABLE);
        assertThat(events.list(character)).hasSize(4);
        scores(character, 20, 20, Stage.ACQUAINTANCE);
        assertThat(events.get(character, "test-progress").status()).isEqualTo(Status.LOCKED);
    }

    @Test
    void startIsIdempotentAndInvalidTransitionsCannotCreateProgress() {
        UUID character = character();
        scores(character, 15, 20, Stage.STRANGER);
        UUID attempt = UUID.randomUUID();
        assertThatThrownBy(() -> events.complete(character, "test-intro", 0, attempt, "finish"))
                .isInstanceOf(EventConflict.class);
        var active = events.start(character, "test-intro", 0, attempt);
        assertThat(active.status()).isEqualTo(Status.IN_PROGRESS);
        assertThat(active.definitionVersion()).isEqualTo(1);
        assertThat(active.version()).isZero();
        assertThat(events.start(character, "test-intro", 0, attempt)).isEqualTo(active);
        assertThatThrownBy(() -> start(character, "test-intro")).isInstanceOf(EventConflict.class);
        assertThatThrownBy(() -> events.complete(character, "test-intro", 0, UUID.randomUUID(), "finish"))
                .isInstanceOf(EventConflict.class);
        assertThatThrownBy(() -> events.complete(character, "test-intro", 0, attempt, "forged-reward"))
                .isInstanceOf(InvalidReferenceException.class);
        assertThatThrownBy(() -> events.complete(character, "test-intro", 0, attempt, null))
                .isInstanceOf(InvalidReferenceException.class);
        assertThat(events.get(character, "test-intro").progress()).isEqualTo(active);
    }

    @Test
    void progressionPromotesExactlyOneStageAndCompletesOnlyOnce() {
        UUID character = character();
        scores(character, 15, 20, Stage.STRANGER);
        finish(start(character, "test-intro"));
        var before = states.get(character);
        var active = start(character, "test-progress");
        var completed = finish(active);
        assertThat(completed.status()).isEqualTo(Status.COMPLETED);
        assertThat(completed.completedAt()).isNotNull();
        assertThat(completed.version()).isEqualTo(1);
        var after = states.get(character);
        assertThat(after.relationship().stage()).isEqualTo(Stage.ACQUAINTANCE);
        assertThat(after.relationship().familiarity())
                .isEqualTo(before.relationship().familiarity() + 2);
        assertThat(after.relationship().trust()).isEqualTo(before.relationship().trust() + 3);
        var rows = stateRows(character);
        assertThat(finish(active)).isEqualTo(completed);
        assertThat(events.start(character, "test-progress", active.epoch(), active.attemptId()))
                .isEqualTo(completed);
        assertThat(stateRows(character)).isEqualTo(rows);
        assertThatThrownBy(() ->
                        events.complete(character, "test-progress", active.epoch(), active.attemptId(), "alternate"))
                .isInstanceOf(EventConflict.class);
    }

    @Test
    void insufficientPromotionThresholdsRollbackAndLeaveTheAttemptInProgress() {
        UUID character = character();
        var active = start(character, "test-threshold");
        assertThatThrownBy(() -> finish(active)).isInstanceOf(InvalidReferenceException.class);
        assertThat(states.get(character).relationship().stage()).isEqualTo(Stage.STRANGER);
        assertThat(events.get(character, "test-threshold").progress()).isEqualTo(active);
        assertThat(jdbc.queryForObject(
                        "SELECT count(*) FROM character_relationships WHERE character_id=?", Integer.class, character))
                .isZero();
        scores(character, 10, 10, Stage.STRANGER);
        finish(active);
        assertThat(states.get(character).relationship().stage()).isEqualTo(Stage.ACQUAINTANCE);
    }

    @Test
    void rewardsAreBoundedAndLeaveMoodClockAndSettingsUntouched() {
        UUID character = character();
        var before = states.get(character);
        states.update(
                character,
                new Input(
                        15,
                        20,
                        Stage.STRANGER,
                        Mood.CALM,
                        30,
                        Mode.LLM_ASSISTED,
                        before.relationship().version(),
                        before.emotion().version(),
                        before.settings().version()));
        var emotion = jdbc.queryForMap("SELECT * FROM character_emotions WHERE character_id=?", character);
        var settings = jdbc.queryForMap("SELECT * FROM character_state_settings WHERE character_id=?", character);
        finish(start(character, "test-reward"));
        var after = states.get(character);
        assertThat(after.relationship().familiarity()).isZero();
        assertThat(after.relationship().trust()).isEqualTo(100);
        assertThat(after.relationship().stage()).isEqualTo(Stage.STRANGER);
        assertThat(jdbc.queryForMap("SELECT * FROM character_emotions WHERE character_id=?", character))
                .isEqualTo(emotion);
        assertThat(jdbc.queryForMap("SELECT * FROM character_state_settings WHERE character_id=?", character))
                .isEqualTo(settings);
    }

    @Test
    void prerequisitesAreCharacterScopedAndCheckedAgainAtCompletion() {
        UUID first = character(), second = character();
        scores(first, 15, 20, Stage.STRANGER);
        scores(second, 15, 20, Stage.STRANGER);
        finish(start(second, "test-intro"));
        assertThat(events.get(first, "test-progress").status()).isEqualTo(Status.LOCKED);
        finish(start(first, "test-intro"));
        var active = start(first, "test-progress");
        jdbc.update("DELETE FROM character_event_progress WHERE character_id=? AND event_id='test-intro'", first);
        assertThatThrownBy(() -> finish(active)).isInstanceOf(InvalidReferenceException.class);
        assertThat(states.get(first).relationship().stage()).isEqualTo(Stage.STRANGER);
    }

    @Test
    void manualEditsAreRecheckedInsteadOfBeingOverwrittenByAnOldAttempt() {
        UUID character = character();
        scores(character, 15, 20, Stage.STRANGER);
        var active = start(character, "test-intro");
        var manual = scores(character, 30, 40, Stage.ACQUAINTANCE);
        assertThatThrownBy(() -> finish(active)).isInstanceOf(InvalidReferenceException.class);
        assertThat(states.get(character).relationship()).isEqualTo(manual.relationship());
        scores(character, 4, 4, Stage.STRANGER);
        assertThatThrownBy(() -> finish(active)).isInstanceOf(InvalidReferenceException.class);
        scores(character, 30, 40, Stage.STRANGER);
        finish(active);
        assertThat(states.get(character).relationship().familiarity()).isEqualTo(31);
        assertThat(states.get(character).relationship().trust()).isEqualTo(42);
    }

    @Test
    void definitionRevisionChangesRejectUnfinishedAttempts() {
        UUID character = character();
        scores(character, 15, 20, Stage.STRANGER);
        var active = start(character, "test-intro");
        jdbc.update("UPDATE character_event_progress SET definition_version=2 WHERE character_id=?", character);
        assertThatThrownBy(() -> finish(active)).isInstanceOf(EventConflict.class);
        assertThat(states.get(character).relationship().familiarity()).isEqualTo(15);
    }

    @Test
    void progressSurvivesAllSourceConversationsAndIsSharedWithNewConversations() {
        UUID character = character();
        scores(character, 15, 20, Stage.STRANGER);
        UUID first = conversations
                .create(new CreateConversationRequest("First", character))
                .id();
        UUID second = conversations
                .create(new CreateConversationRequest("Second", character))
                .id();
        var active = start(character, "test-intro");
        conversations.delete(first);
        assertThat(events.get(conversations.get(second).characterId(), "test-intro")
                        .progress())
                .isEqualTo(active);
        conversations.delete(second);
        assertThat(events.get(character, "test-intro").progress()).isEqualTo(active);
        var completed = finish(active);
        UUID next = conversations
                .create(new CreateConversationRequest("Next", character))
                .id();
        assertThat(events.get(conversations.get(next).characterId(), "test-intro")
                        .progress())
                .isEqualTo(completed);
        conversations.delete(next);
        assertThat(events.get(character, "test-intro").progress()).isEqualTo(completed);
        assertThat(states.get(character).relationship().familiarity()).isEqualTo(16);
    }

    @Test
    void resetClearsProgressIncrementsEpochAndRejectsOldStartAndCompletionRequests() {
        UUID character = character();
        scores(character, 15, 20, Stage.STRANGER);
        var completed = finish(start(character, "test-intro"));
        var active = start(character, "test-progress");
        states.reset(character, versions(states.get(character)));
        assertThat(events.get(character, "test-intro").epoch()).isEqualTo(1);
        assertThat(events.get(character, "test-intro").progress()).isNull();
        assertThatThrownBy(() -> finish(active)).isInstanceOf(EventConflict.class);
        assertThatThrownBy(() -> finish(completed)).isInstanceOf(EventConflict.class);
        assertThatThrownBy(() -> events.start(character, "test-intro", 0, completed.attemptId()))
                .isInstanceOf(EventConflict.class);
        assertThatThrownBy(() -> events.complete(character, "test-intro", 1, completed.attemptId(), "finish"))
                .isInstanceOf(EventConflict.class);
        scores(character, 15, 20, Stage.STRANGER);
        var replay = finish(start(character, "test-intro"));
        assertThat(replay.epoch()).isEqualTo(1);
        assertThat(replay.attemptId()).isNotEqualTo(completed.attemptId());
        assertThat(states.get(character).relationship().familiarity()).isEqualTo(16);
        states.reset(character, versions(states.get(character)));
        assertThat(events.get(character, "test-intro").epoch()).isEqualTo(2);
        assertThatThrownBy(() -> finish(replay)).isInstanceOf(EventConflict.class);
        assertThat(states.get(character).relationship().familiarity()).isZero();
    }

    @Test
    void crossUserCharacterAndDefinitionManipulationCannotResolveAnAttempt() {
        UUID first = character(), second = character();
        scores(first, 15, 20, Stage.STRANGER);
        scores(second, 15, 20, Stage.STRANGER);
        var active = start(first, "test-intro");
        var otherActive = start(second, "test-intro");
        assertThatThrownBy(() -> events.complete(second, "test-intro", 0, active.attemptId(), "finish"))
                .isInstanceOf(EventConflict.class);
        assertThatThrownBy(() -> events.complete(first, "test-threshold", 0, active.attemptId(), "finish"))
                .isInstanceOf(EventConflict.class);
        assertThatThrownBy(() -> events.get(first, "test-scoped")).isInstanceOf(ResourceNotFoundException.class);
        assertThatThrownBy(() -> events.get(first, "../unknown")).isInstanceOf(ResourceNotFoundException.class);
        UUID owner = CurrentUser.id(), other = UUID.randomUUID();
        jdbc.update(
                "INSERT INTO app_users(id,email,normalized_email,password_hash,display_name,role,status) SELECT ?,?,?,password_hash,'Event member','MEMBER','ACTIVE' FROM app_users WHERE id=?",
                other,
                other + "@example.test",
                other + "@example.test",
                owner);
        CurrentUser.runAs(new CurrentUser.Identity(other, "MEMBER", 0, "internal-test"), () -> {
            assertThatThrownBy(() -> events.list(first)).isInstanceOf(ResourceNotFoundException.class);
            assertThatThrownBy(() -> events.get(first, "test-intro")).isInstanceOf(ResourceNotFoundException.class);
            assertThatThrownBy(() -> events.start(first, "test-intro", 0, UUID.randomUUID()))
                    .isInstanceOf(ResourceNotFoundException.class);
            assertThatThrownBy(() -> finish(active)).isInstanceOf(ResourceNotFoundException.class);
        });
        assertThat(CurrentUser.id()).isEqualTo(owner);
        assertThat(events.get(first, "test-intro").progress()).isEqualTo(active);
        assertThat(events.get(second, "test-intro").progress()).isEqualTo(otherActive);
        assertThat(states.get(first).relationship().familiarity()).isEqualTo(15);
    }

    @Test
    void attemptIdsCannotBeReusedAcrossCharactersOrEvents() {
        UUID first = character(), second = character();
        scores(first, 15, 20, Stage.STRANGER);
        scores(second, 15, 20, Stage.STRANGER);
        var active = start(first, "test-intro");
        assertThatThrownBy(() -> events.start(second, "test-intro", 0, active.attemptId()))
                .isInstanceOf(EventConflict.class);
        assertThatThrownBy(() -> events.start(first, "test-threshold", 0, active.attemptId()))
                .isInstanceOf(EventConflict.class);
        assertThat(events.get(second, "test-intro").progress()).isNull();
    }

    @Test
    void characterDeletionCascadesProgressAndEpochsAndRetainsConversations() {
        UUID character = character();
        scores(character, 15, 20, Stage.STRANGER);
        finish(start(character, "test-intro"));
        UUID conversation = conversations
                .create(new CreateConversationRequest("Keep history", character))
                .id();
        characters.delete(character);
        assertThat(conversations.get(conversation).characterId()).isNull();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM character_event_progress", Integer.class))
                .isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM character_event_epochs", Integer.class))
                .isZero();
        assertThatThrownBy(() -> events.list(character)).isInstanceOf(ResourceNotFoundException.class);
    }

    @Test
    void receiptFailureRollsBackRelationshipRewardsAndPromotion() {
        UUID character = character();
        scores(character, 15, 20, Stage.STRANGER);
        finish(start(character, "test-intro"));
        var active = start(character, "test-progress");
        var before = stateRows(character);
        jdbc.execute(
                "ALTER TABLE character_event_progress ADD CONSTRAINT test_completion_failure CHECK (event_id<>'test-progress' OR status<>'COMPLETED')");
        try {
            assertThatThrownBy(() -> finish(active))
                    .isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
            assertThat(stateRows(character)).isEqualTo(before);
            assertThat(events.get(character, "test-progress").progress()).isEqualTo(active);
        } finally {
            jdbc.execute("ALTER TABLE character_event_progress DROP CONSTRAINT test_completion_failure");
        }
        finish(active);
        assertThat(states.get(character).relationship().stage()).isEqualTo(Stage.ACQUAINTANCE);
    }

    @Test
    void failedResetCannotClearProgressOrAdvanceItsEpoch() {
        UUID character = character();
        scores(character, 15, 20, Stage.STRANGER);
        var active = start(character, "test-intro");
        var before = stateRows(character);
        jdbc.execute(
                "CREATE TABLE test_reset_blocker(character_id UUID,event_id VARCHAR(80),FOREIGN KEY(character_id,event_id) REFERENCES character_event_progress(character_id,event_id))");
        jdbc.update("INSERT INTO test_reset_blocker VALUES (?,?)", character, "test-intro");
        try {
            assertThatThrownBy(() -> states.reset(character, versions(states.get(character))))
                    .isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
            assertThat(stateRows(character)).isEqualTo(before);
            assertThat(events.get(character, "test-intro").epoch()).isZero();
            assertThat(events.get(character, "test-intro").progress()).isEqualTo(active);
        } finally {
            jdbc.execute("DROP TABLE test_reset_blocker");
        }
    }

    @Test
    void concurrentStartsWithDifferentIdsCreateOnlyOneAttempt() throws Exception {
        UUID character = character();
        scores(character, 15, 20, Stage.STRANGER);
        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            var requests = new ArrayList<Future<Progress>>();
            for (int i = 0; i < 6; i++)
                requests.add(executor.submit(CurrentUser.callable(() -> {
                    try {
                        return start(character, "test-intro");
                    } catch (EventConflict conflict) {
                        return null;
                    }
                })));
            var successes = new ArrayList<Progress>();
            for (var request : requests) {
                var result = request.get(10, TimeUnit.SECONDS);
                if (result != null) successes.add(result);
            }
            assertThat(successes).hasSize(1);
        }
        assertThat(jdbc.queryForObject(
                        "SELECT count(*) FROM character_event_progress WHERE character_id=?", Integer.class, character))
                .isEqualTo(1);
    }

    @Test
    void concurrentExactStartAndCompletionReplaysApplyOneReward() throws Exception {
        UUID character = character();
        scores(character, 15, 20, Stage.STRANGER);
        UUID attempt = UUID.randomUUID();
        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            var starts = new ArrayList<Future<Progress>>();
            for (int i = 0; i < 6; i++)
                starts.add(
                        executor.submit(CurrentUser.callable(() -> events.start(character, "test-intro", 0, attempt))));
            var active = starts.getFirst().get(10, TimeUnit.SECONDS);
            for (var request : starts)
                assertThat(request.get(10, TimeUnit.SECONDS)).isEqualTo(active);
            var before = states.get(character);
            var finishes = new ArrayList<Future<Progress>>();
            for (int i = 0; i < 6; i++) finishes.add(executor.submit(CurrentUser.callable(() -> finish(active))));
            var completed = finishes.getFirst().get(10, TimeUnit.SECONDS);
            for (var request : finishes)
                assertThat(request.get(10, TimeUnit.SECONDS)).isEqualTo(completed);
            assertThat(states.get(character).relationship().version())
                    .isEqualTo(before.relationship().version() + 1);
        }
        assertThat(states.get(character).relationship().familiarity()).isEqualTo(16);
        assertThat(states.get(character).relationship().trust()).isEqualTo(22);
    }

    @Test
    void racingResetAndCompletionProduceOneConsistentOutcome() throws Exception {
        UUID character = character();
        scores(character, 15, 20, Stage.STRANGER);
        var active = start(character, "test-intro");
        var before = states.get(character);
        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            var completion = executor.submit(CurrentUser.callable(() -> {
                try {
                    finish(active);
                    return true;
                } catch (EventConflict conflict) {
                    return false;
                }
            }));
            var reset = executor.submit(CurrentUser.callable(() -> {
                try {
                    states.reset(character, versions(before));
                    return true;
                } catch (StateConflict conflict) {
                    return false;
                }
            }));
            boolean completed = completion.get(10, TimeUnit.SECONDS), resetApplied = reset.get(10, TimeUnit.SECONDS);
            assertThat(completed).isNotEqualTo(resetApplied);
            if (resetApplied) {
                assertThat(states.get(character).relationship().familiarity()).isZero();
                assertThat(events.get(character, "test-intro").epoch()).isEqualTo(1);
                assertThat(events.get(character, "test-intro").progress()).isNull();
            } else {
                assertThat(states.get(character).relationship().familiarity()).isEqualTo(16);
                assertThat(events.get(character, "test-intro").status()).isEqualTo(Status.COMPLETED);
            }
        }
    }

    @Test
    void racingManualEditAndCompletionNeverRestoreAnOlderSnapshot() throws Exception {
        UUID character = character();
        scores(character, 15, 20, Stage.STRANGER);
        var active = start(character, "test-intro");
        var before = states.get(character);
        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            var completion = executor.submit(CurrentUser.callable(() -> finish(active)));
            var manual = executor.submit(CurrentUser.callable(() -> {
                try {
                    states.update(character, input(before, 30, 40, Stage.STRANGER));
                    return true;
                } catch (StateConflict conflict) {
                    return false;
                }
            }));
            assertThat(completion.get(10, TimeUnit.SECONDS).status()).isEqualTo(Status.COMPLETED);
            boolean edited = manual.get(10, TimeUnit.SECONDS);
            assertThat(states.get(character).relationship().familiarity()).isEqualTo(edited ? 31 : 16);
            assertThat(states.get(character).relationship().trust()).isEqualTo(edited ? 42 : 22);
        }
    }
}
