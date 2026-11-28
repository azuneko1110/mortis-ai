package com.mortisai;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.verifyNoInteractions;

import com.mortisai.character.CharacterService;
import com.mortisai.character.ExpressionStyle;
import com.mortisai.character.InitiativeLevel;
import com.mortisai.character.ResponseLength;
import com.mortisai.character.dto.CharacterRequest;
import com.mortisai.characterevent.*;
import com.mortisai.characterstate.*;
import com.mortisai.characterstate.CharacterState.*;
import com.mortisai.conversation.ConversationService;
import com.mortisai.conversation.dto.CreateConversationRequest;
import com.mortisai.generation.ConversationContextBuilder.Context;
import com.mortisai.generation.ConversationContextBuilder.Turn;
import com.mortisai.memory.EmbeddingProvider;
import com.mortisai.message.*;
import com.mortisai.message.dto.MessageRequest;
import com.mortisai.security.CurrentUser;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.math.BigDecimal;
import java.nio.file.*;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.resttestclient.TestRestTemplate;
import org.springframework.boot.resttestclient.autoconfigure.AutoConfigureTestRestTemplate;
import org.springframework.boot.test.context.*;
import org.springframework.context.annotation.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.context.*;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.testcontainers.junit.jupiter.*;
import org.testcontainers.postgresql.PostgreSQLContainer;
import tools.jackson.databind.ObjectMapper;

@Testcontainers
@AutoConfigureTestRestTemplate
@Import({AuthTestConfiguration.class, DialogueEvaluationIT.Beans.class})
@TestExecutionListeners(
        listeners = AuthenticatedFixture.class,
        mergeMode = TestExecutionListeners.MergeMode.MERGE_WITH_DEFAULTS)
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_CLASS)
@SpringBootTest(
        webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = {
            "mortis.security.cookie-secure=false",
            "mortis.progression.worker.enabled=false",
            "mortis.memory.semantic-enabled=false",
            "mortis.events.first-practice.enabled=true",
            "mortis.llm.provider=openai",
            "mortis.openai.api-key=",
            "mortis.xai.api-key=",
            "mortis.embedding.api-key=",
            "mortis.openai.history-limit=20",
            "mortis.openai.context-characters=32000",
            "mortis.openai.max-output-tokens=384"
        })
class DialogueEvaluationIT {
    private static final UUID PILOT = UUID.randomUUID();
    private static final String EVENT = FirstPracticeCharacterEvent.ID;
    private static final String LANGUAGE = "用自然的简体中文回答。";
    private static final String OLD_USER = "还记得练琴时我们是怎么配合的吗？";
    private static final String OLD_REPLY = "你帮我数着拍子，我跟着练了换和弦。";

