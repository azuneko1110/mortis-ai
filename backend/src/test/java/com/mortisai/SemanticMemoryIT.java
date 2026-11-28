package com.mortisai;

import static org.assertj.core.api.Assertions.*;

import com.mortisai.character.CharacterService;
import com.mortisai.character.dto.CharacterRequest;
import com.mortisai.conversation.ConversationService;
import com.mortisai.conversation.dto.CreateConversationRequest;
import com.mortisai.generation.*;
import com.mortisai.memory.*;
import com.mortisai.memory.MemoryService.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.*;
import org.testcontainers.junit.jupiter.*;
import org.testcontainers.postgresql.PostgreSQLContainer;
import tools.jackson.databind.ObjectMapper;

@Testcontainers
@org.springframework.context.annotation.Import(AuthTestConfiguration.class)
@org.springframework.test.context.TestPropertySource(properties = "mortis.security.cookie-secure=false")
@org.springframework.test.context.TestExecutionListeners(
        listeners = AuthenticatedFixture.class,
        mergeMode = org.springframework.test.context.TestExecutionListeners.MergeMode.MERGE_WITH_DEFAULTS)
@org.springframework.test.annotation.DirtiesContext(
        classMode = org.springframework.test.annotation.DirtiesContext.ClassMode.AFTER_CLASS)
@SpringBootTest(properties = {"mortis.memory.semantic-enabled=false", "mortis.memory.llm-min-turns=1"})
class SemanticMemoryIT {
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
    JdbcTemplate jdbc;

    @Autowired
    MemoryService memories;

    @Autowired
    CharacterService characters;

    @Autowired
    ConversationService conversations;

    @Autowired
    GenerationStore generations;

    @Autowired
    MemoryEmbeddingStore embeddings;

    @Autowired
    MemoryLlmStore jobs;

    @Autowired
    ObjectMapper json;

    final FakeEmbedding provider = new FakeEmbedding();

    static class FakeEmbedding implements EmbeddingProvider {
        final AtomicInteger calls = new AtomicInteger();
        String model = "openai/text-embedding-3-small";
        boolean fail;

        public String model() {
            return model;
        }

        public int dimensions() {
            return 3;
        }

        public double[] embed(String text, Cancellation cancellation) {
            calls.incrementAndGet();
            if (fail) throw new IllegalStateException("private error");
            return text.toLowerCase(Locale.ROOT).contains("coffee") ? new double[] {1, 0, 0} : new double[] {0, 1, 0};
        }
    }

    @BeforeEach
    void clean() {
        jdbc.execute(
                "TRUNCATE character_event_invitations,character_event_invitation_turns,character_turn_progression,character_progression_controls,character_event_progress,character_event_epochs,portrait_cleanup,character_portraits,character_lore_entries,conversation_summary_jobs,conversation_summaries,character_state_evaluation_turns,character_state_evaluations,character_state_settings,character_emotions,character_relationships,memory_llm_turns,memory_llm_jobs,memory_embeddings,memory_extraction_receipts,memory_exclusions,character_memories,character_memory_settings,chat_generations,messages,conversations,characters");
        provider.calls.set(0);
        provider.fail = false;
        provider.model = "openai/text-embedding-3-small";
    }

    UUID character() {
        return characters
                .create(new CharacterRequest("Memory persona", "Calm", "moon", "Kind", "Brief"))
                .id();
    }

    Memory create(UUID c, String text) {
        return memories.create(c, new Input(Category.USER_PREFERENCE, text, null));
    }

    UUID complete(UUID c, String text) {
        UUID
                conv =
                        conversations
                                .create(new CreateConversationRequest("Semantic", c))
                                .id(),
                request = UUID.randomUUID();
        generations.begin(conv, request, text);
        generations.complete(conv, request, "Persisted response");
        return request;
    }

    SemanticSettings enabled() {
        return new SemanticSettings(
                true, "openai", "fixture-key", "text-embedding-3-small", 3, "http://127.0.0.1:1/v1", 1, 0.5);
    }

    void index(Memory memory) {
        var snapshot = embeddings.get(memory.id());
        embeddings.save(snapshot, provider.model(), 3, provider.embed(snapshot.content(), new Cancellation()));
    }

