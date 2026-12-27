package com.mortisai;

import static com.mortisai.characterstate.CharacterState.*;
import static org.assertj.core.api.Assertions.*;
import static org.awaitility.Awaitility.await;

import com.mortisai.character.CharacterService;
import com.mortisai.character.dto.CharacterRequest;
import com.mortisai.characterstate.*;
import com.mortisai.common.exception.*;
import com.mortisai.conversation.*;
import com.mortisai.conversation.dto.CreateConversationRequest;
import com.mortisai.generation.*;
import com.mortisai.message.*;
import com.mortisai.message.dto.MessageRequest;
import com.mortisai.progression.*;
import com.mortisai.security.CurrentUser;
import java.time.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.*;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.resttestclient.autoconfigure.AutoConfigureTestRestTemplate;
import org.springframework.boot.test.context.*;
import org.springframework.context.annotation.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.test.context.*;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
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
        properties = {"mortis.security.cookie-secure=false", "mortis.progression.worker.enabled=false"})
class ConversationProgressionIT {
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

    static class Time extends Clock {
        private final AtomicReference<Instant> value = new AtomicReference<>(Instant.parse("2026-11-19T00:00:00Z"));

        public ZoneId getZone() {
            return ZoneOffset.UTC;
        }

        public Clock withZone(ZoneId ignored) {
            return this;
        }

        public Instant instant() {
            return value.get();
        }

        void advance(Duration delta) {
            value.updateAndGet(now -> now.plus(delta));
        }

        void reset() {
            value.set(Instant.parse("2026-11-19T00:00:00Z"));
        }
    }

    @TestConfiguration
    static class Beans {
        @Bean
        @Primary
        Time progressionClock() {
            return new Time();
        }

        @Bean
        @Primary
        Calls noPaidCalls() {
            return new Calls();
        }

        @Bean
        @Primary
        CharacterStateEvaluator noEvaluation(Calls calls) {
            return (state, personality, turns, cancel) -> {
                calls.calls.incrementAndGet();
                throw new AssertionError("Unexpected evaluation");
            };
        }

        @Bean
        @Primary
        com.mortisai.memory.EmbeddingProvider noEmbeddings(Calls calls) {
            return new com.mortisai.memory.EmbeddingProvider() {
                public String model() {
                    return "test/no-requests";
                }

                public int dimensions() {
                    return 3;
                }

                public double[] embed(String text, Cancellation cancellation) {
                    calls.calls.incrementAndGet();
                    throw new AssertionError("Unexpected embedding");
                }
            };
        }
    }

    static class Calls implements LlmProvider {
        final AtomicInteger calls = new AtomicInteger();
        boolean allowGeneration;

        public void checkConfiguration() {
            if (!allowGeneration) throw new AssertionError("Unexpected configuration");
        }

        volatile ConversationContextBuilder.Context lastContext;

        public String generate(
                ConversationContextBuilder.Context c, Cancellation x, java.util.function.Consumer<String> d) {
            calls.incrementAndGet();
            if (!allowGeneration) throw new AssertionError("Unexpected generation");
            lastContext = c;
            d.accept(ASSISTANT);
            return ASSISTANT;
        }

        public String extract(ConversationContextBuilder.Context c, Cancellation x, Map<String, Object> s) {
            calls.incrementAndGet();
            throw new AssertionError("Unexpected extraction");
        }
    }

    @Autowired
    GenerationStore generations;

    @Autowired
    CharacterService characters;

    @Autowired
    ConversationService conversations;

    @Autowired
    CharacterStateService states;

    @Autowired
    ConversationProgressionStore store;

    @Autowired
    ConversationProgressionWorker worker;

    @Autowired
    StateEvaluationStore evaluations;

    @Autowired
    JdbcTemplate jdbc;

    @Autowired
    Time time;

    @Autowired
    Calls calls;

    @Autowired
    PlatformTransactionManager transactions;

    @Autowired
    MessageService messages;

    static final String ASSISTANT = "The thoughtful discussion provides enough details to reflect on our surroundings.";
    static final List<String> TEXTS = List.of(
            "Exploring ancient ruins beneath the silver desert reveals buried stories.",
            "Baking fragrant bread requires careful attention to the temperature of the oven.",
            "Observing constellations makes patterns visible across the northern evening sky.",
            "Painting a colorful landscape captures changing shadows along a peaceful river.",
            "Listening to a distant orchestra brings memories of an autumn festival.",
            "Repairing a wooden bookshelf involves measuring every plank with patience.",
            "Walking through snowy pine forests offers surprising tracks beside frozen lakes.",
            "Studying ocean creatures introduces remarkable adaptations in coral habitats.",
            "Collecting smooth pebbles near the waterfall inspires an unusual sculpture.",
            "Designing a small vegetable garden includes pathways and different growing seasons.",
            "Reading historical letters uncovers forgotten journeys between distant cities.",
            "Watching migrating birds cross the valley suggests a change in weather.",
            "Writing a detective mystery begins with an unexpected clue beside the railway.",
            "Learning a difficult piano melody requires listening carefully to each phrase.",
            "Inventing a playful board game combines colorful pieces with surprising challenges.",
            "Visiting a mountain observatory reveals how researchers measure distant galaxies.",
            "Choosing wool for a warm winter scarf involves comparing textures and colors.",
            "Restoring an old photograph preserves a family celebration beside a lighthouse.",
            "Planning a theatrical performance needs costumes and imaginative lighting.",
            "Investigating a medieval marketplace uncovers interesting traditions of local merchants.",
            "Sketching harbor boats at dawn shows how fishermen prepare their nets.",
            "Brewing herbal tea from garden mint creates a calming afternoon ritual.",
            "Mapping hidden caves requires lanterns, rope and a reliable compass.",
            "Translating old poems reveals how rhythm shifts between languages.",
            "Organizing a neighborhood picnic means sharing recipes and folding chairs.",
            "Carving a wooden flute teaches how hollow chambers shape each note.",
            "Tracking monarch butterflies follows their journey over vast meadows.",
            "Assembling a model airplane demands glue, tweezers and steady fingers.",
            "Photographing city rooftops after rain captures reflections in puddles.",
            "Cooking spicy noodle soup balances ginger, garlic and fresh scallions.");
    int expectedCalls;

    @Autowired
    org.springframework.boot.resttestclient.TestRestTemplate http;

    @BeforeEach
    void clean() {
        jdbc.execute("TRUNCATE characters,conversations,messages CASCADE");
        time.reset();
        calls.calls.set(0);
        calls.allowGeneration = false;
        expectedCalls = 0;
    }

    @AfterEach
    void noAdditionalCalls() {
        assertThat(calls.calls.get()).isEqualTo(expectedCalls);
    }

    UUID character() {
        return characters
                .create(new CharacterRequest(
                        "Progression fixture", "", "moon", "Stable personality", "Stable guidance"))
                .id();
    }

    UUID conversation(UUID character) {
        return conversations
                .create(new CreateConversationRequest("Progression test", character))
                .id();
    }

    void enabled(UUID character, boolean enabled) {
        new TransactionTemplate(transactions).executeWithoutResult(tx -> {
            states.require(character, true);
            states.ensure(character);
            jdbc.update(
                    "INSERT INTO character_progression_controls(character_id,basic_enabled,revision) VALUES (?,?,1) ON CONFLICT(character_id) DO UPDATE SET basic_enabled=EXCLUDED.basic_enabled,revision=character_progression_controls.revision+1",
                    character,
                    enabled);
        });
    }

    UUID begin(UUID conversation, String content) {
        UUID id = generations.key(conversation, UUID.randomUUID());
        generations.begin(conversation, id, content);
        return id;
    }

    UUID turn(UUID character, int index) {
        UUID conversation = conversation(character), id = begin(conversation, TEXTS.get(index));
        generations.complete(conversation, id, ASSISTANT);
        return id;
    }

