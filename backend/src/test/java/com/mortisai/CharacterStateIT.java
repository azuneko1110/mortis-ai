package com.mortisai;

import static com.mortisai.characterstate.CharacterState.*;
import static org.assertj.core.api.Assertions.*;

import com.mortisai.character.CharacterService;
import com.mortisai.character.dto.CharacterRequest;
import com.mortisai.characterstate.*;
import com.mortisai.conversation.ConversationService;
import com.mortisai.conversation.dto.CreateConversationRequest;
import com.mortisai.generation.GenerationStore;
import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.resttestclient.TestRestTemplate;
import org.springframework.boot.resttestclient.autoconfigure.AutoConfigureTestRestTemplate;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.*;
import org.testcontainers.junit.jupiter.*;
import org.testcontainers.postgresql.PostgreSQLContainer;

@Testcontainers
@AutoConfigureTestRestTemplate
@org.springframework.context.annotation.Import({AuthTestConfiguration.class, CharacterStateIT.Providers.class})
@org.springframework.test.context.TestPropertySource(properties = "mortis.security.cookie-secure=false")
@org.springframework.test.context.TestExecutionListeners(
        listeners = AuthenticatedFixture.class,
        mergeMode = org.springframework.test.context.TestExecutionListeners.MergeMode.MERGE_WITH_DEFAULTS)
@org.springframework.test.annotation.DirtiesContext(
        classMode = org.springframework.test.annotation.DirtiesContext.ClassMode.AFTER_CLASS)
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
class CharacterStateIT {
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
    CharacterStateService states;

    @Autowired
    StateEvaluationStore jobs;

    @Autowired
    CharacterService characters;

    @Autowired
    ConversationService conversations;

    @Autowired
    GenerationStore generations;

    @Autowired
    JdbcTemplate jdbc;

    @Autowired
    TestRestTemplate http;
    // These tests exercise real persistence and context construction, never a paid provider.
    @org.springframework.boot.test.context.TestConfiguration
    static class Providers {
        @org.springframework.context.annotation.Bean
        @org.springframework.context.annotation.Primary
        com.mortisai.generation.LlmProvider noProviderCalls() {
            return new com.mortisai.generation.LlmProvider() {
                public void checkConfiguration() {
                    throw new AssertionError("Unexpected provider configuration check");
                }

                public String generate(
                        com.mortisai.generation.ConversationContextBuilder.Context context,
                        com.mortisai.generation.Cancellation cancellation,
                        java.util.function.Consumer<String> delta) {
                    throw new AssertionError("Unexpected chat provider call");
                }

                public String extract(
                        com.mortisai.generation.ConversationContextBuilder.Context context,
                        com.mortisai.generation.Cancellation cancellation,
                        Map<String, Object> schema) {
                    throw new AssertionError("Unexpected evaluation provider call");
                }
            };
        }
    }

    List<Map<String, Object>> persistedState(UUID character) {
        return List.of(
                jdbc.queryForMap("SELECT * FROM character_relationships WHERE character_id=?", character),
                jdbc.queryForMap("SELECT * FROM character_emotions WHERE character_id=?", character),
                jdbc.queryForMap("SELECT * FROM character_state_settings WHERE character_id=?", character));
    }

    @BeforeEach
    void clean() {
        TestDatabase.reset(jdbc);
    }

    UUID character() {
        return characters
                .create(new CharacterRequest("State persona", "Quiet", "moon", "Reserved", "Use Chinese"))
                .id();
    }

    Input input(View v, int f, int t, Stage stage, Mood mood, int intensity, Mode mode) {
        return new Input(
                f,
                t,
                stage,
                mood,
                intensity,
                mode,
                v.relationship().version(),
                v.emotion().version(),
                v.settings().version());
    }

    View optIn(UUID c) {
        return states.update(c, input(states.get(c), 0, 0, Stage.STRANGER, Mood.NEUTRAL, 0, Mode.LLM_ASSISTED));
    }