    ConversationContextBuilder.Context context() {
        return new ConversationContextBuilder.Context(List.of(
                new ConversationContextBuilder.Turn("system", "system"),
                new ConversationContextBuilder.Turn("developer", "persona"),
                new ConversationContextBuilder.Turn("user", "query")));
    }

    @Test
    void extensionVectorStorageCosineRankingBudgetsAndCharacterIsolation() {
        UUID a = character(), b = character();
        var relevant = create(a, "Old coffee preference");
        index(relevant);
        for (int i = 0; i < 10; i++) index(create(a, "Painting memory " + i));
        index(create(b, "PRIVATE_OTHER_CHARACTER coffee"));
        assertThat(jdbc.queryForObject("SELECT extversion FROM pg_extension WHERE extname='vector'", String.class))
                .isEqualTo("0.8.7");
        provider.calls.set(0);
        var retrieval = new MemoryRetrievalService(enabled(), provider, jdbc, json);
        var result = retrieval.retrieve(a, "coffee", context(), new Cancellation());
        assertThat(result.input().get(2).content())
                .contains("Old coffee preference")
                .doesNotContain("Painting", "PRIVATE_OTHER_CHARACTER");
        assertThat(result.input().getLast().content()).isEqualTo("query");
        assertThat(provider.calls).hasValue(1);
        var none = retrieval.retrieve(a, "unrelated painting", context(), new Cancellation());
        assertThat(none.input().get(2).content()).doesNotContain("Old coffee preference");
        for (int i = 0; i < 8; i++) index(create(a, "coffee " + i + "x".repeat(700)));
        String selected = retrieval
                .retrieve(a, "coffee", context(), new Cancellation())
                .input()
                .get(2)
                .content();
        assertThat(selected.length()).isLessThan(4200);
    }

    @Test
    void noMatchesDoNotForceIrrelevantMemoriesAndFailuresUseExactFallback() {
        UUID c = character();
        var coffee = create(c, "coffee");
        index(coffee);
        var fallback = context().withMemory("[{\"content\":\"fallback\"}]");
        var retrieval = new MemoryRetrievalService(enabled(), provider, jdbc, json);
        assertThat(retrieval
                        .retrieve(c, "painting", fallback, new Cancellation())
                        .memoryIndex())
                .isEqualTo(-1);
        provider.fail = true;
        assertThat(retrieval.retrieve(c, "coffee", fallback, new Cancellation()))
                .isSameAs(fallback);
        provider.calls.set(0);
        assertThat(retrieval.retrieve(c, "", fallback, new Cancellation())).isSameAs(fallback);
        assertThat(retrieval.retrieve(character(), "coffee", fallback, new Cancellation()))
                .isSameAs(fallback);
        assertThat(provider.calls).hasValue(0);
        provider.model = "openai/text-embedding-3-large";
        assertThat(retrieval.retrieve(c, "coffee", fallback, new Cancellation()))
                .isSameAs(fallback);
        assertThat(provider.calls).hasValue(0);
    }

    @Test
    void updatesInvalidateImmediatelyAndStaleOrDeletedSnapshotsCannotBeSaved() {
        UUID c = character();
        var memory = create(c, "coffee");
        var old = embeddings.get(memory.id());
        index(memory);
        memories.update(c, memory.id(), new Input(Category.OTHER, "Painting", null));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM memory_embeddings", Integer.class))
                .isZero();
        embeddings.save(old, provider.model(), 3, new double[] {1, 0, 0});
        assertThat(jdbc.queryForObject("SELECT count(*) FROM memory_embeddings", Integer.class))
                .isZero();
        var current = embeddings.get(memory.id());
        embeddings.save(current, provider.model(), 3, new double[] {0, 1, 0});
        memories.delete(c, memory.id());
        embeddings.save(current, provider.model(), 3, new double[] {0, 1, 0});
        assertThat(jdbc.queryForObject("SELECT count(*) FROM memory_embeddings", Integer.class))
                .isZero();
        var other = create(c, "coffee again");
        index(other);
        characters.delete(c);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM memory_embeddings", Integer.class))
                .isZero();
    }

