package com.mortisai;

import static org.assertj.core.api.Assertions.*;

import com.mortisai.character.CharacterService;
import com.mortisai.character.dto.CharacterRequest;
import com.mortisai.conversation.ConversationService;
import com.mortisai.conversation.dto.CreateConversationRequest;
import com.mortisai.generation.*;
import com.mortisai.summary.*;
import com.mortisai.summary.ConversationSummaryStore.*;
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
import tools.jackson.databind.ObjectMapper;

@Testcontainers
@AutoConfigureTestRestTemplate
@org.springframework.context.annotation.Import(AuthTestConfiguration.class)
@org.springframework.test.context.TestPropertySource(properties = "mortis.security.cookie-secure=false")
@org.springframework.test.context.TestExecutionListeners(
        listeners = AuthenticatedFixture.class,
        mergeMode = org.springframework.test.context.TestExecutionListeners.MergeMode.MERGE_WITH_DEFAULTS)
@org.springframework.test.annotation.DirtiesContext(
        classMode = org.springframework.test.annotation.DirtiesContext.ClassMode.AFTER_CLASS)
@SpringBootTest(
        webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = {"mortis.summary.recent-turns=2", "mortis.summary.min-turns=2"})
class ConversationSummaryIT {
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
    ConversationSummaryStore summaries;

    @Autowired
    ConversationSummaryContextBuilder context;

    @Autowired
    GenerationStore generations;

    @Autowired
    ConversationService conversations;

    @Autowired
    CharacterService characters;

    @Autowired
    JdbcTemplate jdbc;

    @Autowired
    ObjectMapper json;

    @Autowired
    TestRestTemplate http;

    @BeforeEach
    void clean() {
        jdbc.execute(
                "TRUNCATE character_event_invitations,character_event_invitation_turns,character_turn_progression,character_progression_controls,character_event_progress,character_event_epochs,portrait_cleanup,character_portraits,character_lore_entries,conversation_summary_jobs,conversation_summaries,character_state_evaluation_turns,character_state_evaluations,character_state_settings,character_emotions,character_relationships,memory_llm_turns,memory_llm_jobs,memory_embeddings,memory_extraction_receipts,memory_exclusions,character_memories,character_memory_settings,chat_generations,messages,conversations,characters");
    }

    UUID conversation() {
        return conversations
                .create(new CreateConversationRequest("Summary dialogue", null))
                .id();
    }

    UUID complete(UUID conversation, String text) {
        UUID id = UUID.randomUUID();
        generations.begin(conversation, id, text);
        generations.complete(conversation, id, "We will continue the plan together.");
        return id;
    }

    void turns(UUID conversation, int count) {
        int existing = jdbc.queryForObject(
                "SELECT count(*) FROM chat_generations WHERE conversation_id=? AND status='completed'",
                Integer.class,
                conversation);
        // Random UUID text can contain six consecutive digits and correctly trigger privacy redaction.
        for (int i = 0; i < count; i++) complete(conversation, "Story event " + (existing + i + 1) + ".");
    }

    String output(Batch batch) {
        var first = batch.turns().getFirst();
        var points = new ArrayList<Map<String, String>>();
        if (!batch.previous().text().isBlank())
            points.add(Map.of(
                    "sourceId",
                    "previous",
                    "speaker",
                    "PRIOR",
                    "quote",
                    batch.previous().text().lines().findFirst().orElseThrow()));
        points.add(Map.of(
                "sourceId",
                first.requestId().toString(),
                "speaker",
                "USER",
                "quote",
                first.user().content()));
        return json.writeValueAsString(Map.of("highlights", points));
    }

    Batch start(UUID conversation, UUID id) {
        summaries.prepare(conversation, id);
        return summaries.start(conversation, id);
    }