    UUID completed(UUID c, String user) {
        UUID
                conv =
                        conversations
                                .create(new CreateConversationRequest("State test", c))
                                .id(),
                request = UUID.randomUUID();
        generations.begin(conv, request, user);
        generations.complete(conv, request, "We discussed that together thoughtfully.");
        return request;
    }

    void batch(UUID c) {
        completed(c, "We completed a poem together.");
        completed(c, "We solved a puzzle together.");
        completed(c, "We planned a story together.");
    }

    StateEvidence.Proposal positive(StateEvaluationStore.Batch batch) {
        var refs = batch.turns().stream()
                .limit(2)
                .map(t -> new StateEvidence.Evidence(
                        t.requestId(), StateEvidence.Kind.SHARED_ACTIVITY, t.user(), t.assistant()))
                .toList();
        var first = batch.turns().getFirst();
        return new StateEvidence.Proposal(
                2, 0, Mood.HAPPY, 10, refs, List.of(new StateEvidence.MoodEvidence(first.requestId(), first.user())));
    }

    CharacterRequest starting(InitialRelationship initial) {
        return new CharacterRequest("Old friend", "", null, "", "", null, null, null, null, null, null, initial);
    }

    @Test
    void creationCanStartAtAnyStageWhoseMinimumScoresAreMet() {
        var id = characters
                .create(starting(new InitialRelationship(Stage.CLOSE, 70, 60, 45)))
                .id();
        var view = states.get(id);
        assertThat(view.relationship().stage()).isEqualTo(Stage.CLOSE);
        assertThat(view.relationship().familiarity()).isEqualTo(70);
        assertThat(view.relationship().trust()).isEqualTo(60);
        assertThat(view.romance().affection()).isEqualTo(45);
        assertThat(view.romance().enabled()).isFalse();
        assertThat(view.romance().status()).isEqualTo(RomanceStatus.NONE);
        assertThat(view.settings().basicProgressionEnabled()).isFalse();
        // Later edits keep the one-step rule.
        assertThatThrownBy(
                        () -> states.update(id, input(view, 70, 60, Stage.ACQUAINTANCE, Mood.NEUTRAL, 0, Mode.MANUAL)))
                .hasMessageContaining("one step");
        var saved = states.update(id, input(view, 71, 60, Stage.CLOSE, Mood.NEUTRAL, 0, Mode.MANUAL));
        assertThat(saved.relationship().familiarity()).isEqualTo(71);
        assertThat(saved.romance().affection()).isEqualTo(45);
    }

    @Test
    void invalidInitialRelationshipCreatesNothingAndUpdatesRejectIt() {
        for (var initial : List.of(
                new InitialRelationship(Stage.CLOSE, 69, 60, 0),
                new InitialRelationship(Stage.FAMILIAR, 35, 24, 0),
                new InitialRelationship(Stage.STRANGER, 0, 0, 101),
                new InitialRelationship(null, 0, 0, 0)))
            assertThat(http.postForEntity("/api/v1/characters", starting(initial), String.class)
                            .getStatusCode())
                    .isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM characters", Integer.class))
                .isZero();
        var id = character();
        assertThatThrownBy(() -> characters.update(id, starting(new InitialRelationship(Stage.CLOSE, 70, 60, 0))))
                .hasMessageContaining("only be set on creation");
        assertThat(states.get(id).relationship().stage()).isEqualTo(Stage.STRANGER);
    }

    @Test
    void choosingNeverEndsARelationshipIncludingOnesSavedBefore() {
        var id = characters
                .create(starting(new InitialRelationship(Stage.CLOSE, 70, 60, 80)))
                .id();
        jdbc.update(
                "UPDATE character_relationships SET romance_enabled=TRUE,romance_disposition='OPEN',romance_status='DATING' WHERE character_id=?",
                id);
        var dating = states.get(id);
        assertThat(dating.romance().status()).isEqualTo(RomanceStatus.DATING);
        var never = states.update(
                id,
                new Input(
                        70,
                        60,
                        Stage.CLOSE,
                        Mood.NEUTRAL,
                        0,
                        Mode.MANUAL,
                        dating.relationship().version(),
                        dating.emotion().version(),
                        dating.settings().version(),
                        null,
                        null,
                        Disposition.NEVER,
                        null));
        assertThat(never.romance().status()).isEqualTo(RomanceStatus.NONE);
        assertThat(never.romance().affection()).isEqualTo(80);
        assertThat(jdbc.queryForObject(
                        "SELECT romance_status FROM character_relationships WHERE character_id=?", String.class, id))
                .isEqualTo("NONE");
        // A contradictory row from before this rule reads as a friendship too.
        jdbc.update("UPDATE character_relationships SET romance_status='DATING' WHERE character_id=?", id);
        assertThat(states.get(id).romance().status()).isEqualTo(RomanceStatus.NONE);
        assertThat(context(states.get(id))).doesNotContain("status: DATING");
    }