    @Test
    void boundedBackfillIsRestartableIdempotentAndModelChangesNeedReindex() throws Exception {
        UUID c = character();
        for (int i = 0; i < 12; i++) create(c, "coffee " + i);
        var indexer = new MemoryEmbeddingIndexer(
                enabled(), provider, embeddings, new com.mortisai.security.AccountSessions(jdbc));
        try {
            assertThat(indexer.backfill(c)).isTrue();
            awaitCount(10);
            assertThat(provider.calls).hasValue(10);
            indexer.backfill(c);
            awaitCount(12);
            indexer.backfill(c);
            Thread.sleep(80);
            assertThat(provider.calls).hasValue(12);
            provider.model = "openai/text-embedding-3-large";
            assertThat(embeddings.pending(c, provider.model(), 3)).hasSize(10);
            indexer.backfill(c);
            long until = System.nanoTime() + TimeUnit.SECONDS.toNanos(4);
            while (jdbc.queryForObject(
                                    "SELECT count(*) FROM memory_embeddings WHERE embedding_model=?",
                                    Integer.class,
                                    provider.model())
                            < 10
                    && System.nanoTime() < until) Thread.sleep(10);
            assertThat(jdbc.queryForObject(
                            "SELECT count(*) FROM memory_embeddings WHERE embedding_model=?",
                            Integer.class,
                            provider.model()))
                    .isEqualTo(10);
        } finally {
            indexer.close();
        }
    }

    void awaitCount(int count) throws Exception {
        long until = System.nanoTime() + TimeUnit.SECONDS.toNanos(4);
        while (jdbc.queryForObject("SELECT count(*) FROM memory_embeddings", Integer.class) < count
                && System.nanoTime() < until) Thread.sleep(10);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM memory_embeddings", Integer.class))
                .isEqualTo(count);
    }

    @Test
    void paidExtractionRequiresModeAndNewCompletedTurnsAndCheckpointsSurviveFailures() {
        UUID c = character();
        assertThatThrownBy(() -> jobs.prepare(c, UUID.randomUUID()))
                .isInstanceOf(com.mortisai.common.exception.InvalidReferenceException.class);
        memories.settings(c, new Settings(false, ExtractionMode.LLM_ASSISTED));
        UUID request = complete(c, "I prefer low-acidity coffee.");
        UUID job = UUID.randomUUID();
        assertThat(jobs.prepare(c, job).status()).isEqualTo("queued");
        assertThat(jobs.prepare(c, job).id()).isEqualTo(job);
        var source = jobs.start(c, job);
        assertThat(source).hasSize(1);
        assertThat(jobs.start(c, job)).isNull();
        assertThat(jobs.get(c, job).status()).isEqualTo("running");
        jobs.fail(job);
        jobs.complete(
                c,
                job,
                List.of(new MemoryCandidates.Candidate(
                        source.getFirst().messageId(),
                        Category.USER_PREFERENCE,
                        source.getFirst().content())));
        assertThat(memories.list(c)).isEmpty();
        assertThatThrownBy(() -> jobs.prepare(c, UUID.randomUUID()))
                .isInstanceOf(com.mortisai.common.exception.InvalidReferenceException.class);
        assertThat(jdbc.queryForObject(
                        "SELECT count(*) FROM memory_llm_turns WHERE request_id=?", Integer.class, request))
                .isEqualTo(1);
    }

    @Test
    void completedExtractionPreservesManualMemoryAndHonorsDeletionAndOptOut() {
        UUID c = character();
        memories.settings(c, new Settings(true, ExtractionMode.LLM_ASSISTED));
        var manual = memories.create(c, new Input(Category.OTHER, "I prefer coffee without acidity.", null));
        complete(c, "I like low acidity coffee.");
        UUID job = UUID.randomUUID();
        jobs.prepare(c, job);
        var source = jobs.start(c, job).getFirst();
        jobs.complete(
                c,
                job,
                List.of(new MemoryCandidates.Candidate(
                        source.messageId(), Category.USER_PREFERENCE, source.content())));
        assertThat(memories.list(c))
                .singleElement()
                .satisfies(m -> assertThat(m.id()).isEqualTo(manual.id()));
        complete(c, "I enjoy painting.");
        UUID second = UUID.randomUUID();
        jobs.prepare(c, second);
        var next = jobs.start(c, second).getFirst();
        var toDelete = create(c, next.content());
        memories.delete(c, toDelete.id());
        jobs.complete(
                c,
                second,
                List.of(new MemoryCandidates.Candidate(next.messageId(), Category.USER_PREFERENCE, next.content())));
        assertThat(memories.list(c)).hasSize(1);
        complete(c, "I collect stamps.");
        UUID third = UUID.randomUUID();
        jobs.prepare(c, third);
        var last = jobs.start(c, third).getFirst();
        memories.settings(c, new Settings(false));
        jobs.complete(
                c,
                third,
                List.of(new MemoryCandidates.Candidate(last.messageId(), Category.USER_PREFERENCE, last.content())));
        assertThat(memories.list(c)).hasSize(1);
    }