    void drain() {
        for (int i = 0; i < 100; i++) {
            var work = store.claimNext();
            if (work == null) return;
            store.process(work);
        }
        throw new AssertionError("Unbounded work");
    }

    Map<String, Object> row(UUID generation) {
        return jdbc.queryForMap("SELECT * FROM character_turn_progression WHERE generation_id=?", generation);
    }

    void later() {
        time.advance(Duration.ofSeconds(121));
    }

    Versions versions(View view) {
        return new Versions(
                view.relationship().version(),
                view.emotion().version(),
                view.settings().version());
    }

    Input input(View view, int f, int t, Stage stage, Mode mode) {
        return new Input(
                f,
                t,
                stage,
                view.emotion().mood(),
                view.emotion().intensity(),
                mode,
                view.relationship().version(),
                view.emotion().version(),
                view.settings().version());
    }

    void scores(UUID character, int f, int t, Mode mode) {
        states.update(character, input(states.get(character), f, t, Stage.STRANGER, mode));
    }

    void reset(UUID character) {
        states.reset(character, versions(states.get(character)));
    }

    Input preference(View view, boolean enabled, Mode mode) {
        return new Input(
                view.relationship().familiarity(),
                view.relationship().trust(),
                view.relationship().stage(),
                view.emotion().mood(),
                view.emotion().intensity(),
                mode,
                view.relationship().version(),
                view.emotion().version(),
                view.settings().version(),
                enabled);
    }

    View savePreference(UUID character, boolean enabled, Mode mode) {
        var response = http.exchange(
                "/api/v1/characters/" + character + "/state",
                org.springframework.http.HttpMethod.PUT,
                new org.springframework.http.HttpEntity<>(preference(states.get(character), enabled, mode)),
                View.class);
        assertThat(response.getStatusCode().value()).isEqualTo(200);
        return response.getBody();
    }

    @Test
    void publicSettingsSeparateSavedConsentFromEffectiveModeAndPreserveLegacySaves() {
        UUID c = character();
        var initial = http.getForEntity("/api/v1/characters/" + c + "/state", String.class);
        assertThat(initial.getBody())
                .contains("\"basicProgressionEnabled\":false", "\"basicProgressionEffective\":false")
                .doesNotContain("revision", "fingerprint", "epoch", "key");
        assertThat(savePreference(c, true, Mode.MANUAL).settings()).isEqualTo(new Settings(Mode.MANUAL, 1, true, true));
        assertThat(savePreference(c, true, Mode.OFF).settings()).isEqualTo(new Settings(Mode.OFF, 2, true, false));
        turn(c, 0);
        drain();
        assertThat(states.get(c).relationship().familiarity()).isZero();
        var legacy = states.update(c, input(states.get(c), 8, 7, Stage.STRANGER, Mode.LLM_ASSISTED));
        assertThat(legacy.settings().basicProgressionEnabled()).isTrue();
        assertThat(legacy.settings().basicProgressionEffective()).isTrue();
        turn(c, 1);
        drain();
        assertThat(states.get(c).relationship().familiarity()).isEqualTo(9);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM character_state_evaluations", Integer.class))
                .isZero();
    }

    @Test
    void publicConsentBoundaryRejectsOldGenerationsAndInvalidatesClaimedWorkWithoutLosingHistory() {
        UUID c = character(), conv = conversation(c), old = begin(conv, TEXTS.get(0));
        savePreference(c, true, Mode.MANUAL);
        generations.complete(conv, old, ASSISTANT);
        drain();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM character_turn_progression", Integer.class))
                .isZero();
        scores(c, 10, 10, Mode.MANUAL);
        turn(c, 1);
        drain();
        var earned = states.get(c).relationship();
        later();
        UUID pending = turn(c, 2);
        var claim = store.claimNext();
        savePreference(c, false, Mode.MANUAL);
        assertThat(store.process(claim)).isFalse();
        assertThat(row(pending).get("status")).isEqualTo("STALE");
        assertThat(states.get(c).relationship().familiarity()).isEqualTo(earned.familiarity());
        assertThat(states.get(c).relationship().stage()).isEqualTo(Stage.ACQUAINTANCE);
        savePreference(c, true, Mode.MANUAL);
        drain();
        assertThat(states.get(c).relationship().familiarity()).isEqualTo(earned.familiarity());
        reset(c);
        assertThat(states.get(c).settings())
                .isEqualTo(new Settings(Mode.MANUAL, states.get(c).settings().version(), false, false));
        assertThat(conversations.get(conv).characterId()).isEqualTo(c);
    }

    @Test
    void stalePreferenceSaveCannotOverwriteNewerStateOrConsent() {
        UUID c = character();
        var old = preference(states.get(c), true, Mode.MANUAL);
        savePreference(c, true, Mode.MANUAL);
        turn(c, 0);
        drain();
        var current = states.get(c);
        var response = http.exchange(
                "/api/v1/characters/" + c + "/state",
                org.springframework.http.HttpMethod.PUT,
                new org.springframework.http.HttpEntity<>(old),
                String.class);
        assertThat(response.getStatusCode().value()).isEqualTo(409);
        assertThat(states.get(c)).isEqualTo(current);
    }

    @org.springframework.boot.test.web.server.LocalServerPort
    int port;

    @Test
    void settingsRequireOwnerAuthenticationCsrfAndRejectPrivateControls() throws Exception {
        UUID c = character();
        String path = "http://localhost:" + port + "/api/v1/characters/" + c + "/state";
        try (var client = java.net.http.HttpClient.newHttpClient()) {
            assertThat(client.send(
                                    java.net.http.HttpRequest.newBuilder(java.net.URI.create(path))
                                            .GET()
                                            .build(),
                                    java.net.http.HttpResponse.BodyHandlers.ofString())
                            .statusCode())
                    .isEqualTo(401);
            var noCsrf = java.net.http.HttpRequest.newBuilder(java.net.URI.create(path))
                    .header("Cookie", AuthenticatedFixture.cookie())
                    .header("Content-Type", "application/json")
                    .PUT(java.net.http.HttpRequest.BodyPublishers.ofString("{} "))
                    .build();
            assertThat(client.send(noCsrf, java.net.http.HttpResponse.BodyHandlers.ofString())
                            .statusCode())
                    .isEqualTo(403);
        }
        var body = new HashMap<String, Object>();
        var before = states.get(c);
        body.putAll(Map.of(
                "familiarity",
                0,
                "trust",
                0,
                "stage",
                "STRANGER",
                "mood",
                "NEUTRAL",
                "intensity",
                0,
                "mode",
                "MANUAL",
                "relationshipVersion",
                0,
                "emotionVersion",
                0,
                "settingsVersion",
                0,
                "basicProgressionEnabled",
                true));
        body.put("revision", 999);
        assertThat(http.exchange(
                                "/api/v1/characters/" + c + "/state",
                                org.springframework.http.HttpMethod.PUT,
                                new org.springframework.http.HttpEntity<>(body),
                                String.class)
                        .getStatusCode()
                        .value())
                .isEqualTo(400);
        assertThat(states.get(c)).isEqualTo(before);
        var original = SecurityContextHolder.getContext();
        try {
            var foreign = SecurityContextHolder.createEmptyContext();
            foreign.setAuthentication(
                    CurrentUser.authentication(new CurrentUser.Identity(UUID.randomUUID(), "MEMBER", 0, "other")));
            SecurityContextHolder.setContext(foreign);
            assertThatThrownBy(() -> states.get(c)).isInstanceOf(ResourceNotFoundException.class);
            assertThatThrownBy(() -> states.update(c, preference(before, true, Mode.MANUAL)))
                    .isInstanceOf(ResourceNotFoundException.class);
        } finally {
            SecurityContextHolder.setContext(original);
        }
        assertThat(states.get(c)).isEqualTo(before);
    }