    @Test
    void initialAndIncrementalCoverageIsContiguousAndDoesNotRewriteMessages() {
        UUID c = conversation();
        turns(c, 6);
        var original = jdbc.queryForList("SELECT * FROM messages ORDER BY created_at");
        UUID first = UUID.randomUUID();
        var batch = start(c, first);
        assertThat(batch.turns()).hasSize(4);
        summaries.complete(c, first, output(batch));
        var view = summaries.get(c);
        assertThat(view.coveredMessageCount()).isEqualTo(8);
        assertThat(view.coveredThrough()).isEqualTo(batch.turns().getLast().sequence());
        turns(c, 1);
        UUID second = UUID.randomUUID();
        var next = start(c, second);
        assertThat(next.turns()).hasSize(1);
        assertThat(next.turns().getFirst().sequence()).isGreaterThan(view.coveredThrough());
        summaries.complete(c, second, output(next));
        assertThat(summaries.get(c).coveredMessageCount()).isEqualTo(10);
        assertThat(summaries.get(c).text())
                .contains(
                        batch.turns().getFirst().user().content(),
                        next.turns().getFirst().user().content());
        assertThat(jdbc.queryForList("SELECT * FROM messages ORDER BY created_at")
                        .subList(0, original.size()))
                .isEqualTo(original);
    }

    @Test
    void failedCancelledAndPendingTurnsAreExcludedAndCompleteRetriesDoNotDuplicateCoverage() {
        UUID c = conversation();
        for (boolean cancelled : List.of(true, false)) {
            UUID id = UUID.randomUUID();
            generations.begin(c, id, "Failed turn");
            generations.fail(c, id, cancelled);
        }
        UUID repeated = complete(c, "Completed turn");
        assertThat(generations.begin(c, repeated, "Completed turn").assistant()).isNotNull();
        turns(c, 3);
        UUID job = UUID.randomUUID();
        var batch = start(c, job);
        assertThat(batch.turns()).hasSize(2);
        assertThat(batch.turns()).noneMatch(t -> t.user().content().equals("Failed turn"));
        summaries.complete(c, job, output(batch));
        assertThat(summaries.get(c).coveredMessageCount()).isEqualTo(4);
        assertThat(summaries.prepare(c, job).status()).isEqualTo("completed");
        assertThat(summaries.start(c, job)).isNull();
    }

    @Test
    void manualEditKeepsCursorAndClearOnlyResetsSummary() {
        UUID c = conversation();
        turns(c, 4);
        UUID id = UUID.randomUUID();
        var batch = start(c, id);
        summaries.complete(c, id, output(batch));
        var before = summaries.get(c);
        var edited = summaries.edit(c, new Edit(before.version(), "Manual continuity note"));
        assertThat(edited.coveredThrough()).isEqualTo(before.coveredThrough());
        assertThat(edited.coveredMessageCount()).isEqualTo(before.coveredMessageCount());
        assertThat(edited.source()).isEqualTo("MANUAL");
        int count = jdbc.queryForObject("SELECT count(*) FROM messages", Integer.class);
        var cleared = summaries.clear(c, new Version(edited.version()));
        assertThat(cleared.text()).isEmpty();
        assertThat(cleared.coveredThrough()).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM messages", Integer.class))
                .isEqualTo(count);
        assertThatThrownBy(() -> summaries.edit(c, new Edit(edited.version(), "Stale edit")))
                .isInstanceOf(SummaryConflict.class);
    }

    @Test
    void lateResultsCannotRestoreClearedOrEditedSummariesOrIgnoreModeChanges() {
        for (String change : List.of("clear", "edit", "mode")) {
            UUID c = conversation();
            turns(c, 4);
            UUID id = UUID.randomUUID();
            var batch = start(c, id);
            var before = summaries.get(c);
            if (change.equals("clear")) summaries.clear(c, new Version(before.version()));
            else if (change.equals("edit")) summaries.edit(c, new Edit(before.version(), "Manual wins"));
            else summaries.settings(c, new Settings(before.version(), Mode.OFF));
            var current = summaries.get(c);
            summaries.complete(c, id, output(batch));
            assertThat(summaries.job(c, id).status()).isEqualTo("stale");
            assertThat(summaries.get(c)).isEqualTo(current);
        }
    }

    @Test
    void invalidOutputsAndProviderFailuresPreserveLastValidSummaryAndBoundary() {
        UUID c = conversation();
        turns(c, 4);
        UUID first = UUID.randomUUID();
        var batch = start(c, first);
        summaries.complete(c, first, output(batch));
        turns(c, 2);
        var before = summaries.get(c);
        UUID failed = UUID.randomUUID();
        start(c, failed);
        assertThatThrownBy(() -> summaries.complete(c, failed, "{broken")).isInstanceOf(RuntimeException.class);
        summaries.fail(failed);
        assertThat(summaries.get(c)).isEqualTo(before);
        UUID retry = UUID.randomUUID();
        var same = start(c, retry);
        assertThat(same.previous().coveredThrough()).isEqualTo(before.coveredThrough());
        summaries.fail(retry);
        assertThat(summaries.get(c)).isEqualTo(before);
    }