    @Container
    static final PostgreSQLContainer postgres = new PostgreSQLContainer(
            org.testcontainers.utility.DockerImageName.parse("pgvector/pgvector:0.8.7-pg17-trixie")
                    .asCompatibleSubstituteFor("postgres"));

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry p) {
        p.add("spring.datasource.url", postgres::getJdbcUrl);
        p.add("spring.datasource.username", postgres::getUsername);
        p.add("spring.datasource.password", postgres::getPassword);
        p.add("mortis.events.first-practice.character-id", PILOT::toString);
    }

    @TestConfiguration
    static class Beans {
        @Bean
        @Primary
        DialogueEvaluationRun.Gate evaluationGate() {
            return new DialogueEvaluationRun.Gate();
        }
    }

    @Autowired
    ObjectMapper json;

    @Autowired
    DialogueEvaluationRun.Gate gate;

    @Autowired
    CharacterService characters;

    @Autowired
    CharacterStateService states;

    @Autowired
    CharacterEventGameplayService gameplay;

    @Autowired
    ConversationService conversations;

    @Autowired
    MessageService messages;

    @Autowired
    JdbcTemplate jdbc;

    @Autowired
    TestRestTemplate http;

    @MockitoBean
    EmbeddingProvider embeddings;

    @MockitoBean
    CharacterStateEvaluator evaluator;

    record Scenario(
            String id,
            String persona,
            Stage stage,
            int familiarity,
            int trust,
            String prompt,
            String choice,
            String history) {}

    record Matrix(Map<String, String> personas, Map<String, String> prompts, List<Scenario> cases) {}

    record Fixture(UUID character, UUID chat, EventGameplay.Resolution receipt) {}

    DialogueEvaluationRun settings() throws IOException {
        var root = Files.createDirectories(Path.of("target/dialogue-evaluation"));
        return new DialogueEvaluationRun(
                "fake",
                "GenerationIT.FakeProvider",
                new GenerationIT.FakeProvider(),
                root.resolve("dry-" + UUID.randomUUID()),
                21,
                BigDecimal.ZERO,
                BigDecimal.ZERO);
    }

    @Test
    void runMatrix() throws IOException {
        Matrix matrix;
        try (var input = Objects.requireNonNull(getClass().getResourceAsStream("/dialogue/baseline-v1.json"))) {
            matrix = json.readValue(input, Matrix.class);
        }
        validate(matrix);
        var run = settings();
        Files.createDirectory(run.directory()); // CREATE_NEW run identity, including after an ambiguous dispatch
        gate.begin(run);
        var replies = new HashMap<String, String>();
        Fixture fixture = null;
        for (var s : matrix.cases()) {
            String persona = matrix.personas().get(s.persona());
            fixture = switch (s.id()) {
                case "D2", "D3" -> Objects.requireNonNull(fixture);
                case "D4", "E2" -> new Fixture(fixture.character(), chat(fixture.character()), fixture.receipt());
                default -> prepare(s, persona);
            };
            var expectedHistory = switch (s.history()) {
                case "fresh" -> List.<Turn>of();
                case "pre-reset-discussion" -> List.of(new Turn("user", OLD_USER), new Turn("assistant", OLD_REPLY));
                case "after-D1", "after-D2" -> {
                    var turns = new ArrayList<>(List.of(
                            new Turn("user", matrix.prompts().get("chord")), new Turn("assistant", replies.get("D1"))));
                    if (s.history().equals("after-D2")) {
                        turns.add(new Turn("user", matrix.prompts().get("lunch")));
                        turns.add(new Turn("assistant", replies.get("D2")));
                    }
                    yield List.copyOf(turns);
                }
                default -> throw new IllegalArgumentException(s.history());
            };
            replies.put(s.id(), generate(run, s, persona, matrix.prompts().get(s.prompt()), fixture, expectedHistory));
        }
        assertThat(gate.attempts()).isEqualTo(21);
        verifyNoInteractions(evaluator, embeddings);
        System.out.println("Dialogue evaluation records: " + run.directory().toAbsolutePath());
    }

    private static void validate(Matrix m) {
        var ids = new ArrayList<String>();
        for (var group : Map.of("A", 8, "B", 4, "C", 3, "D", 4, "E", 2).entrySet())
            for (int i = 1; i <= group.getValue(); i++) ids.add(group.getKey() + i);
        assertThat(m.cases())
                .extracting(Scenario::id)
                .containsExactlyElementsOf(ids.stream().sorted().toList());
        for (var s : m.cases()) {
            assertThat(m.personas().get(s.persona())).isNotBlank();
            assertThat(m.prompts().get(s.prompt())).isNotBlank();
            CharacterState.validate(s.familiarity(), s.trust(), s.stage(), Mood.NEUTRAL, 0);
        }
        for (var persona : List.of("reserved", "sociable")) {
            var a = m.cases().stream()
                    .filter(s -> s.id().startsWith("A") && s.persona().equals(persona))
                    .toList();
            assertThat(a).extracting(Scenario::stage).containsExactly(Stage.values());
            assertThat(a).allMatch(s -> s.prompt().equals("stage") && s.familiarity() == 80 && s.trust() == 80);
        }
        var b = m.cases().subList(8, 12);
        assertThat(b)
                .allMatch(s -> s.stage() == Stage.ACQUAINTANCE
                        && s.persona().equals("reserved")
                        && s.prompt().equals("scores"));
        assertThat(b)
                .extracting(s -> List.of(s.familiarity(), s.trust()))
                .containsExactly(List.of(80, 10), List.of(10, 80), List.of(80, 80), List.of(10, 10));
        assertThat(m.cases().subList(12, 15))
                .extracting(Scenario::choice)
                .containsExactly("encourage", "keep-time", "take-it-easy");
    }

    private UUID chat(UUID character) {
        return conversations
                .create(new CreateConversationRequest("合成评测", character))
                .id();
    }

    private Fixture prepare(Scenario s, String persona) {
        var definition = new CharacterRequest(
                "林",
                "喜欢吉他。",
                "moon",
                persona,
                LANGUAGE,
                InitiativeLevel.MEDIUM,
                ExpressionStyle.DIALOGUE,
                ResponseLength.MEDIUM,
                false);
        if (s.id().startsWith("A") || s.id().startsWith("B")) {
            UUID character = characters.create(definition).id();
            setStage(character, s.stage(), s.familiarity(), s.trust());
            return new Fixture(character, chat(character), null);
        }
        // Gameplay pins one UUID. Create a new character row for each independent event fixture.
        if (!s.id().equals("C1")) characters.delete(PILOT);
        jdbc.update("""
                INSERT INTO characters(id, owner_id, name, created_at, updated_at)
                VALUES (?, ?, '林', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
                """, PILOT, CurrentUser.id());
        characters.update(PILOT, definition);
        assertThat(gameplay.get(PILOT, EVENT).event().epoch()).isZero();
        assertThat(gameplay.get(PILOT, EVENT).event().status()).isEqualTo(CharacterEvent.Status.LOCKED);
        setStage(PILOT, Stage.STRANGER, 10, 5);
        UUID attempt = UUID.randomUUID();
        int version = FirstPracticeCharacterEvent.VERSION;
        String choice = s.choice() == null ? "keep-time" : s.choice();
        gameplay.start(PILOT, EVENT, new EventGameplay.StartRequest(version, 0L, attempt));
        var receipt = gameplay.choose(PILOT, EVENT, new EventGameplay.ChoiceRequest(version, 0L, attempt, choice));
        assertThat(gameplay.get(PILOT, EVENT).resolution()).isEqualTo(receipt);
        assertThat(receipt.choiceId()).isEqualTo(choice);
        assertThat(receipt.outcomeId())
                .isEqualTo(Map.of("keep-time", "in-time", "encourage", "encouraged", "take-it-easy", "easygoing")
                        .get(choice));
        UUID chat = chat(PILOT);
        if (s.id().equals("E1")) {
            messages.create(chat, new MessageRequest(MessageRole.USER, OLD_USER));
            messages.create(chat, new MessageRequest(MessageRole.ASSISTANT, OLD_REPLY));
            var before = states.get(PILOT);
            states.reset(
                    PILOT,
                    new Versions(
                            before.relationship().version(),
                            before.emotion().version(),
                            before.settings().version()));
        } else {
            // Match post-event scores across choices while retaining the actual receipt and its original reward.
            setStage(PILOT, Stage.ACQUAINTANCE, s.familiarity(), s.trust());
        }
        return new Fixture(PILOT, chat, receipt);
    }

    private void setStage(UUID character, Stage target, int familiarity, int trust) {
        var current = states.get(character);
        for (var stage : Stage.values()) {
            if (stage.ordinal() < current.relationship().stage().ordinal()) continue;
            current = states.update(
                    character,
                    new Input(
                            familiarity,
                            trust,
                            stage,
                            Mood.NEUTRAL,
                            0,
                            Mode.MANUAL,
                            current.relationship().version(),
                            current.emotion().version(),
                            current.settings().version(),
                            false,
                            false));
            if (stage == target) return;
        }
        throw new IllegalArgumentException("Unexpected starting stage");
    }

    private String generate(
            DialogueEvaluationRun run, Scenario s, String persona, String prompt, Fixture fixture, List<Turn> history)
            throws IOException {
        var state = states.get(fixture.character());
        var character = characters.get(fixture.character());
        assertThat(character.personality()).isEqualTo(persona);
        assertThat(character.initiative()).isEqualTo(InitiativeLevel.MEDIUM);
        assertThat(character.expressionStyle()).isEqualTo(ExpressionStyle.DIALOGUE);
        assertThat(character.responseLength()).isEqualTo(ResponseLength.MEDIUM);
        assertThat(character.internalMonologueEnabled()).isFalse();
        assertThat(state.relationship().stage()).isEqualTo(s.stage());
        assertThat(state.relationship().familiarity()).isEqualTo(s.familiarity());
        assertThat(state.relationship().trust()).isEqualTo(s.trust());
        assertThat(state.emotion().mood()).isEqualTo(Mood.NEUTRAL);
        assertThat(state.emotion().intensity()).isZero();
        assertThat(state.settings().mode()).isEqualTo(Mode.MANUAL);
        assertThat(state.settings().basicProgressionEnabled()
                        || state.settings().naturalEventInvitationsEnabled())
                .isFalse();

        var row = new LinkedHashMap<String, Object>();
        row.put("matrix", "baseline-v1");
        row.put("revision", System.getProperty("dialogue.revision"));
        row.put("scenario", s);
        row.put("character", character);
        row.put("state", state);
        row.put("conversationId", fixture.chat());
        row.put("userPrompt", prompt);
        row.put("currentEpoch", s.id().startsWith("E") ? 1 : 0);
        if (fixture.receipt() != null) {
            var event = gameplay.get(fixture.character(), EVENT);
            assertThat(event.event().epoch()).isEqualTo(s.id().startsWith("E") ? 1 : 0);
            assertThat(event.resolution()).isEqualTo(s.choice() == null ? null : fixture.receipt());
        }
        row.put("verifiedReceipt", s.choice() == null ? null : fixture.receipt());
        row.put("historicalReceipt", s.id().startsWith("E") ? fixture.receipt() : null);
        row.put("provider", run.provider());
        row.put("model", run.model());
        row.put("maxOutputTokens", DialogueEvaluationRun.OUTPUT_TOKENS);
        row.put("temperature", null);
        row.put("maxRequests", run.maxRequests());
        row.put("budgetUsd", run.budgetUsd());
        row.put("perAttemptReserveUsd", run.reserveUsd());
        row.put("usage", null);
        row.put("generatedResponse", null);
        row.put(
                "scores",
                blankFields("accuracy", "relevance", "naturalness", "personality", "stage", "repetition", "grounding"));
        row.put("observations", "");
        row.put(
                "criticalFlags",
                blankFields(
                        "wrongChoice",
                        "inventedCompletion",
                        "epochConfusion",
                        "personalityContradiction",
                        "boundaryViolation"));
        UUID request = UUID.randomUUID();
        row.put("requestId", request);
        gate.arm(context -> {
            verifyContext(context, persona, state, s.choice(), history, prompt);
            row.put("input", context.input());
            try {
                write(run, s.id() + ".request.json", row);
            } catch (IOException error) {
                throw new UncheckedIOException(error);
            }
        });
        var response = http.postForEntity(
                "/api/v1/conversations/" + fixture.chat() + "/generate",
                Map.of("requestId", request, "content", prompt),
                String.class);
        assertThat(response.getStatusCode().value()).isEqualTo(200);
        assertThat(response.getBody()).contains("event:completed").doesNotContain("event:error");
        var saved = messages.list(fixture.chat());
        assertThat(saved).hasSize(history.size() + 2);
        var last = saved.getLast();
        assertThat(last.role()).isEqualTo(MessageRole.ASSISTANT);
        row.put("generatedResponse", last.content());
        write(run, s.id() + ".json", row);
        return last.content();
    }

    private static void verifyContext(
            Context context, String persona, View state, String choice, List<Turn> history, String prompt) {
        var input = context.input();
        assertThat(input.getFirst().role()).isEqualTo("system");
        assertThat(input.get(1).role()).isEqualTo("developer");
        assertThat(input.get(1).content()).contains(persona, LANGUAGE).endsWith(CharacterState.context(state));
        int prefix = 2;
        if (choice != null) {
            String cue = Map.of(
                            "encourage",
                            "encouraged the character",
                            "keep-time",
                            "counted the beat",
                            "take-it-easy",
                            "reassured the character")
                    .get(choice);
            assertThat(input.get(2).role()).isEqualTo("developer");
            assertThat(input.get(2).content())
                    .startsWith("Verified shared experiences\n- ")
                    .contains(cue);
            prefix++;
        }
        var expected = new ArrayList<>(history);
        expected.add(new Turn("user", prompt));
        assertThat(input.subList(prefix, input.size())).containsExactlyElementsOf(expected);
    }

    private static Map<String, Object> blankFields(String... fields) {
        var result = new LinkedHashMap<String, Object>();
        for (String field : fields) result.put(field, null);
        return result;
    }

    private void write(DialogueEvaluationRun run, String name, Object data) throws IOException {
        Files.writeString(
                run.directory().resolve(name),
                json.writerWithDefaultPrettyPrinter().writeValueAsString(data) + "\n",
                StandardOpenOption.CREATE_NEW);
    }
}