    @Test
    void allModesAreDefaultDisabledAndDoNotQueuePaidEvaluation() {
        for (Mode mode : Mode.values()) {
            UUID c = character();
            scores(c, 0, 0, mode);
            turn(c, 0);
            drain();
            assertThat(states.get(c).relationship().familiarity()).isZero();
        }
        assertThat(jdbc.queryForObject("SELECT count(*) FROM character_turn_progression", Integer.class))
                .isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM character_state_evaluations", Integer.class))
                .isZero();
    }

    @Test
    void twoQualifiedTurnsAcrossConversationsChangeOnlyRelationshipAndNeverStage() {
        UUID c = character();
        enabled(c, true);
        var emotion = jdbc.queryForMap("SELECT * FROM character_emotions WHERE character_id=?", c);
        var settings = jdbc.queryForMap("SELECT * FROM character_state_settings WHERE character_id=?", c);
        UUID first = turn(c, 0);
        drain();
        assertThat(states.get(c).relationship().familiarity()).isEqualTo(1);
        assertThat(states.get(c).relationship().trust()).isEqualTo(1);
        later();
        UUID second = turn(c, 1);
        drain();
        var after = states.get(c);
        assertThat(after.relationship().familiarity()).isEqualTo(2);
        assertThat(after.relationship().trust()).isEqualTo(2);
        assertThat(after.relationship().stage()).isEqualTo(Stage.STRANGER);
        assertThat(row(first).get("credited")).isEqualTo(true);
        assertThat(row(second).get("trust_change")).isEqualTo(1);
        assertThat(jdbc.queryForMap("SELECT * FROM character_emotions WHERE character_id=?", c))
                .isEqualTo(emotion);
        assertThat(jdbc.queryForMap("SELECT * FROM character_state_settings WHERE character_id=?", c))
                .isEqualTo(settings);
    }

    @Test
    void familiarityClampsAndTrustStillGrowsAfterFamiliarityReachesOneHundred() {
        UUID c = character();
        scores(c, 99, 98, Mode.MANUAL);
        enabled(c, true);
        turn(c, 0);
        drain();
        assertThat(states.get(c).relationship().familiarity()).isEqualTo(100);
        assertThat(states.get(c).relationship().trust()).isEqualTo(99);
        later();
        UUID second = turn(c, 1);
        drain();
        assertThat(states.get(c).relationship().trust()).isEqualTo(100);
        assertThat(row(second).get("familiarity_change")).isEqualTo(0);
        assertThat(row(second).get("trust_change")).isEqualTo(1);
        // Each credit at the caps can still promote one stage until CLOSE.
        later();
        turn(c, 2);
        drain();
        assertThat(states.get(c).relationship().stage()).isEqualTo(Stage.CLOSE);
        long version = states.get(c).relationship().version();
        later();
        UUID fourth = turn(c, 3);
        drain();
        assertThat(row(fourth).get("credited")).isEqualTo(true);
        assertThat(states.get(c).relationship().version()).isEqualTo(version);
    }

    @Test
    void failedCancelledIncompleteUnboundAndManualMessagesCannotEarnRewards() {
        UUID c = character();
        enabled(c, true);
        for (boolean cancelled : List.of(false, true)) {
            UUID conv = conversation(c), id = begin(conv, TEXTS.get(0));
            generations.fail(conv, id, cancelled);
        }
        begin(conversation(c), TEXTS.get(1));
        UUID free = conversation(null), id = begin(free, TEXTS.get(2));
        generations.complete(free, id, ASSISTANT);
        UUID manual = conversation(c);
        messages.create(manual, new MessageRequest(MessageRole.USER, TEXTS.get(3)));
        messages.create(manual, new MessageRequest(MessageRole.ASSISTANT, ASSISTANT));
        drain();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM character_turn_progression", Integer.class))
                .isZero();
        assertThat(states.get(c).relationship().familiarity()).isZero();
    }

    @Test
    void enablementIsCapturedAtStartAndCannotBackfillEarlierOrDisabledTurns() {
        UUID c = character(), conv = conversation(c);
        UUID old = begin(conv, TEXTS.get(0));
        enabled(c, true);
        generations.complete(conv, old, ASSISTANT);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM character_turn_progression", Integer.class))
                .isZero();
        later();
        UUID next = begin(conv, TEXTS.get(1));
        enabled(c, false);
        generations.complete(conv, next, ASSISTANT);
        drain();
        assertThat(row(next).get("status")).isEqualTo("STALE");
        assertThat(states.get(c).relationship().familiarity()).isZero();
        enabled(c, true);
        UUID pending = turn(c, 2);
        enabled(c, false);
        drain();
        assertThat(row(pending).get("status")).isEqualTo("STALE");
    }

    @Test
    void offVetoesBasicWhileLlmAssistedNeverCreatesAutomaticPaidJobs() {
        UUID c = character();
        scores(c, 0, 0, Mode.OFF);
        enabled(c, true);
        turn(c, 0);
        drain();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM character_turn_progression", Integer.class))
                .isZero();
        scores(c, 0, 0, Mode.LLM_ASSISTED);
        turn(c, 1);
        drain();
        assertThat(states.get(c).relationship().familiarity()).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM character_state_evaluations", Integer.class))
                .isZero();
    }

    @Test
    void cooldownSkipsPermanentlyAndCandidatesCannotBankDeferredRewards() {
        UUID c = character();
        enabled(c, true);
        turn(c, 0);
        drain();
        UUID skipped = turn(c, 1);
        drain();
        assertThat(row(skipped).get("reason")).isEqualTo("COOLDOWN");
        later();
        UUID repeated = turn(c, 1);
        drain();
        assertThat(row(repeated).get("reason")).isEqualTo("REPEAT");
        assertThat(states.get(c).relationship().familiarity()).isEqualTo(1);
    }

    @Test
    void normalizedAndNearRepetitionsAcrossConversationsAreRejected() {
        // Stay below the shingle cap so the near-duplicate expectation is
        // independent of this character's randomly generated HMAC key.
        UUID c = character();
        enabled(c, true);
        UUID conv = conversation(c);
        String first = "We explore the ancient castle and describe its calm courtyard.";
        UUID id = begin(conv, first);
        generations.complete(conv, id, ASSISTANT);
        drain();
        later();
        UUID exact = begin(conversation(c), first.toUpperCase(Locale.ROOT) + "!!! 123");
        UUID exactConv = jdbc.queryForObject(
                "SELECT conversation_id FROM chat_generations WHERE request_id=?", UUID.class, exact);
        generations.complete(exactConv, exact, ASSISTANT);
        drain();
        assertThat(row(exact).get("reason")).isEqualTo("REPEAT");
        later();
        UUID nearConv = conversation(c), near = begin(nearConv, first.replace("courtyard", "courtyards"));
        generations.complete(nearConv, near, ASSISTANT);
        drain();
        assertThat(row(near).get("reason")).isEqualTo("REPEAT");
    }

    @Test
    void shortAndTrivialContentProducesSafeTerminalReceiptsWithoutTranscripts() {
        UUID c = character();
        enabled(c, true);
        for (String text : List.of("hello", "thank you very much", "你好你好你好你好你好你好", "abcdefghijklabcdefghijkl")) {
            UUID conv = conversation(c), id = begin(conv, text);
            generations.complete(conv, id, ASSISTANT);
            drain();
            assertThat(row(id).get("reason")).isEqualTo("CONTENT");
            assertThat(row(id).get("fingerprint")).isNull();
        }
        UUID id = turn(c, 0);
        drain();
        assertThat(row(id).toString()).doesNotContain(TEXTS.get(0), ASSISTANT);
    }

