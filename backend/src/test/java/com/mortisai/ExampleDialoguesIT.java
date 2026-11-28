package com.mortisai;

import static org.assertj.core.api.Assertions.*;

import com.mortisai.character.ExampleDialogue;
import com.mortisai.character.dto.*;
import com.mortisai.conversation.ConversationService;
import com.mortisai.conversation.dto.CreateConversationRequest;
import com.mortisai.generation.GenerationStore;
import com.mortisai.legacyimport.*;
import java.time.Instant;
import java.util.*;
import org.junit.jupiter.api.Test;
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
@org.springframework.context.annotation.Import(AuthTestConfiguration.class)
@TestPropertySource(properties = "mortis.security.cookie-secure=false")
@TestExecutionListeners(
        listeners = AuthenticatedFixture.class,
        mergeMode = TestExecutionListeners.MergeMode.MERGE_WITH_DEFAULTS)
@org.springframework.test.annotation.DirtiesContext(
        classMode = org.springframework.test.annotation.DirtiesContext.ClassMode.AFTER_CLASS)
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
class ExampleDialoguesIT {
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
    TestRestTemplate http;

    @Autowired
    JdbcTemplate jdbc;

    @Autowired
    ConversationService conversations;

    @Autowired
    GenerationStore generations;

    private CharacterRequest request(List<ExampleDialogue> examples) {
        return new CharacterRequest("Examples", "", null, "", "", null, null, null, null, examples);
    }

    @Test
    void crudPersistsOrderPreservesOldClientsAndFeedsGenerationWithoutWritingExampleMessages() {
        var examples = List.of(
                new ExampleDialogue("First sample", "First reply"),
                new ExampleDialogue("Second sample", "Second reply"));
        var created = http.postForEntity("/api/v1/characters", request(examples), CharacterResponse.class);
        assertThat(created.getStatusCode()).isEqualTo(HttpStatus.CREATED);
        var id = created.getBody().id();
        String path = "/api/v1/characters/" + id;
        assertThat(http.getForObject(path, CharacterResponse.class).exampleDialogues())
                .isEqualTo(examples);
        http.put(path, request(null));
        assertThat(http.getForObject(path, CharacterResponse.class).exampleDialogues())
                .isEqualTo(examples);
        http.put(path, request(examples.reversed()));
        assertThat(http.getForObject(path, CharacterResponse.class).exampleDialogues())
                .isEqualTo(examples.reversed());
        assertThat(jdbc.queryForObject(
                        "SELECT example_dialogues->0->>'user' FROM characters WHERE id=?", String.class, id))
                .isEqualTo("Second sample");
        var conversation = conversations.create(new CreateConversationRequest("Real chat", id));
        var requestId = UUID.randomUUID();
        var started = generations.begin(conversation.id(), requestId, "Real user message");
        assertThat(started.context().input().get(2).content()).contains("Second sample", "not current chat history");
        assertThat(jdbc.queryForList(
                        "SELECT content FROM messages WHERE conversation_id=?", String.class, conversation.id()))
                .containsExactly("Real user message");
        generations.fail(conversation.id(), requestId, true);
        http.put(path, request(List.of()));
        assertThat(http.getForObject(path, CharacterResponse.class).exampleDialogues())
                .isEmpty();
        http.delete(path);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM characters WHERE id=?", Integer.class, id))
                .isZero();
        assertThat(conversations.get(conversation.id()).characterId()).isNull();
        assertThat(jdbc.queryForList(
                        "SELECT content FROM messages WHERE conversation_id=?", String.class, conversation.id()))
                .containsExactly("Real user message");
        assertThat(http.postForObject("/api/v1/characters", request(null), CharacterResponse.class)
                        .exampleDialogues())
                .isEmpty();
    }

    @Test
    void httpRejectsInvalidExamplesAndImportsOptionalExamplesWithoutLosingOrder() {
        for (var invalid : List.of(
                List.of(new ExampleDialogue(" ", "a")),
                List.of(new ExampleDialogue("u", "a".repeat(1001))),
                Collections.nCopies(11, new ExampleDialogue("u", "a")),
                Arrays.asList((ExampleDialogue) null))) {
            assertThat(http.postForEntity("/api/v1/characters", request(invalid), String.class)
                            .getStatusCode())
                    .isEqualTo(HttpStatus.BAD_REQUEST);
        }
        var at = Instant.parse("2026-11-13T12:00:00Z");
        var examples = List.of(new ExampleDialogue("Imported sample", "Imported reply"));
        var legacy =
                new LegacySnapshot.LegacyCharacter("old-example-card", "Imported", "", null, "", "", at, at, examples);
        var snapshot = new LegacySnapshot(1, List.of(legacy), List.of(), List.of());
        var receipt = http.postForObject("/api/v1/imports/legacy", snapshot, ImportReceipt.class);
        assertThat(http.getForObject(
                                "/api/v1/characters/"
                                        + receipt.characters().getFirst().id(),
                                CharacterResponse.class)
                        .exampleDialogues())
                .isEqualTo(examples);
        assertThat(http.postForObject("/api/v1/imports/legacy", snapshot, ImportReceipt.class)
                        .replayed())
                .isTrue();
    }
}