    @Test
    void defaultsManualPersistenceAndIsolation() {
        UUID a = character(), b = character();
        var before = states.get(a);
        assertThat(before.settings().mode()).isEqualTo(Mode.MANUAL);
        assertThat(before.relationship().stage()).isEqualTo(Stage.STRANGER);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM character_relationships", Integer.class))
                .isZero();
        var saved = states.update(a, input(before, 15, 20, Stage.ACQUAINTANCE, Mood.CALM, 30, Mode.MANUAL));
        assertThat(states.get(a)).isEqualTo(saved);
        assertThat(states.get(b).relationship().familiarity()).isZero();
        assertThat(saved.relationship().version()).isEqualTo(1);
        assertThat(characters.get(a).personality()).isEqualTo("Reserved");
    }

    @Test
    void apiValidationAndOptimisticConflictAreSafe() {
        UUID c = character();
        var initial = states.get(c);
        String path = "/api/v1/characters/" + c + "/state";
        assertThat(http.exchange(
                                path,
                                HttpMethod.PUT,
                                new HttpEntity<>(input(initial, 101, 0, Stage.STRANGER, Mood.NEUTRAL, 0, Mode.MANUAL)),
                                String.class)
                        .getStatusCode())
                .isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(http.exchange(
                                path,
                                HttpMethod.PUT,
                                new HttpEntity<>(input(initial, 100, 100, Stage.CLOSE, Mood.NEUTRAL, 0, Mode.MANUAL)),
                                String.class)
                        .getStatusCode())
                .isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(http.exchange(
                                path,
                                HttpMethod.PUT,
                                new HttpEntity<>(input(initial, 0, 0, Stage.STRANGER, Mood.HAPPY, 0, Mode.MANUAL)),
                                String.class)
                        .getStatusCode())
                .isEqualTo(HttpStatus.BAD_REQUEST);
        states.update(c, input(initial, 10, 10, Stage.ACQUAINTANCE, Mood.NEUTRAL, 0, Mode.MANUAL));
        var stale = http.exchange(
                path,
                HttpMethod.PUT,
                new HttpEntity<>(input(initial, 20, 20, Stage.ACQUAINTANCE, Mood.NEUTRAL, 0, Mode.MANUAL)),
                String.class);
        assertThat(stale.getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
        assertThat(stale.getBody()).contains("state_conflict");
        assertThatThrownBy(() -> jdbc.update("UPDATE character_emotions SET intensity=101 WHERE character_id=?", c))
                .isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
        assertThat(http.getForEntity("/api/v1/characters/" + UUID.randomUUID() + "/state", String.class)
                        .getStatusCode())
                .isEqualTo(HttpStatus.NOT_FOUND);
    }

    @Test
    void lazyDecayDoesNotWriteOrAdvanceVersions() {
        UUID c = character();
        var saved = states.update(c, input(states.get(c), 0, 0, Stage.STRANGER, Mood.HAPPY, 20, Mode.MANUAL));
        jdbc.update(
                "UPDATE character_emotions SET updated_at=CURRENT_TIMESTAMP-interval '2 hours' WHERE character_id=?",
                c);
        var read = states.get(c);
        assertThat(read.emotion().mood()).isEqualTo(Mood.NEUTRAL);
        assertThat(read.emotion().intensity()).isZero();
        assertThat(read.emotion().version()).isEqualTo(saved.emotion().version());
        assertThat(jdbc.queryForObject(
                        "SELECT intensity FROM character_emotions WHERE character_id=?", Integer.class, c))
                .isEqualTo(20);
    }

    @Test
    void noOpEvaluationDoesNotRefreshAnOldMoodOrDelayItsDecay() {
        UUID c = character();
        states.update(c, input(states.get(c), 0, 0, Stage.STRANGER, Mood.CALM, 20, Mode.LLM_ASSISTED));
        jdbc.update(
                "UPDATE character_emotions SET updated_at=CURRENT_TIMESTAMP-interval '2 hours' WHERE character_id=?",
                c);
        var at = jdbc.queryForObject(
                "SELECT updated_at FROM character_emotions WHERE character_id=?", java.sql.Timestamp.class, c);
        batch(c);
        UUID id = UUID.randomUUID();
        jobs.prepare(c, id);
        jobs.start(c, id);
        jobs.complete(c, id, new StateEvidence.Proposal(0, 0, Mood.NEUTRAL, 0, List.of()));
        assertThat(jobs.get(c, id).status()).isEqualTo("completed");
        assertThat(states.get(c).emotion().mood()).isEqualTo(Mood.NEUTRAL);
        assertThat(jdbc.queryForObject(
                        "SELECT intensity FROM character_emotions WHERE character_id=?", Integer.class, c))
                .isEqualTo(20);
        assertThat(jdbc.queryForObject(
                        "SELECT updated_at FROM character_emotions WHERE character_id=?", java.sql.Timestamp.class, c))
                .isEqualTo(at);
    }

    @Test
    void contextAcrossChatsPreservesPersonalityAndSharedRelationshipState() {
        UUID character = character();
        assertThat(jdbc.queryForObject("SELECT owner_id FROM characters WHERE id=?", UUID.class, character))
                .isEqualTo(com.mortisai.security.CurrentUser.id());
        var saved = states.update(
                character, input(states.get(character), 15, 20, Stage.ACQUAINTANCE, Mood.CALM, 20, Mode.MANUAL));
        var persisted = persistedState(character);
        UUID first = conversations
                .create(new CreateConversationRequest("First", character))
                .id();
        UUID second = conversations
                .create(new CreateConversationRequest("Second", character))
                .id();
        assertThat(first).isNotEqualTo(second);
        assertThat(states.get(character).relationship()).isEqualTo(saved.relationship());
        assertThat(persistedState(character)).isEqualTo(persisted);
        for (UUID conversation : List.of(first, second)) {
            var effective = states.get(character);
            var context = generations
                    .begin(conversation, UUID.randomUUID(), "Current")
                    .context();
            assertThat(context.input().get(1).content()).contains("Reserved", "Use Chinese", context(effective));
            assertThat(context.input().getLast().content()).isEqualTo("Current");
            assertThat(states.get(character).relationship()).isEqualTo(saved.relationship());
            assertThat(persistedState(character)).isEqualTo(persisted);
        }
    }

    @Test
    void deletingAllConversationsPreservesProgressForTheNextConversation() {
        UUID character = character();
        UUID first = conversations
                .create(new CreateConversationRequest("First", character))
                .id();
        UUID second = conversations
                .create(new CreateConversationRequest("Second", character))
                .id();
        var saved = states.update(
                character, input(states.get(character), 15, 20, Stage.ACQUAINTANCE, Mood.CALM, 30, Mode.MANUAL));
        // Compare stored mood/timestamps separately: effective mood may decay on reads.
        var persisted = persistedState(character);
        for (UUID conversation : List.of(first, second)) {
            conversations.delete(conversation);
            assertThat(states.get(character).relationship()).isEqualTo(saved.relationship());
            assertThat(persistedState(character)).isEqualTo(persisted);
        }
        assertThat(conversations.list()).isEmpty();
        UUID next = conversations
                .create(new CreateConversationRequest("After deletion", character))
                .id();
        var effective = states.get(character);
        var context = generations.begin(next, UUID.randomUUID(), "New history").context();
        assertThat(context.input().get(1).content()).contains(context(effective));
        assertThat(states.get(character).relationship()).isEqualTo(saved.relationship());
        assertThat(persistedState(character)).isEqualTo(persisted);
    }

    @Test
    void resetRestoresAllDefaultsAndRetainsCharacterChatsMemoriesAndCheckpoints() {
        UUID character = character();
        var saved = states.update(
                character, input(states.get(character), 20, 20, Stage.ACQUAINTANCE, Mood.HAPPY, 20, Mode.LLM_ASSISTED));
        batch(character);
        UUID conversation = conversations
                .create(new CreateConversationRequest("Keep", character))
                .id();
        jdbc.update(
                "INSERT INTO character_memories(id,character_id,conversation_id,category,content,normalized_content,source,created_at,updated_at) VALUES (?,?,?,'OTHER','Keep this memory','keepthismemory','MANUAL',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)",
                UUID.randomUUID(),
                character,
                conversation);
        UUID evaluation = UUID.randomUUID();
        jobs.prepare(character, evaluation);
        var characterBefore = characters.get(character);
        var conversationsBefore = conversations.list();
        var memoriesBefore = jdbc.queryForList("SELECT * FROM character_memories WHERE character_id=?", character);
        var checkpointsBefore = jdbc.queryForList(
                "SELECT * FROM character_state_evaluation_turns WHERE evaluation_id=? ORDER BY request_id", evaluation);
        assertThat(checkpointsBefore).hasSize(3);
        var reset = states.reset(
                character,
                new Versions(
                        saved.relationship().version(),
                        saved.emotion().version(),
                        saved.settings().version()));
        assertThat(reset.relationship().familiarity()).isZero();
        assertThat(reset.relationship().trust()).isZero();
        assertThat(reset.relationship().stage()).isEqualTo(Stage.STRANGER);
        assertThat(reset.emotion().mood()).isEqualTo(Mood.NEUTRAL);
        assertThat(reset.emotion().intensity()).isZero();
        assertThat(reset.settings().mode()).isEqualTo(Mode.MANUAL);
        assertThat(reset.relationship().version())
                .isEqualTo(saved.relationship().version() + 1);
        assertThat(reset.emotion().version()).isEqualTo(saved.emotion().version() + 1);
        assertThat(reset.settings().version()).isEqualTo(saved.settings().version() + 1);
        assertThat(characters.get(character)).isEqualTo(characterBefore);
        assertThat(conversations.list()).isEqualTo(conversationsBefore);
        assertThat(jdbc.queryForList("SELECT * FROM character_memories WHERE character_id=?", character))
                .isEqualTo(memoriesBefore);
        assertThat(jdbc.queryForList(
                        "SELECT * FROM character_state_evaluation_turns WHERE evaluation_id=? ORDER BY request_id",
                        evaluation))
                .isEqualTo(checkpointsBefore);
        assertThat(jobs.get(character, evaluation).status()).isEqualTo("queued");
        var nextTurn = generations
                .begin(conversation, UUID.randomUUID(), "After reset")
                .context();
        assertThat(nextTurn.input().get(1).content()).endsWith(context(reset)).contains("social distance");
        characters.delete(character);
        for (String table : List.of(
                "character_relationships",
                "character_emotions",
                "character_state_settings",
                "character_state_evaluations"))
            assertThat(jdbc.queryForObject(
                            "SELECT count(*) FROM " + table + " WHERE character_id=?", Integer.class, character))
                    .isZero();
        assertThat(conversations.list())
                .hasSize(conversationsBefore.size())
                .allSatisfy(item -> assertThat(item.characterId()).isNull());
    }

    @Test
    void automaticEvaluationStartsOnlyWithThreeNewTurnsInLlmAssistedModeAndNoJobInFlight() {
        UUID character = character();
        UUID first = completed(character, "We completed a poem together.");
        UUID conversation = jdbc.queryForObject(
                "SELECT conversation_id FROM chat_generations WHERE request_id=?", UUID.class, first);
        completed(character, "We solved a puzzle together.");
        completed(character, "We planned a story together.");
        assertThat(jobs.autoCandidate(conversation)).as("manual mode").isEmpty();
        optIn(character);
        completed(character, "I am so happy today!");
        completed(character, "That joke made me laugh.");
        assertThat(jobs.autoCandidate(conversation)).as("two new turns").isEmpty();
        completed(character, "Thanks for cheering me up.");
        assertThat(jobs.autoCandidate(conversation)).contains(character);
        assertThat(jobs.prepare(character, UUID.randomUUID()).status()).isEqualTo("queued");
        assertThat(jobs.autoCandidate(conversation)).as("job in flight").isEmpty();
    }

    @Test
    void committedEvaluationProgressAndIdempotencySurviveSourceConversationDeletion() {
        UUID character = character();
        states.update(
                character, input(states.get(character), 8, 8, Stage.STRANGER, Mood.NEUTRAL, 0, Mode.LLM_ASSISTED));
        completed(character, "I apologize for dismissing your concern.");
        completed(character, "I am sorry for interrupting our conversation.");
        completed(character, "I apologize for ignoring what you said.");
        UUID evaluation = UUID.randomUUID();
        assertThat(jobs.prepare(character, evaluation).status()).isEqualTo("queued");
        var batch = jobs.start(character, evaluation);
        assertThat(batch).isNotNull();
        assertThat(jobs.start(character, evaluation)).isNull();
        var evidence = batch.turns().stream()
                .limit(2)
                .map(turn -> new StateEvidence.Evidence(
                        turn.requestId(), StateEvidence.Kind.REPAIR, turn.user(), turn.assistant()))
                .toList();
        var first = batch.turns().getFirst();
        var proposal = new StateEvidence.Proposal(
                2,
                2,
                Mood.HAPPY,
                10,
                evidence,
                List.of(new StateEvidence.MoodEvidence(first.requestId(), first.user())));
        jobs.complete(character, evaluation, proposal);
        var committed = states.get(character);
        assertThat(committed.relationship().familiarity()).isEqualTo(10);
        assertThat(committed.relationship().trust()).isEqualTo(10);
        // An applied evaluation that reaches the Acquaintance minimum (10/5) promotes one stage.
        assertThat(committed.relationship().stage()).isEqualTo(Stage.ACQUAINTANCE);
        var persisted = persistedState(character);
        jobs.complete(character, evaluation, proposal);
        assertThat(persistedState(character)).isEqualTo(persisted);
        assertThat(jobs.prepare(character, evaluation).status()).isEqualTo("completed");
        assertThatThrownBy(() -> jobs.prepare(character, UUID.randomUUID()))
                .isInstanceOf(com.mortisai.common.exception.InvalidReferenceException.class);
        assertThat(jdbc.queryForObject(
                        "SELECT evidence_refs::text FROM character_state_evaluations WHERE id=?",
                        String.class,
                        evaluation))
                .contains("REPAIR")
                .doesNotContain("apologize", "thoughtfully");
        var sources = jdbc.queryForList(
                "SELECT conversation_id FROM chat_generations WHERE request_id IN (SELECT request_id FROM character_state_evaluation_turns WHERE evaluation_id=?)",
                UUID.class,
                evaluation);
        assertThat(sources).hasSize(3);
        for (UUID conversation : sources) {
            conversations.delete(conversation);
            assertThat(states.get(character).relationship()).isEqualTo(committed.relationship());
            assertThat(persistedState(character)).isEqualTo(persisted);
            assertThat(jobs.get(character, evaluation).status()).isEqualTo("completed");
        }
        assertThat(jdbc.queryForObject(
                        "SELECT count(*) FROM character_state_evaluation_turns WHERE evaluation_id=?",
                        Integer.class,
                        evaluation))
                .isZero();
        jobs.complete(character, evaluation, proposal);
        assertThat(jobs.prepare(character, evaluation).status()).isEqualTo("completed");
        assertThat(persistedState(character)).isEqualTo(persisted);
        UUID next = conversations
                .create(new CreateConversationRequest("Continue progress", character))
                .id();
        assertThat(generations
                        .begin(next, UUID.randomUUID(), "New conversation")
                        .context()
                        .input()
                        .get(1)
                        .content())
                .contains(context(states.get(character)));
        assertThat(persistedState(character)).isEqualTo(persisted);
    }

    @Test
    void manualEditResetOptOutAndPersonalityChangesRejectDelayedResults() {
        for (String change : List.of("edit", "reset", "optout", "personality")) {
            UUID c = character();
            optIn(c);
            batch(c);
            UUID id = UUID.randomUUID();
            jobs.prepare(c, id);
            var batch = jobs.start(c, id);
            var view = states.get(c);
            if (change.equals("reset"))
                states.reset(
                        c,
                        new Versions(
                                view.relationship().version(),
                                view.emotion().version(),
                                view.settings().version()));
            else if (change.equals("personality"))
                characters.update(
                        c, new CharacterRequest("State persona", "Quiet", "moon", "New personality", "Use Chinese"));
            else
                states.update(
                        c,
                        input(
                                view,
                                10,
                                10,
                                Stage.ACQUAINTANCE,
                                Mood.CALM,
                                5,
                                change.equals("optout") ? Mode.OFF : Mode.LLM_ASSISTED));
            var before = states.get(c);
            jobs.complete(c, id, positive(batch));
            assertThat(jobs.get(c, id).status()).isEqualTo("stale");
            assertThat(states.get(c)).isEqualTo(before);
        }
    }

    @Test
    void cancelledFailedIncompleteAndOldTurnsAreIneligibleAndReceiptRetryIsIdempotent() {
        UUID c = character();
        completed(c, "We completed an old activity.");
        optIn(c);
        for (boolean cancelled : List.of(true, false)) {
            UUID
                    conv =
                            conversations
                                    .create(new CreateConversationRequest("Failed", c))
                                    .id(),
                    id = UUID.randomUUID();
            generations.begin(conv, id, "We completed a poem together.");
            generations.fail(conv, id, cancelled);
        }
        UUID request = completed(c, "We completed a poem together.");
        UUID conv = jdbc.queryForObject(
                "SELECT conversation_id FROM chat_generations WHERE request_id=?", UUID.class, request);
        assertThat(generations
                        .begin(conv, request, "We completed a poem together.")
                        .assistant())
                .isNotNull();
        assertThatThrownBy(() -> jobs.prepare(c, UUID.randomUUID()))
                .isInstanceOf(com.mortisai.common.exception.InvalidReferenceException.class);
        assertThat(states.get(c).relationship().familiarity()).isZero();
    }

    @Test
    void concurrentSavesAndEvaluationsCannotLoseUpdatesOrDuplicateCalls() throws Exception {
        UUID c = character();
        var initial = states.get(c);
        var value = input(initial, 10, 10, Stage.ACQUAINTANCE, Mood.NEUTRAL, 0, Mode.LLM_ASSISTED);
        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            var results = new ArrayList<Future<Boolean>>();
            for (int i = 0; i < 4; i++)
                results.add(executor.submit(com.mortisai.security.CurrentUser.callable(() -> {
                    try {
                        states.update(c, value);
                        return true;
                    } catch (StateConflict e) {
                        return false;
                    }
                })));
            int successes = 0;
            for (var result : results) if (result.get()) successes++;
            assertThat(successes).isEqualTo(1);
            batch(c);
            results.clear();
            for (int i = 0; i < 4; i++)
                results.add(executor.submit(com.mortisai.security.CurrentUser.callable(() -> {
                    try {
                        jobs.prepare(c, UUID.randomUUID());
                        return true;
                    } catch (StateConflict e) {
                        return false;
                    }
                })));
            successes = 0;
            for (var result : results) if (result.get()) successes++;
            assertThat(successes).isEqualTo(1);
        }
        assertThat(jdbc.queryForObject("SELECT count(*) FROM character_state_evaluation_turns", Integer.class))
                .isEqualTo(3);
    }