    @Test
    void plainAndWrappedBodiesHaveIdenticalParticipationWithFreshCreditAvailable() {
        for (String body : List.of("ok", ASSISTANT)) {
            for (String tag : List.of("", "dialogue", "narration", "action", "thought")) {
                UUID character = character(), conversation = conversation(character);
                enabled(character, true);
                UUID request = begin(conversation, TEXTS.getFirst());
                String source =
                        tag.isEmpty() ? body : "[[mortis-expression:v1]]\n[" + tag + "]" + body + "[/" + tag + "]";
                assertThat(generations.complete(conversation, request, source).content())
                        .isEqualTo(source);
                drain();
                boolean qualifies = body.equals(ASSISTANT);
                assertThat(row(request))
                        .containsEntry("reason", qualifies ? "CREDITED" : "CONTENT")
                        .containsEntry("credited", qualifies);
                assertThat(states.get(character).relationship().familiarity()).isEqualTo(qualifies ? 1 : 0);
            }
        }
    }

    @Test
    void dailyCreditsCapBothDimensionsAcrossConversationsAndResetDoesNotRefillTheBudget() {
        UUID c = character();
        enabled(c, true);
        for (int i = 0; i < 20; i++) {
            turn(c, i);
            drain();
            later();
        }
        // The early trust phase credits trust on each of the first 20 credits.
        assertThat(states.get(c).relationship().familiarity()).isEqualTo(20);
        assertThat(states.get(c).relationship().trust()).isEqualTo(20);
        UUID capped = turn(c, 20);
        drain();
        assertThat(row(capped).get("reason")).isEqualTo("ROLLING_LIMIT");
        reset(c);
        enabled(c, true);
        later();
        UUID after = turn(c, 21);
        drain();
        assertThat(row(after).get("reason")).isEqualTo("ROLLING_LIMIT");
        assertThat(states.get(c).relationship().familiarity()).isZero();
        time.advance(Duration.ofHours(24).plusSeconds(1));
        UUID renewed = turn(c, 22);
        drain();
        assertThat(row(renewed).get("credited")).isEqualTo(true);
        assertThat(states.get(c).relationship().familiarity()).isEqualTo(1);
        assertThat(states.get(c).relationship().trust()).isEqualTo(1);
    }

    @Test
    void resetRestartsTheEarlyTrustPhaseButPreservesCooldownAndFingerprintHistory() {
        UUID c = character();
        enabled(c, true);
        for (int i = 0; i < 20; i++) {
            if (i > 0) later();
            turn(c, i);
            drain();
        }
        assertThat(states.get(c).relationship().trust()).isEqualTo(20);
        reset(c);
        assertThat(jdbc.queryForObject(
                        "SELECT basic_enabled FROM character_progression_controls WHERE character_id=?",
                        Boolean.class,
                        c))
                .isFalse();
        enabled(c, true);
        UUID fast = turn(c, 20);
        drain();
        assertThat(row(fast).get("reason")).isEqualTo("COOLDOWN");
        time.advance(Duration.ofHours(24).plusSeconds(1));
        UUID old = turn(c, 0);
        drain();
        assertThat(row(old).get("reason")).isEqualTo("REPEAT");
        // Without the reset this would be credit 21, past the early phase, and earn no trust.
        UUID fresh = turn(c, 21);
        drain();
        assertThat(row(fresh).get("trust_change")).isEqualTo(1);
        later();
        turn(c, 22);
        drain();
        assertThat(states.get(c).relationship().trust()).isEqualTo(2);
    }

    @Test
    void completedReplaysAndReusedKeysAfterConversationDeletionNeverRewardAgain() {
        UUID c = character();
        enabled(c, true);
        UUID conv = conversation(c), client = UUID.randomUUID(), id = generations.key(conv, client);
        generations.begin(conv, id, TEXTS.get(0));
        generations.complete(conv, id, ASSISTANT);
        drain();
        var receipt = row(id);
        assertThat(generations.begin(conv, id, TEXTS.get(0)).assistant()).isNotNull();
        assertThatThrownBy(() -> generations.complete(conv, id, ASSISTANT)).isInstanceOf(GenerationFailure.class);
        drain();
        assertThat(row(id)).isEqualTo(receipt);
        conversations.delete(conv);
        later();
        UUID other = conversation(c), same = generations.key(other, client);
        assertThat(same).isEqualTo(id);
        generations.begin(other, same, TEXTS.get(1));
        generations.complete(other, same, ASSISTANT);
        drain();
        assertThat(states.get(c).relationship().familiarity()).isEqualTo(1);
        assertThat(row(id)).isEqualTo(receipt);
    }

    @Test
    void durableWorkAndAppliedReceiptsSurviveConversationDeletionWithoutASession() {
        UUID c = character();
        enabled(c, true);
        UUID id = turn(c, 0),
                conv =
                        jdbc.queryForObject(
                                "SELECT conversation_id FROM chat_generations WHERE request_id=?", UUID.class, id);
        conversations.delete(conv);
        var previous = SecurityContextHolder.getContext();
        try {
            SecurityContextHolder.clearContext();
            drain();
        } finally {
            SecurityContextHolder.setContext(previous);
        }
        assertThat(row(id).get("status")).isEqualTo("APPLIED");
        assertThat(states.get(c).relationship().familiarity()).isEqualTo(1);
        assertThat(conversations.get(conversation(c)).characterId()).isEqualTo(c);
    }

    @Test
    void startedBeforeResetAndClaimedBeforeResetCannotRestoreValues() {
        UUID c = character();
        enabled(c, true);
        UUID pending = turn(c, 0);
        var claim = store.claimNext();
        UUID conv = conversation(c), old = begin(conv, TEXTS.get(1));
        reset(c);
        enabled(c, true);
        generations.complete(conv, old, ASSISTANT);
        assertThat(store.process(claim)).isFalse();
        drain();
        assertThat(row(pending).get("status")).isEqualTo("STALE");
        assertThat(row(old).get("status")).isEqualTo("STALE");
        assertThat(row(old).get("epoch")).isEqualTo(0L);
        assertThat(states.get(c).relationship().familiarity()).isZero();
    }

    @Test
    void manualWritesInvalidateOlderPendingWork() {
        UUID c = character();
        enabled(c, true);
        UUID id = turn(c, 0);
        scores(c, 10, 10, Mode.MANUAL);
        drain();
        assertThat(row(id).get("status")).isEqualTo("STALE");
        assertThat(states.get(c).relationship().stage()).isEqualTo(Stage.STRANGER);
        UUID next = turn(c, 1);
        drain();
        assertThat(row(next).get("credited")).isEqualTo(true);
        assertThat(states.get(c).relationship().familiarity()).isEqualTo(11);
        assertThat(states.get(c).relationship().stage()).isEqualTo(Stage.ACQUAINTANCE);
    }

    @Test
    void basicProgressionPromotesOneStageWhenTheNextMinimumIsReached() {
        UUID c = character();
        scores(c, 8, 9, Mode.MANUAL);
        enabled(c, true);
        turn(c, 0);
        drain();
        assertThat(states.get(c).relationship().familiarity()).isEqualTo(9);
        assertThat(states.get(c).relationship().stage()).isEqualTo(Stage.STRANGER);
        later();
        turn(c, 1);
        drain();
        assertThat(states.get(c).relationship().familiarity()).isEqualTo(10);
        assertThat(states.get(c).relationship().stage()).isEqualTo(Stage.ACQUAINTANCE);

        // Scores far above every minimum still advance one stage per change.
        var view = states.get(c);
        states.update(c, input(view, 99, 99, Stage.ACQUAINTANCE, Mode.MANUAL));
        enabled(c, true);
        later();
        turn(c, 2);
        drain();
        assertThat(states.get(c).relationship().stage()).isEqualTo(Stage.FAMILIAR);
    }