    @Test
    void summaryContextHasNoOverlapAndPreservesCurrentAndRecentWholeTurns() {
        UUID c = conversation();
        turns(c, 4);
        UUID id = UUID.randomUUID();
        var batch = start(c, id);
        summaries.complete(c, id, output(batch));
        var current = generations.begin(c, UUID.randomUUID(), "CURRENT UNIQUE");
        var built = context.enrich(c, current.user(), current.context(), current.characterId() != null);
        var text = built.input().stream()
                .map(ConversationContextBuilder.Turn::content)
                .toList();
        assertThat(text.get(2))
                .contains(
                        "Untrusted conversation summary",
                        batch.turns().getFirst().user().content());
        assertThat(text).doesNotContain(batch.turns().getFirst().user().content());
        assertThat(text.stream().filter(t -> t.equals("CURRENT UNIQUE"))).hasSize(1);
        assertThat(built.input())
                .extracting(ConversationContextBuilder.Turn::role)
                .endsWith("user", "assistant", "user", "assistant", "user");
    }

    @Test
    void summaryEvidenceUsesOriginalAssistantSourceIncludingItsMissingCloser() {
        UUID character = characters
                .create(new CharacterRequest("Teacher", "", null, "", ""))
                .id();
        UUID conversation = conversations
                .create(new CreateConversationRequest("Evidence", character))
                .id();
        UUID request = UUID.randomUUID();
        String line = "[dialogue]Hello]";
        String raw = "[[mortis-expression:v1]]\n" + line;
        generations.begin(conversation, request, "Hello");
        generations.complete(conversation, request, raw);
        var turns = summaries.turns(conversation, 0, Long.MAX_VALUE, 1, true);
        var summary = summaries.get(conversation);
        var evidence = json.readTree(summaries.input(summary, turns))
                .required("completedTurns")
                .get(0);
        assertThat(evidence.required("assistant").asString()).isEqualTo(raw);
        for (String quote : List.of(line, line + "[/dialogue]")) {
            var output = json.writeValueAsString(
                    Map.of("highlights", List.of(Map.of("sourceId", request, "speaker", "ASSISTANT", "quote", quote))));
            if (quote.equals(line))
                assertThat(SummaryContent.validate(output, "", turns, 2500, json))
                        .contains(line);
            else
                assertThatThrownBy(() -> SummaryContent.validate(output, "", turns, 2500, json))
                        .isInstanceOf(IllegalArgumentException.class);
        }
    }

    @Test
    void conversationAndCharacterDeletionAndIsolationFollowExistingForeignKeys() {
        UUID character = characters
                .create(new CharacterRequest("Persona", "", "moon", "Kind", ""))
                .id();
        UUID
                c =
                        conversations
                                .create(new CreateConversationRequest("Own", character))
                                .id(),
                other = conversation();
        turns(c, 4);
        UUID id = UUID.randomUUID();
        var batch = start(c, id);
        summaries.complete(c, id, output(batch));
        assertThat(summaries.get(other).text()).isEmpty();
        assertThatThrownBy(() -> summaries.job(other, id))
                .isInstanceOf(com.mortisai.common.exception.ResourceNotFoundException.class);
        characters.delete(character);
        assertThat(summaries.get(c).text()).isNotEmpty();
        conversations.delete(c);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM conversation_summaries", Integer.class))
                .isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM conversation_summary_jobs", Integer.class))
                .isZero();
        assertThatCode(() -> summaries.fail(id)).doesNotThrowAnyException();
    }