    @Test
    void privateLookingTurnsAreLeftOutWhileTheRestOfTheBatchIsEvaluated() {
        UUID c = character();
        optIn(c);
        completed(c, "We completed a poem together.");
        completed(c, "Meet me at 3pm, my phone is 555-0100.");
        completed(c, "That joke made me laugh so much!");
        UUID id = UUID.randomUUID();
        jobs.prepare(c, id);
        var batch = jobs.start(c, id);
        assertThat(batch.turns())
                .extracting(StateEvidence.Turn::user)
                .containsExactly("We completed a poem together.", "That joke made me laugh so much!");
        var happy = batch.turns().getLast();
        jobs.complete(
                c,
                id,
                new StateEvidence.Proposal(
                        0,
                        0,
                        Mood.HAPPY,
                        30,
                        List.of(),
                        List.of(new StateEvidence.MoodEvidence(happy.requestId(), "made me laugh"))));
        assertThat(jobs.get(c, id).status()).isEqualTo("completed");
        assertThat(states.get(c).emotion().mood()).isEqualTo(Mood.HAPPY);

        UUID d = character();
        optIn(d);
        for (int i = 0; i < 3; i++) completed(d, "Call me at 555-010" + i);
        UUID unsafe = UUID.randomUUID();
        jobs.prepare(d, unsafe);
        assertThat(jobs.start(d, unsafe)).isNull();
        assertThat(jobs.get(d, unsafe).status()).isEqualTo("failed");
    }