    @Test
    void automaticEvaluationSurvivesBasicCreditsAppliedWhileItRuns() {
        UUID c = character();
        scores(c, 0, 0, Mode.LLM_ASSISTED);
        enabled(c, true);
        int evaluated = 0;
        for (int i = 0; i < 6; i++) {
            UUID conversation = conversation(c), id = begin(conversation, TEXTS.get(i));
            generations.complete(conversation, id, ASSISTANT);
            var candidate = evaluations.autoCandidate(conversation);
            assertThat(candidate.isPresent()).isEqualTo(i % 3 == 2);
            if (candidate.isPresent()) {
                UUID job = UUID.randomUUID();
                evaluations.prepare(c, job);
                // One evaluation is credited before it starts, the other during its provider call.
                if (evaluated == 0) drain();
                assertThat(evaluations.start(c, job)).isNotNull();
                drain();
                assertThat(row(id).get("credited")).isEqualTo(true);
                var credited = states.get(c).relationship();
                evaluations.complete(c, job, new StateEvidence.Proposal(0, 0, Mood.NEUTRAL, 0, List.of()));
                assertThat(evaluations.get(c, job).status()).isEqualTo("completed");
                assertThat(states.get(c).relationship().familiarity()).isEqualTo(credited.familiarity());
                assertThat(states.get(c).relationship().trust()).isEqualTo(credited.trust());
                evaluated++;
            }
            drain();
            later();
        }
        assertThat(evaluated).isEqualTo(2);
        assertThat(states.get(c).relationship().familiarity()).isEqualTo(6);
    }

    @Test
    void evaluationStaysStaleWhenAnythingBesidesBasicCreditsChangedTheRelationship() {
        UUID c = character();
        scores(c, 0, 0, Mode.LLM_ASSISTED);
        enabled(c, true);
        for (int i = 0; i < 3; i++) {
            turn(c, i);
            later();
        }
        UUID job = UUID.randomUUID();
        evaluations.prepare(c, job);
        assertThat(evaluations.start(c, job)).isNotNull();
        drain();
        // Romance changes advance only the relationship version.
        jdbc.update("UPDATE character_relationships SET version=version+1 WHERE character_id=?", c);
        var before = states.get(c);
        evaluations.complete(c, job, new StateEvidence.Proposal(0, 0, Mood.NEUTRAL, 0, List.of()));
        assertThat(evaluations.get(c, job).status()).isEqualTo("stale");
        assertThat(states.get(c)).isEqualTo(before);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM character_state_evaluation_turns", Integer.class))
                .isEqualTo(3);
    }

    @Test
    void anExplicitEvaluationCommittingFirstInvalidatesOlderBasicWork() {
        UUID c = character();
        scores(c, 0, 0, Mode.LLM_ASSISTED);
        enabled(c, true);
        for (int i = 0; i < 3; i++) {
            turn(c, i);
            later();
        }
        UUID job = UUID.randomUUID();
        evaluations.prepare(c, job);
        evaluations.start(c, job);
        evaluations.complete(c, job, new StateEvidence.Proposal(0, 0, Mood.NEUTRAL, 0, List.of()));
        drain();
        assertThat(evaluations.get(c, job).status()).isEqualTo("completed");
        assertThat(states.get(c).relationship().familiarity()).isZero();
        assertThat(jdbc.queryForObject(
                        "SELECT count(*) FROM character_turn_progression WHERE status='STALE'", Integer.class))
                .isEqualTo(3);
    }

    @Test
    void leasesRecoverAfterRestartAndOldClaimsCannotCommit() {
        UUID c = character();
        enabled(c, true);
        UUID id = turn(c, 0);
        var abandoned = store.claimNext();
        assertThat(store.claimNext()).isNull();
        time.advance(Duration.ofSeconds(31));
        var recovered = store.claimNext();
        assertThat(recovered.generation()).isEqualTo(id);
        assertThat(recovered.claim()).isNotEqualTo(abandoned.claim());
        assertThat(store.process(abandoned)).isFalse();
        assertThat(store.process(recovered)).isTrue();
        assertThat(store.process(recovered)).isFalse();
        assertThat(states.get(c).relationship().familiarity()).isEqualTo(1);
    }

    @Test
    void retriesAreBoundedAndDoNotBusyLoopOrBlockLaterWorkForever() {
        UUID c = character();
        enabled(c, true);
        UUID id = turn(c, 0);
        for (int i = 0; i < 3; i++) {
            assertThat(store.claimNext()).isNotNull();
            time.advance(Duration.ofSeconds(31));
        }
        assertThat(store.claimNext()).isNull();
        assertThat(row(id).get("status")).isEqualTo("FAILED");
        assertThat(row(id).get("attempts")).isEqualTo(3);
        assertThat(states.get(c).relationship().familiarity()).isZero();
    }

    @Test
    void trivialTurnRemainsSkippedAfterInfrastructureRetry() {
        UUID c = character();
        enabled(c, true);
        UUID conv = conversation(c), id = begin(conv, "ok");
        generations.complete(conv, id, ASSISTANT);
        var work = store.claimNext();
        store.retry(work);
        assertThat(row(id).get("reason")).isEqualTo("CONTENT");
        // Also recover a pending retry written by an older application.
        jdbc.update("UPDATE character_turn_progression SET reason='INFRASTRUCTURE_RETRY' WHERE generation_id=?", id);
        time.advance(Duration.ofSeconds(3));
        drain();
        assertThat(row(id)).containsEntry("status", "SKIPPED").containsEntry("reason", "CONTENT");
        assertThat(states.get(c).relationship().familiarity()).isZero();
    }

    @Test
    void failedReceiptPersistenceRollsBackScoresAndRetriesWithBackoff() {
        UUID c = character();
        enabled(c, true);
        UUID id = turn(c, 0);
        var work = store.claimNext();
        jdbc.execute(
                "ALTER TABLE character_turn_progression ADD CONSTRAINT test_progression_failure CHECK(status<>'APPLIED')");
        try {
            assertThatThrownBy(() -> store.process(work))
                    .isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
            assertThat(states.get(c).relationship().familiarity()).isZero();
            assertThat(row(id).get("status")).isEqualTo("RUNNING");
        } finally {
            jdbc.execute("ALTER TABLE character_turn_progression DROP CONSTRAINT test_progression_failure");
        }
        store.retry(work);
        assertThat(store.claimNext()).isNull();
        time.advance(Duration.ofSeconds(3));
        drain();
        assertThat(states.get(c).relationship().familiarity()).isEqualTo(1);
    }

    @Test
    void failedEnqueueRollsBackAssistantAndCompletedReceiptTogether() {
        UUID c = character();
        enabled(c, true);
        UUID conv = conversation(c), id = begin(conv, TEXTS.get(0));
        jdbc.execute(
                "ALTER TABLE character_turn_progression ADD CONSTRAINT test_enqueue_failure CHECK(completed_sequence<0)");
        try {
            assertThatThrownBy(() -> generations.complete(conv, id, ASSISTANT))
                    .isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
            assertThat(messages.list(conv)).hasSize(1);
            assertThat(jdbc.queryForObject("SELECT status FROM chat_generations WHERE request_id=?", String.class, id))
                    .isEqualTo("running");
        } finally {
            jdbc.execute("ALTER TABLE character_turn_progression DROP CONSTRAINT test_enqueue_failure");
        }
        generations.complete(conv, id, ASSISTANT);
        drain();
        assertThat(messages.list(conv)).hasSize(2);
        assertThat(states.get(c).relationship().familiarity()).isEqualTo(1);
    }

    @Test
    void policyVersionNeverBecomesAnotherIdempotencyIdentity() {
        UUID c = character();
        enabled(c, true);
        UUID id = turn(c, 0);
        jdbc.update("UPDATE character_turn_progression SET policy_version=99 WHERE generation_id=?", id);
        drain();
        assertThat(row(id).get("reason")).isEqualTo("POLICY_CHANGED");
        assertThat(jdbc.queryForObject(
                        "SELECT count(*) FROM character_turn_progression WHERE generation_id=?", Integer.class, id))
                .isEqualTo(1);
        assertThat(states.get(c).relationship().familiarity()).isZero();
    }