    @Test
    void concurrentRequestsReserveOnlyOneBatchAndFailedOrCancelledTurnsAreIneligible() throws Exception {
        UUID c = character();
        memories.settings(c, new Settings(true, ExtractionMode.LLM_ASSISTED));
        UUID
                conv =
                        conversations
                                .create(new CreateConversationRequest("Cancelled", c))
                                .id(),
                failed = UUID.randomUUID();
        generations.begin(conv, failed, "I enjoy painting.");
        generations.fail(conv, failed, true);
        assertThatThrownBy(() -> jobs.prepare(c, UUID.randomUUID()))
                .isInstanceOf(com.mortisai.common.exception.InvalidReferenceException.class);
        complete(c, "I enjoy painting.");
        try (var pool = Executors.newVirtualThreadPerTaskExecutor()) {
            var futures = new ArrayList<Future<Boolean>>();
            for (int i = 0; i < 4; i++)
                futures.add(pool.submit(com.mortisai.security.CurrentUser.callable(() -> {
                    try {
                        jobs.prepare(c, UUID.randomUUID());
                        return true;
                    } catch (com.mortisai.common.exception.InvalidReferenceException e) {
                        return false;
                    }
                })));
            int accepted = 0;
            for (var future : futures) if (future.get()) accepted++;
            assertThat(accepted).isEqualTo(1);
        }
        assertThat(jdbc.queryForObject("SELECT count(*) FROM memory_llm_turns", Integer.class))
                .isEqualTo(1);
    }

    @Autowired
    com.mortisai.character.CompleteCharacterReset completeReset;

    @Test
    void completeResetForgetsExclusionsVectorsAndRunningExtraction() {
        UUID c = character();
        memories.settings(c, new Settings(true));
        UUID old = complete(c, "I like jazz.");
        memories.extract(old);
        memories.delete(c, memories.list(c).getFirst().id());
        var manual = create(c, "Old coffee note");
        index(manual);
        var snapshot = embeddings.get(manual.id());
        memories.settings(c, new Settings(true, ExtractionMode.LLM_ASSISTED));
        complete(c, "I enjoy painting.");
        UUID job = UUID.randomUUID();
        jobs.prepare(c, job);
        var source = jobs.start(c, job).getFirst();
        completeReset.reset(c, new com.mortisai.characterstate.CharacterState.Versions(0L, 0L, 0L));
        assertThat(memories.settings(c).mode()).isEqualTo(ExtractionMode.OFF);
        embeddings.save(snapshot, provider.model(), 3, new double[] {1, 0, 0});
        jobs.complete(
                c, job, List.of(new MemoryCandidates.Candidate(source.messageId(), Category.OTHER, source.content())));
        memories.extract(old);
        assertThat(memories.list(c)).isEmpty();
        assertThat(jobs.latest(c)).isEmpty();
        for (String table :
                List.of("memory_embeddings", "memory_exclusions", "memory_extraction_receipts", "memory_llm_turns"))
            assertThat(jdbc.queryForObject("SELECT count(*) FROM " + table, Integer.class))
                    .as(table)
                    .isZero();
        memories.settings(c, new Settings(true));
        memories.extract(complete(c, "I like jazz."));
        assertThat(memories.list(c))
                .singleElement()
                .satisfies(m -> assertThat(m.content()).isEqualTo("User likes jazz music."));
    }
}