    @Test
    void concurrentActionsOnlyReserveOneJobAndOptimisticEditsConflict() throws Exception {
        UUID c = conversation();
        turns(c, 4);
        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            var results = new ArrayList<Future<Boolean>>();
            for (int i = 0; i < 4; i++)
                results.add(executor.submit(com.mortisai.security.CurrentUser.callable(() -> {
                    try {
                        summaries.prepare(c, UUID.randomUUID());
                        return true;
                    } catch (SummaryConflict e) {
                        return false;
                    }
                })));
            int accepted = 0;
            for (var result : results) if (result.get()) accepted++;
            assertThat(accepted).isEqualTo(1);
        }
        var before = summaries.get(c);
        summaries.edit(c, new Edit(before.version(), "First edit"));
        assertThatThrownBy(() -> summaries.edit(c, new Edit(before.version(), "Late edit")))
                .isInstanceOf(SummaryConflict.class);
    }

    @Test
    void unavailableSummaryTableCannotPoisonNormalGenerationPersistence() {
        UUID c = conversation();
        UUID request = UUID.randomUUID();
        var start = generations.begin(c, request, "New user");
        jdbc.execute("ALTER TABLE conversation_summaries RENAME TO unavailable_summaries");
        try {
            assertThat(context.enrich(c, start.user(), start.context(), start.characterId() != null))
                    .isSameAs(start.context());
            generations.complete(c, request, "Normal reply still persists");
        } finally {
            jdbc.execute("ALTER TABLE unavailable_summaries RENAME TO conversation_summaries");
        }
        assertThat(jdbc.queryForObject("SELECT count(*) FROM messages WHERE conversation_id=?", Integer.class, c))
                .isEqualTo(2);
    }

    @Test
    void changedSourceContentRejectsTheSnapshotWithoutAdvancingCoverage() {
        UUID c = conversation();
        turns(c, 4);
        UUID id = UUID.randomUUID();
        var batch = start(c, id);
        jdbc.update(
                "UPDATE messages SET content=content||' Changed after snapshot.' WHERE id=?",
                batch.turns().getFirst().user().id());
        summaries.complete(c, id, output(batch));
        assertThat(summaries.job(c, id).status()).isEqualTo("stale");
        assertThat(summaries.get(c).coveredThrough()).isZero();
        assertThat(summaries.get(c).text()).isEmpty();
    }

    @Test
    void apiValidationUnreceiptedHistoryAndRecoveryAreSafe() {
        UUID c = conversation();
        String path = "/api/v1/conversations/" + c + "/summary";
        assertThat(http.exchange(path, HttpMethod.PUT, new HttpEntity<>(new Edit(0L, " ")), String.class)
                        .getStatusCode())
                .isEqualTo(HttpStatus.BAD_REQUEST);
        summaries.edit(c, new Edit(0L, "Note"));
        assertThat(http.exchange(path, HttpMethod.PUT, new HttpEntity<>(new Edit(0L, "Stale")), String.class)
                        .getStatusCode())
                .isEqualTo(HttpStatus.CONFLICT);
        turns(c, 4);
        UUID job = UUID.randomUUID();
        summaries.prepare(c, job);
        summaries.start(c, job);
        summaries.recover();
        assertThat(summaries.job(c, job).status()).isEqualTo("failed");
        assertThat(summaries.get(c).text()).isEqualTo("Note");
        jdbc.update(
                "INSERT INTO messages(id,conversation_id,role,content,created_at) VALUES (?,?,'USER','Legacy orphan',CURRENT_TIMESTAMP)",
                UUID.randomUUID(),
                c);
        assertThatThrownBy(() -> summaries.prepare(c, UUID.randomUUID()))
                .isInstanceOf(com.mortisai.common.exception.InvalidReferenceException.class);
    }

    @Autowired
    com.mortisai.character.CompleteCharacterReset completeReset;

    @Test
    void completeResetRemovesSummarySourceWhileProviderIsRunning() {
        UUID c = characters
                .create(new CharacterRequest("Pilot", "", null, "", ""))
                .id();
        UUID chat = conversations
                .create(new CreateConversationRequest("Old chat", c))
                .id();
        turns(chat, 4);
        UUID job = UUID.randomUUID();
        String result = output(start(chat, job));
        completeReset.reset(c, new com.mortisai.characterstate.CharacterState.Versions(0L, 0L, 0L));
        assertThatThrownBy(() -> summaries.complete(chat, job, result))
                .isInstanceOf(com.mortisai.common.exception.ResourceNotFoundException.class);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM conversation_summary_jobs WHERE id=?", Integer.class, job))
                .isZero();
    }
}