    @Test
    void derivedDataExpiresButReceiptsAndResetIdempotencyRemain() {
        UUID c = character();
        enabled(c, true);
        UUID applied = turn(c, 0);
        drain();
        later();
        UUID pending = turn(c, 1);
        time.advance(Duration.ofDays(8));
        drain();
        store.purgeExpiredFingerprints();
        assertThat(row(applied).get("fingerprint")).isNull();
        assertThat(row(applied).get("shingles")).isNull();
        assertThat(row(applied).get("credited")).isEqualTo(true);
        assertThat(row(pending).get("reason")).isEqualTo("RETENTION_EXPIRED");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM character_turn_progression", Integer.class))
                .isEqualTo(2);
    }

    @Test
    void deletingCharacterCascadesProgressionButRetainsDetachedConversationHistory() {
        UUID c = character();
        enabled(c, true);
        UUID id = turn(c, 0),
                conv =
                        jdbc.queryForObject(
                                "SELECT conversation_id FROM chat_generations WHERE request_id=?", UUID.class, id);
        characters.delete(c);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM character_turn_progression", Integer.class))
                .isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM character_progression_controls", Integer.class))
                .isZero();
        assertThat(conversations.get(conv).characterId()).isNull();
        assertThat(messages.list(conv)).hasSize(2);
    }

    @Test
    void ownershipChecksDoNotUseAnImpersonatedUserOrTrustSuppliedWorkerOwners() {
        UUID c = character();
        enabled(c, true);
        UUID id = turn(c, 0);
        var work = store.claimNext();
        assertThat(store.process(
                        new ConversationProgressionStore.Work(work.generation(), c, UUID.randomUUID(), work.claim())))
                .isFalse();
        assertThatThrownBy(() -> states.applyBasicProgression(c, UUID.randomUUID(), 0, 1, 0))
                .isInstanceOf(ResourceNotFoundException.class);
        assertThatThrownBy(() -> jdbc.update(
                        "UPDATE character_turn_progression SET owner_id=? WHERE generation_id=?",
                        UUID.randomUUID(),
                        id))
                .isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
        assertThat(store.process(work)).isTrue();
    }

    @Test
    void concurrentWorkersAndConversationsCreditOnlyOnceWithoutDeadlock() throws Exception {
        UUID c = character();
        enabled(c, true);
        UUID id = turn(c, 0);
        var work = store.claimNext();
        try (var pool = Executors.newVirtualThreadPerTaskExecutor()) {
            var first = pool.submit(() -> store.process(work));
            var second = pool.submit(() -> store.process(work));
            assertThat(List.of(first.get(10, TimeUnit.SECONDS), second.get(10, TimeUnit.SECONDS)))
                    .containsExactlyInAnyOrder(true, false);
        }
        later();
        UUID a = conversation(c), b = conversation(c), ga = begin(a, TEXTS.get(1)), gb = begin(b, TEXTS.get(2));
        try (var pool = Executors.newVirtualThreadPerTaskExecutor()) {
            var first = pool.submit(CurrentUser.callable(() -> generations.complete(a, ga, ASSISTANT)));
            var second = pool.submit(CurrentUser.callable(() -> generations.complete(b, gb, ASSISTANT)));
            first.get(10, TimeUnit.SECONDS);
            second.get(10, TimeUnit.SECONDS);
        }
        drain();
        assertThat(states.get(c).relationship().familiarity()).isEqualTo(2);
        assertThat(row(id).get("credited")).isEqualTo(true);
    }

    @Test
    void resetRacingGenerationCompletionCannotRestoreOldProgressOrDeadlock() throws Exception {
        UUID c = character();
        enabled(c, true);
        UUID conv = conversation(c), id = begin(conv, TEXTS.get(0));
        var versions = versions(states.get(c));
        try (var pool = Executors.newVirtualThreadPerTaskExecutor()) {
            var first = pool.submit(CurrentUser.callable(() -> generations.complete(conv, id, ASSISTANT)));
            var second = pool.submit(CurrentUser.callable(() -> states.reset(c, versions)));
            first.get(10, TimeUnit.SECONDS);
            second.get(10, TimeUnit.SECONDS);
        }
        drain();
        assertThat(states.get(c).relationship().familiarity()).isZero();
        assertThat(row(id).get("status")).isEqualTo("STALE");
    }

    @Test
    void manualSaveRacingBasicProcessingCannotOverwriteTheWinningVersion() throws Exception {
        UUID c = character();
        enabled(c, true);
        turn(c, 0);
        var work = store.claimNext();
        var before = states.get(c);
        var input = input(before, 40, 30, Stage.STRANGER, Mode.MANUAL);
        try (var pool = Executors.newVirtualThreadPerTaskExecutor()) {
            var first = pool.submit(() -> store.process(work));
            var second = pool.submit(CurrentUser.callable(() -> {
                try {
                    states.update(c, input);
                    return true;
                } catch (StateConflict conflict) {
                    return false;
                }
            }));
            first.get(10, TimeUnit.SECONDS);
            boolean manual = second.get(10, TimeUnit.SECONDS);
            assertThat(states.get(c).relationship().familiarity()).isEqualTo(manual ? 40 : 1);
        }
    }

    @Test
    void actualStreamingCompletionQueuesBasicWorkAndReplayMakesNoAdditionalProviderRequest() {
        UUID c = character();
        enabled(c, true);
        UUID conv = conversation(c), client = UUID.randomUUID();
        calls.allowGeneration = true;
        expectedCalls = 1;
        var body = Map.of("requestId", client, "content", TEXTS.getFirst());
        var first = http.postForEntity("/api/v1/conversations/" + conv + "/generate", body, String.class);
        assertThat(first.getStatusCode().value()).isEqualTo(200);
        assertThat(first.getBody()).contains("event:completed");
        UUID internal = generations.key(conv, client);
        assertThat(row(internal).get("status")).isEqualTo("PENDING");
        // Completion queues durable work, but optional memory extraction can
        // briefly hold the character lock. SKIP LOCKED may defer the first tick.
        // Wait only for background scheduling, without advancing gameplay time
        // or replaying generation/provider requests.
        await().atMost(Duration.ofSeconds(5))
                .pollInterval(Duration.ofMillis(50))
                .untilAsserted(() -> {
                    worker.tick();
                    assertThat(row(internal).get("status")).isEqualTo("APPLIED");
                });
        assertThat(states.get(c).relationship().familiarity()).isEqualTo(1);
        var replay = http.postForEntity("/api/v1/conversations/" + conv + "/generate", body, String.class);
        assertThat(replay.getBody()).contains("event:completed");
        worker.tick();
        assertThat(states.get(c).relationship().familiarity()).isEqualTo(1);
        assertThat(calls.calls.get()).isEqualTo(1);
        assertThat(internal).isNotEqualTo(client);
        assertThat(row(internal).get("credited")).isEqualTo(true);
    }

    @Test
    void workerDefersALockedCharacterAndAppliesItsRewardOnceAfterRelease() throws Exception {
        UUID c = character();
        enabled(c, true);
        UUID id = turn(c, 0);
        // A separate physical connection reproduces post-completion contention
        // deterministically instead of relying on the memory worker's timing.
        try (var connection = jdbc.getDataSource().getConnection()) {
            connection.setAutoCommit(false);
            try {
                try (var statement = connection.prepareStatement("SELECT id FROM characters WHERE id=? FOR UPDATE")) {
                    statement.setObject(1, c);
                    try (var result = statement.executeQuery()) {
                        assertThat(result.next()).isTrue();
                    }
                }
                worker.tick();
                assertThat(row(id).get("status")).isEqualTo("PENDING");
                assertThat(states.get(c).relationship().familiarity()).isZero();
            } finally {
                connection.rollback();
            }
        }
        worker.tick();
        assertThat(row(id).get("status")).isEqualTo("APPLIED");
        worker.tick();
        assertThat(states.get(c).relationship().familiarity()).isEqualTo(1);
        assertThat(row(id).get("credited")).isEqualTo(true);
    }