    @Test
    void deletedSourcesAndRecoveredJobsCannotCommitAndCrossCharacterJobAccessFails() {
        UUID c = character(), other = character();
        optIn(c);
        batch(c);
        UUID id = UUID.randomUUID();
        jobs.prepare(c, id);
        var batch = jobs.start(c, id);
        assertThatThrownBy(() -> jobs.get(other, id))
                .isInstanceOf(com.mortisai.common.exception.ResourceNotFoundException.class);
        UUID conv = jdbc.queryForObject(
                "SELECT conversation_id FROM chat_generations WHERE request_id=?",
                UUID.class,
                batch.turns().getFirst().requestId());
        conversations.delete(conv);
        jobs.complete(c, id, positive(batch));
        assertThat(jobs.get(c, id).status()).isEqualTo("stale");
        assertThat(states.get(c).relationship().familiarity()).isZero();
        UUID next = character();
        optIn(next);
        batch(next);
        UUID recovered = UUID.randomUUID();
        jobs.prepare(next, recovered);
        var pending = jobs.start(next, recovered);
        jobs.recover();
        jobs.complete(next, recovered, positive(pending));
        assertThat(jobs.get(next, recovered).status()).isEqualTo("failed");
        assertThat(states.get(next).relationship().familiarity()).isZero();
    }

