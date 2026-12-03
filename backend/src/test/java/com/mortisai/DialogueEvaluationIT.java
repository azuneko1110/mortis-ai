package com.mortisai;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.verifyNoInteractions;

import com.mortisai.character.CharacterService;
import com.mortisai.character.ExpressionStyle;
import com.mortisai.character.InitiativeLevel;
import com.mortisai.character.ResponseLength;
import com.mortisai.character.dto.CharacterRequest;
import com.mortisai.characterstate.*;
import com.mortisai.characterstate.CharacterState.*;
import com.mortisai.conversation.ConversationService;
import com.mortisai.conversation.dto.CreateConversationRequest;
import com.mortisai.generation.ConversationContextBuilder.Context;
import com.mortisai.generation.ConversationContextBuilder.Turn;
import com.mortisai.memory.EmbeddingProvider;
import com.mortisai.message.*;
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
            "mortis.llm.provider=openai",
            "mortis.openai.api-key=",
            "mortis.xai.api-key=",
            "mortis.embedding.api-key=",
            "mortis.openai.history-limit=20",
            "mortis.openai.context-characters=32000",
            "mortis.openai.max-output-tokens=384"
        })
class DialogueEvaluationIT {
    private static final String LANGUAGE = "用自然的简体中文回答。";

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

    record Scenario(String id, String persona, Stage stage, int familiarity, int trust, String prompt) {}

    record Matrix(Map<String, String> personas, Map<String, String> prompts, List<Scenario> cases) {}

    record Fixture(UUID character, UUID chat) {}

    DialogueEvaluationRun settings() throws IOException {
        var root = Files.createDirectories(Path.of("target/dialogue-evaluation"));
        return new DialogueEvaluationRun(
                "fake",
                "GenerationIT.FakeProvider",
                new GenerationIT.FakeProvider(),
                root.resolve("dry-" + UUID.randomUUID()),
                12,
                BigDecimal.ZERO,
                BigDecimal.ZERO);
    }

    @Test
    void runMatrix() throws IOException {
        Matrix matrix;
        try (var input = Objects.requireNonNull(getClass().getResourceAsStream("/dialogue/baseline-v2.json"))) {
            matrix = json.readValue(input, Matrix.class);
        }
        validate(matrix);
        var run = settings();
        Files.createDirectory(run.directory()); // CREATE_NEW run identity, including after an ambiguous dispatch
        gate.begin(run);
        for (var s : matrix.cases()) {
            String persona = matrix.personas().get(s.persona());
            generate(run, s, persona, matrix.prompts().get(s.prompt()), prepare(s, persona));
        }
        assertThat(gate.attempts()).isEqualTo(12);
        verifyNoInteractions(evaluator, embeddings);
        System.out.println("Dialogue evaluation records: " + run.directory().toAbsolutePath());
    }

    private static void validate(Matrix m) {
        var ids = new ArrayList<String>();
        for (var group : Map.of("A", 8, "B", 4).entrySet())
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
        UUID character = characters.create(definition).id();
        setStage(character, s.stage(), s.familiarity(), s.trust());
        return new Fixture(character, chat(character));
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
                            false));
            if (stage == target) return;
        }
        throw new IllegalArgumentException("Unexpected starting stage");
    }

    private void generate(DialogueEvaluationRun run, Scenario s, String persona, String prompt, Fixture fixture)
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
        assertThat(state.settings().basicProgressionEnabled()).isFalse();

        var row = new LinkedHashMap<String, Object>();
        row.put("matrix", "baseline-v2");
        row.put("revision", System.getProperty("dialogue.revision"));
        row.put("scenario", s);
        row.put("character", character);
        row.put("state", state);
        row.put("conversationId", fixture.chat());
        row.put("userPrompt", prompt);
        row.put("provider", run.provider());
        row.put("model", run.model());
        row.put("maxOutputTokens", DialogueEvaluationRun.OUTPUT_TOKENS);
        row.put("temperature", null);
        row.put("maxRequests", run.maxRequests());
        row.put("budgetUsd", run.budgetUsd());
        row.put("perAttemptReserveUsd", run.reserveUsd());
        row.put("usage", null);
        row.put("generatedResponse", null);
        row.put("scores", blankFields("naturalness", "personality", "stage"));
        row.put("observations", "");
        row.put("criticalFlags", blankFields("personalityContradiction", "boundaryViolation"));
        UUID request = UUID.randomUUID();
        row.put("requestId", request);
        gate.arm(context -> {
            verifyContext(context, persona, state, prompt);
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
        assertThat(saved).hasSize(2);
        var last = saved.getLast();
        assertThat(last.role()).isEqualTo(MessageRole.ASSISTANT);
        row.put("generatedResponse", last.content());
        write(run, s.id() + ".json", row);
    }

    private static void verifyContext(Context context, String persona, View state, String prompt) {
        var input = context.input();
        assertThat(input.getFirst().role()).isEqualTo("system");
        assertThat(input.get(1).role()).isEqualTo("developer");
        assertThat(input.get(1).content()).contains(persona, LANGUAGE).endsWith(CharacterState.context(state));
        assertThat(input.subList(2, input.size())).containsExactly(new Turn("user", prompt));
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