    @Test
    void aMultiDayWorkerBacklogCannotExceedTheAppliedRollingBudget() {
        UUID c = character();
        enabled(c, true);
        for (int i = 0; i < 20; i++) {
            turn(c, i);
            later();
        }
        time.advance(Duration.ofHours(24).plusSeconds(1));
        for (int i = 20; i < 28; i++) {
            turn(c, i);
            later();
        }
        drain();
        assertThat(states.get(c).relationship().familiarity()).isEqualTo(20);
        assertThat(states.get(c).relationship().trust()).isEqualTo(20);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM character_turn_progression WHERE credited", Integer.class))
                .isEqualTo(20);
        assertThat(jdbc.queryForObject(
                        "SELECT count(*) FROM character_turn_progression WHERE reason='ROLLING_LIMIT'", Integer.class))
                .isEqualTo(8);
    }

    @Autowired
    com.mortisai.character.CompleteCharacterReset completeReset;

    @Test
    void completeResetPreservesCardAndIsolatesChatsAndRejectsOldWork() {
        UUID c = character(), unrelated = conversation(character()), generic = conversation(null);
        var card = characters.update(
                c,
                new CharacterRequest(
                        "Progression fixture",
                        "Authored background",
                        "moon",
                        "Stable personality",
                        "Stable guidance",
                        com.mortisai.character.InitiativeLevel.HIGH,
                        com.mortisai.character.ExpressionStyle.ROLEPLAY,
                        com.mortisai.character.ResponseLength.DETAILED,
                        true,
                        List.of(new com.mortisai.character.ExampleDialogue("Example question", "Example reply"))));
        UUID lore = UUID.randomUUID(), portrait = UUID.randomUUID();
        jdbc.update(
                "INSERT INTO character_lore_entries(id,character_id,name,content,activation_mode) VALUES (?,?,'Home','Authored lore','ALWAYS')",
                lore,
                c);
        jdbc.update(
                "INSERT INTO character_portraits(id,character_id,expression,storage_key,original_filename,content_type,file_size,width,height) VALUES (?,?,'DEFAULT',?,'avatar.png','image/png',100,10,10)",
                portrait,
                c,
                portrait.toString());

        scores(c, 10, 10, Mode.MANUAL);
        enabled(c, true);
        UUID credited = turn(c, 0);
        drain();
        for (int i = 1; i < 12; i++) {
            later();
            turn(c, i);
            drain();
        }
        assertThat(jdbc.queryForObject(
                        "SELECT count(*) FROM character_turn_progression WHERE character_id=? AND credited",
                        Integer.class,
                        c))
                .isEqualTo(12);
        turn(c, 12);
        var claim = store.claimNext();
        UUID old = conversation(c), inFlight = begin(old, "Old history marker");
        jdbc.update(
                "INSERT INTO conversation_summaries(conversation_id,summary_text) VALUES (?,?)",
                old,
                "Old summary marker");
        var expected = versions(states.get(c));
        var path = "/api/v1/characters/" + c + "/reset";
        assertThat(http.postForEntity(path, expected, String.class)
                        .getStatusCode()
                        .value())
                .isEqualTo(200);
        assertThat(characters.get(c)).isEqualTo(card);
        assertThat(jdbc.queryForObject("SELECT content FROM character_lore_entries WHERE id=?", String.class, lore))
                .isEqualTo("Authored lore");
        assertThat(jdbc.queryForObject(
                        "SELECT storage_key FROM character_portraits WHERE id=?", String.class, portrait))
                .isEqualTo(portrait.toString());
        assertThat(conversations.list()).extracting(chat -> chat.id()).containsExactlyInAnyOrder(unrelated, generic);
        assertThat(store.process(claim)).isFalse();
        assertThatThrownBy(() -> generations.complete(old, inFlight, ASSISTANT))
                .isInstanceOf(ResourceNotFoundException.class);
        UUID fresh = conversation(c);
        assertThat(http.postForEntity(path, expected, String.class)
                        .getStatusCode()
                        .value())
                .isEqualTo(409);
        assertThatThrownBy(() -> generations.begin(fresh, credited, TEXTS.getFirst()))
                .isInstanceOf(GenerationFailure.class);
        calls.allowGeneration = true;
        expectedCalls = 1;
        var reply = http.postForEntity(
                "/api/v1/conversations/" + fresh + "/generate",
                Map.of("requestId", UUID.randomUUID(), "content", "Fresh encounter"),
                String.class);
        assertThat(reply.getBody()).contains("event:completed");
        assertThat(calls.lastContext.input().toString())
                .contains("Stable personality", "Stable guidance", "STRANGER", "NEUTRAL", "Fresh encounter")
                .doesNotContain("Old history marker", "Old summary marker", TEXTS.getFirst());
        enabled(c, true);
        UUID newCredit = turn(c, 0);
        await().untilAsserted(() -> {
            drain();
            assertThat(row(newCredit).get("credited")).isEqualTo(true);
        });
    }

    @Test
    void rollbackAndConcurrentCreationRespectTheCharacterLock() throws Exception {
        UUID c = character(), old = conversation(c);
        var expected = versions(states.get(c));
        var tx = new TransactionTemplate(transactions);
        // This table exists only in the disposable test container. Force an error
        // after state.reset has written its defaults, inside the service transaction.
        jdbc.execute("CREATE TABLE reset_test_reference(chat UUID REFERENCES conversations(id) ON DELETE RESTRICT)");
        try {
            jdbc.update("INSERT INTO reset_test_reference VALUES (?)", old);
            assertThatThrownBy(() -> completeReset.reset(c, expected))
                    .isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
        } finally {
            jdbc.execute("DROP TABLE reset_test_reference");
        }
        assertThat(conversations.get(old).characterId()).isEqualTo(c);
        assertThat(versions(states.get(c))).isEqualTo(expected);
        var locked = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        try (var pool = Executors.newVirtualThreadPerTaskExecutor()) {
            var reset = pool.submit(CurrentUser.callable(() -> tx.execute(status -> {
                var removed = completeReset.reset(c, expected);
                locked.countDown();
                try {
                    if (!release.await(5, TimeUnit.SECONDS)) throw new AssertionError("timed out");
                } catch (InterruptedException e) {
                    throw new AssertionError(e);
                }
                return removed;
            })));
            assertThat(locked.await(5, TimeUnit.SECONDS)).isTrue();
            var create = pool.submit(CurrentUser.callable(() -> conversation(c)));
            try {
                assertThatThrownBy(() -> create.get(150, TimeUnit.MILLISECONDS)).isInstanceOf(TimeoutException.class);
            } finally {
                release.countDown();
            }
            assertThat(reset.get(5, TimeUnit.SECONDS)).containsExactly(old);
            assertThat(conversations.get(create.get(5, TimeUnit.SECONDS)).characterId())
                    .isEqualTo(c);
        }
    }

    @Test
    void completeResetClearsAnAffectionCreditWhoseKeyAnotherCharacterRetired() {
        UUID other = character(), c = character();
        enabled(c, true);
        UUID key = turn(c, 0);
        drain();
        jdbc.update("UPDATE character_turn_progression SET affection_change=1 WHERE generation_id=?", key);
        jdbc.update(
                "INSERT INTO character_event_invitation_turns(generation_id,character_id,owner_id,epoch,settings_version,enabled,status) VALUES (?,?,?,0,0,FALSE,'DONE')",
                key,
                other,
                CurrentUser.id());
        completeReset.reset(c, versions(states.get(c)));
        assertThat(row(key))
                .containsEntry("status", "STALE")
                .containsEntry("reason", "COMPLETE_RESET")
                .containsEntry("credited", false)
                .containsEntry("affection_change", 0);
    }