    @Autowired
    com.mortisai.character.CompleteCharacterReset completeReset;

    @Test
    void completeResetDeletesEvaluationAndLateResultCannotApply() {
        UUID c = character(), job = UUID.randomUUID();
        optIn(c);
        batch(c);
        jobs.prepare(c, job);
        var proposal = positive(jobs.start(c, job));
        var before = states.get(c);
        completeReset.reset(
                c,
                new Versions(
                        before.relationship().version(),
                        before.emotion().version(),
                        before.settings().version()));
        var reset = states.get(c);
        jobs.complete(c, job, proposal);
        assertThat(jobs.latest(c)).isEmpty();
        assertThat(states.get(c)).isEqualTo(reset);
    }

    @Test
    void refreshReportsOnlyOutstandingWorkForTheRequestedCharacter() {
        var c = character();
        optIn(c);
        batch(c);
        assertThat(states.refresh(c).pending()).isFalse();
        var id = UUID.randomUUID();
        jobs.prepare(c, id);
        assertThat(states.refresh(c).pending()).isTrue();
        assertThat(states.refresh(character()).pending()).isFalse();
        jobs.start(c, id);
        assertThat(states.refresh(c).pending()).isTrue();
        jobs.fail(id);
        var refreshed = states.refresh(c);
        assertThat(refreshed.pending()).isFalse();
        assertThat(refreshed.state()).isEqualTo(states.get(c));
    }
}