    @Test
    void completeResetRetiresAKeyFirstUsedByAnotherCharacter() {
        UUID a = character(), b = character(), client = UUID.randomUUID();
        UUID first = conversation(a), key = generations.key(first, client);
        generations.begin(first, key, TEXTS.get(0));
        generations.complete(first, key, ASSISTANT);
        conversations.delete(first);

        enabled(b, true);
        UUID second = conversation(b);
        assertThat(generations.key(second, client)).isEqualTo(key);
        generations.begin(second, key, TEXTS.get(1));
        generations.complete(second, key, ASSISTANT);
        drain();
        assertThat(row(key).get("credited")).isEqualTo(true);
        completeReset.reset(b, versions(states.get(b)));
        assertThat(jdbc.queryForMap(
                        "SELECT character_id,status,completed_sequence FROM character_event_invitation_turns WHERE generation_id=?",
                        key))
                .containsEntry("character_id", b)
                .containsEntry("status", "DONE")
                .containsEntry("completed_sequence", null);
        enabled(b, true);
        UUID fresh = conversation(b);
        assertThatThrownBy(() -> generations.begin(fresh, generations.key(fresh, client), TEXTS.get(1)))
                .isInstanceOf(GenerationFailure.class)
                .extracting("code")
                .isEqualTo("stale");
        UUID newKey = turn(b, 1);
        drain();
        assertThat(row(newKey).get("credited")).isEqualTo(true);
        assertThat(states.get(b).relationship().familiarity()).isEqualTo(1);
    }

    /** Walks the stage up one manual step at a time to FAMILIAR, then saves the romance settings. */
    View familiarWithRomance(UUID c, boolean romance, CharacterState.Disposition disposition, int affection) {
        states.update(c, input(states.get(c), 40, 30, Stage.ACQUAINTANCE, Mode.MANUAL));
        var view = states.get(c);
        return states.update(
                c,
                new Input(
                        40,
                        30,
                        Stage.FAMILIAR,
                        view.emotion().mood(),
                        view.emotion().intensity(),
                        Mode.MANUAL,
                        view.relationship().version(),
                        view.emotion().version(),
                        view.settings().version(),
                        null,
                        romance,
                        disposition,
                        affection));
    }

    @Test
    void creditedTurnsBuildAffectionFromFamiliarAndFeelingsDevelopAtTheThreshold() {
        UUID c = character();
        var saved = familiarWithRomance(c, true, CharacterState.Disposition.SLOW, 29);
        assertThat(saved.romance())
                .isEqualTo(new CharacterState.Romance(
                        true, CharacterState.Disposition.SLOW, 29, CharacterState.RomanceStatus.NONE));
        enabled(c, true);
        UUID first = turn(c, 0);
        drain();
        var after = states.get(c);
        assertThat(after.romance().affection()).isEqualTo(30);
        assertThat(after.romance().status()).isEqualTo(CharacterState.RomanceStatus.INTERESTED);
        assertThat(row(first).get("affection_change")).isEqualTo(1);
        assertThat(after.relationship().familiarity()).isEqualTo(41);
    }

    @Test
    void affectionStaysPutWithoutRomanceOrBeforeFamiliar() {
        UUID off = character();
        familiarWithRomance(off, false, CharacterState.Disposition.OPEN, 10);
        enabled(off, true);
        UUID credited = turn(off, 0);
        drain();
        assertThat(row(credited).get("credited")).isEqualTo(true);
        assertThat(row(credited).get("affection_change")).isEqualTo(0);
        assertThat(states.get(off).romance().affection()).isEqualTo(10);

        UUID early = character();
        var view = states.get(early);
        states.update(
                early,
                new Input(
                        0,
                        0,
                        Stage.STRANGER,
                        view.emotion().mood(),
                        view.emotion().intensity(),
                        Mode.MANUAL,
                        view.relationship().version(),
                        view.emotion().version(),
                        view.settings().version(),
                        null,
                        true,
                        CharacterState.Disposition.OPEN,
                        50));
        enabled(early, true);
        later();
        turn(early, 1);
        drain();
        var stranger = states.get(early);
        assertThat(stranger.romance().affection()).isEqualTo(50);
        // Affection alone never develops feelings below FAMILIAR.
        assertThat(stranger.romance().status()).isEqualTo(CharacterState.RomanceStatus.NONE);
    }

    @Test
    void friendsOnlyCharactersCapAffectionAndNeverDevelopFeelings() {
        UUID c = character();
        familiarWithRomance(c, true, CharacterState.Disposition.NEVER, 39);
        enabled(c, true);
        turn(c, 0);
        drain();
        later();
        UUID capped = turn(c, 1);
        drain();
        assertThat(states.get(c).romance().affection()).isEqualTo(40);
        assertThat(row(capped).get("affection_change")).isEqualTo(0);
        assertThat(states.get(c).romance().status()).isEqualTo(CharacterState.RomanceStatus.NONE);
    }

    @Test
    void manualEditsDeriveStatusOmittedFieldsPreserveAndResetClearsRomance() {
        UUID c = character();
        var saved = familiarWithRomance(c, true, CharacterState.Disposition.OPEN, 50);
        assertThat(saved.romance().status()).isEqualTo(CharacterState.RomanceStatus.INTERESTED);
        // A legacy save without romance fields keeps them.
        var kept = states.update(c, input(saved, 40, 30, Stage.FAMILIAR, Mode.MANUAL));
        assertThat(kept.romance()).isEqualTo(saved.romance());
        var disabled = states.update(
                c,
                new Input(
                        40,
                        30,
                        Stage.FAMILIAR,
                        kept.emotion().mood(),
                        kept.emotion().intensity(),
                        Mode.MANUAL,
                        kept.relationship().version(),
                        kept.emotion().version(),
                        kept.settings().version(),
                        null,
                        false,
                        null,
                        null));
        assertThat(disabled.romance())
                .isEqualTo(new CharacterState.Romance(
                        false, CharacterState.Disposition.OPEN, 50, CharacterState.RomanceStatus.NONE));
        var cleared = states.reset(c, versions(disabled));
        assertThat(cleared.romance())
                .isEqualTo(new CharacterState.Romance(
                        false, CharacterState.Disposition.OPEN, 0, CharacterState.RomanceStatus.NONE));
    }

    @Test
    void romanceSettingsRoundTripThroughTheHttpApi() {
        UUID c = character();
        var view = states.get(c);
        var body = new java.util.LinkedHashMap<String, Object>();
        body.put("familiarity", 0);
        body.put("trust", 0);
        body.put("stage", "STRANGER");
        body.put("mood", "NEUTRAL");
        body.put("intensity", 0);
        body.put("mode", "MANUAL");
        body.put("relationshipVersion", view.relationship().version());
        body.put("emotionVersion", view.emotion().version());
        body.put("settingsVersion", view.settings().version());
        body.put("romanceEnabled", true);
        body.put("romanceDisposition", "OPEN");
        body.put("affection", 101);
        var path = "/api/v1/characters/" + c + "/state";
        var rejected = http.exchange(
                path,
                org.springframework.http.HttpMethod.PUT,
                new org.springframework.http.HttpEntity<>(body),
                String.class);
        assertThat(rejected.getStatusCode().value()).isEqualTo(400);
        body.put("affection", 20);
        var response = http.exchange(
                path,
                org.springframework.http.HttpMethod.PUT,
                new org.springframework.http.HttpEntity<>(body),
                View.class);
        assertThat(response.getStatusCode().value()).isEqualTo(200);
        assertThat(response.getBody().romance())
                .isEqualTo(new CharacterState.Romance(
                        true, CharacterState.Disposition.OPEN, 20, CharacterState.RomanceStatus.NONE));
    }
}
