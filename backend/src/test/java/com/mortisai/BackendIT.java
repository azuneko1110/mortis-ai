package com.mortisai;

import static org.assertj.core.api.Assertions.*;

import com.mortisai.character.dto.CharacterRequest;
import com.mortisai.character.dto.CharacterResponse;
import com.mortisai.conversation.dto.ConversationResponse;
import com.mortisai.conversation.dto.CreateConversationRequest;
import com.mortisai.conversation.dto.UpdateConversationRequest;
import com.mortisai.message.MessageRole;
import com.mortisai.message.dto.MessageRequest;
import com.mortisai.message.dto.MessageResponse;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.Arrays;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.stream.IntStream;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.resttestclient.TestRestTemplate;
import org.springframework.boot.resttestclient.autoconfigure.AutoConfigureTestRestTemplate;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;

// Deliberately not disabledWithoutDocker: verify -Pintegration must fail clearly
// when its PostgreSQL precondition is unavailable, rather than silently pass.
@Testcontainers
@AutoConfigureTestRestTemplate
@org.springframework.context.annotation.Import(AuthTestConfiguration.class)
@org.springframework.test.context.TestPropertySource(properties = "mortis.security.cookie-secure=false")
@org.springframework.test.context.TestExecutionListeners(
        listeners = AuthenticatedFixture.class,
        mergeMode = org.springframework.test.context.TestExecutionListeners.MergeMode.MERGE_WITH_DEFAULTS)
@org.springframework.test.annotation.DirtiesContext(
        classMode = org.springframework.test.annotation.DirtiesContext.ClassMode.AFTER_CLASS)
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
class BackendIT {
    @Container
    static final PostgreSQLContainer postgres = new PostgreSQLContainer(
            org.testcontainers.utility.DockerImageName.parse("pgvector/pgvector:0.8.7-pg17-trixie")
                    .asCompatibleSubstituteFor("postgres"));

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry properties) {
        properties.add("spring.datasource.url", postgres::getJdbcUrl);
        properties.add("spring.datasource.username", postgres::getUsername);
        properties.add("spring.datasource.password", postgres::getPassword);
    }

    @Autowired
    TestRestTemplate http;

    @Autowired
    JdbcTemplate jdbc;

    @BeforeEach
    void cleanData() {
        TestDatabase.reset(jdbc);
    }

    @Test
    void staleCharacterEditorCannotOverwriteAnotherEditorsChanges() {
        var original = createCharacter();
        var url = "/api/v1/characters/" + original.id();
        var edit = new HttpEntity<>(java.util.Map.of(
                "name", original.name(), "personality", "New personality", "expectedUpdatedAt", original.updatedAt()));
        var saved = http.exchange(url, HttpMethod.PUT, edit, CharacterResponse.class);
        assertThat(saved.getStatusCode()).isEqualTo(HttpStatus.OK);
        var stale = new HttpEntity<>(java.util.Map.of(
                "name", "Renamed", "personality", original.personality(), "expectedUpdatedAt", original.updatedAt()));
        assertThat(http.exchange(url, HttpMethod.PUT, stale, String.class).getStatusCode())
                .isEqualTo(HttpStatus.CONFLICT);
        assertThat(http.getForObject(url, CharacterResponse.class)).isEqualTo(saved.getBody());
    }

    @Test
    void characterCrudPersistsAndDetachesMultipleConversationsWithoutChangingHistory() {
        var character = createCharacter();
        assertThat(http.getForObject("/api/v1/characters/" + character.id(), CharacterResponse.class))
                .isEqualTo(character);
        var first = createConversation(character.id());
        var second = createConversation(character.id());
        var message = createMessage(first.id(), MessageRole.USER, "Keep original history / 中文");
        var before = getConversation(first.id());
        var renamed = http.exchange(
                "/api/v1/characters/" + character.id(),
                HttpMethod.PUT,
                new HttpEntity<>(new CharacterRequest(" Sol ", "Updated", "leaf", "Kind", "Configuration")),
                CharacterResponse.class);
        assertThat(renamed.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(renamed.getBody().id()).isEqualTo(character.id());
        assertThat(renamed.getBody().createdAt()).isEqualTo(character.createdAt());
        assertThat(renamed.getBody().updatedAt()).isAfterOrEqualTo(character.updatedAt());
        var deleted =
                http.exchange("/api/v1/characters/" + character.id(), HttpMethod.DELETE, HttpEntity.EMPTY, Void.class);
        assertThat(deleted.getStatusCode()).isEqualTo(HttpStatus.NO_CONTENT);
        var detached = getConversation(first.id());
        assertThat(detached.characterId()).isNull();
        assertThat(getConversation(second.id()).characterId()).isNull();
        assertThat(detached.id()).isEqualTo(before.id());
        assertThat(detached.title()).isEqualTo(before.title());
        assertThat(detached.updatedAt()).isEqualTo(before.updatedAt());
        assertThat(detached.createdAt()).isEqualTo(before.createdAt());
        assertThat(http.getForObject(messagesPath(first.id()), MessageResponse[].class))
                .containsExactly(message);
        assertThat(http.getForEntity("/api/v1/characters/" + character.id(), String.class)
                        .getStatusCode())
                .isEqualTo(HttpStatus.NOT_FOUND);
    }

    @Test
    void detachedManualHistoryPreservesRecognizedStructureAndAmbiguousSourceInChronologicalOrder() {
        var character = createCharacter();
        var conversation = createConversation(character.id());
        var structured = createMessage(conversation.id(), MessageRole.ASSISTANT, "[action]Rain.\n[dialogue]Hello.");
        var ambiguous = createMessage(conversation.id(), MessageRole.ASSISTANT, "*emphasis*");
        var user = createMessage(conversation.id(), MessageRole.USER, "[action]literal user text");
        http.delete("/api/v1/characters/" + character.id());
        var list = http.getForObject(messagesPath(conversation.id()), MessageResponse[].class);
        assertThat(list).extracting(MessageResponse::id).containsExactly(structured.id(), ambiguous.id(), user.id());
        assertThat(list[0]).isEqualTo(structured);
        assertThat(list[1].content()).isEqualTo(ambiguous.content());
        assertThat(list[1].presentation().mode()).isEqualTo("generic");
        assertThat(list[1].presentation().segments())
                .containsExactly(new com.mortisai.message.ReplyPresentation.Span(
                        "dialogue", 0, ambiguous.content().length()));
        assertThat(list[2].presentation()).isNull();
    }

    @Test
    void genericConversationRenameKeepsAssociationAndDeletionCascadesMessages() {
        var conversation = createConversation(null);
        assertThat(conversation.characterId()).isNull();
        createMessage(conversation.id(), MessageRole.USER, "Hello");
        createMessage(conversation.id(), MessageRole.ASSISTANT, "Untrusted client demo response");
        var beforeRename = getConversation(conversation.id());
        var renamed = http.exchange(
                        "/api/v1/conversations/" + conversation.id(),
                        HttpMethod.PUT,
                        new HttpEntity<>(new UpdateConversationRequest(" Renamed ")),
                        ConversationResponse.class)
                .getBody();
        assertThat(renamed.title()).isEqualTo("Renamed");
        assertThat(renamed.characterId()).isNull();
        assertThat(renamed.updatedAt()).isEqualTo(beforeRename.updatedAt());
        assertThat(http.exchange(
                                "/api/v1/conversations/" + conversation.id(),
                                HttpMethod.DELETE,
                                HttpEntity.EMPTY,
                                Void.class)
                        .getStatusCode())
                .isEqualTo(HttpStatus.NO_CONTENT);
        assertThat(jdbc.queryForObject(
                        "SELECT count(*) FROM messages WHERE conversation_id = ?", Long.class, conversation.id()))
                .isZero();
        assertThat(http.getForEntity(messagesPath(conversation.id()), String.class)
                        .getStatusCode())
                .isEqualTo(HttpStatus.NOT_FOUND);
    }

    @Test
    void associatedConversationCannotBeReassignedThroughRename() {
        var character = createCharacter();
        var conversation = createConversation(character.id());
        http.put("/api/v1/conversations/" + conversation.id(), new UpdateConversationRequest("Renamed"));
        assertThat(getConversation(conversation.id()).characterId()).isEqualTo(character.id());
        var rejected = http.exchange(
                "/api/v1/conversations/" + conversation.id(),
                HttpMethod.PUT,
                new HttpEntity<>(java.util.Map.of("title", "Injected", "characterId", UUID.randomUUID())),
                String.class);
        assertThat(rejected.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(getConversation(conversation.id()).title()).isEqualTo("Renamed");
    }

    @Test
    void invalidReferencesAreRejectedAndPostgresForeignKeysRemainAuthoritative() {
        var missing = UUID.randomUUID();
        var result = http.postForEntity(
                "/api/v1/conversations", new CreateConversationRequest("Invalid", missing), String.class);
        assertThat(result.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(result.getBody()).contains("invalid_reference");
        assertThat(http.postForEntity(
                                messagesPath(missing), new MessageRequest(MessageRole.USER, "Hello"), String.class)
                        .getStatusCode())
                .isEqualTo(HttpStatus.NOT_FOUND);
        assertThatThrownBy(() -> jdbc.update(
                        "INSERT INTO conversations(owner_id,id, title, character_id, created_at, updated_at) VALUES ((SELECT initial_admin_id FROM installation_state WHERE singleton),?, 'Invalid', ?, now(), now())",
                        UUID.randomUUID(),
                        missing))
                .isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
    }

    @Test
    void appendPersistsBothRolesAndUpdatesParentTimestamp() {
        var conversation = createConversation(null);
        var user = createMessage(conversation.id(), MessageRole.USER, " User content ");
        var reply = createMessage(conversation.id(), MessageRole.ASSISTANT, " Assistant content ");
        var messages = http.getForObject(messagesPath(conversation.id()), MessageResponse[].class);
        assertThat(messages).containsExactly(user, reply);
        assertThat(user.content()).isEqualTo("User content");
        assertThat(reply.createdAt()).isAfter(user.createdAt());
        assertThat(getConversation(conversation.id()).updatedAt()).isEqualTo(reply.createdAt());
    }

    @Test
    void equalTimestampsUseDeterministicUuidTieBreakers() {
        var low = UUID.fromString("00000000-0000-0000-0000-000000000001");
        var high = UUID.fromString("00000000-0000-0000-0000-000000000002");
        var at = Timestamp.from(Instant.parse("2026-11-13T12:00:00Z"));
        for (var id : new UUID[] {low, high}) {
            jdbc.update(
                    "INSERT INTO conversations(owner_id,id, title, created_at, updated_at) VALUES ((SELECT initial_admin_id FROM installation_state WHERE singleton),?, 'Tied', ?, ?)",
                    id,
                    at,
                    at);
        }
        var conversations = http.getForObject("/api/v1/conversations", ConversationResponse[].class);
        assertThat(conversations).extracting(ConversationResponse::id).containsExactly(high, low);
        for (var id : new UUID[] {high, low}) {
            jdbc.update(
                    "INSERT INTO messages(id, conversation_id, role, content, created_at) VALUES (?, ?, 'USER', 'Tied', ?)",
                    id,
                    low,
                    at);
        }
        var messages = http.getForObject(messagesPath(low), MessageResponse[].class);
        assertThat(messages).extracting(MessageResponse::id).containsExactly(low, high);
    }

    @Test
    @Timeout(45)
    void concurrentAppendsDoNotLoseMessagesOrParentTimestamp() throws Exception {
        var conversation = createConversation(null);
        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            var jobs = IntStream.range(0, 6)
                    .mapToObj(index -> (Callable<MessageResponse>)
                            () -> createMessage(conversation.id(), MessageRole.USER, "Concurrent " + index))
                    .toList();
            for (var result : executor.invokeAll(jobs.stream()
                    .map(com.mortisai.security.CurrentUser::callable)
                    .toList())) assertThat(result.get(30, TimeUnit.SECONDS)).isNotNull();
        }
        var messages = http.getForObject(messagesPath(conversation.id()), MessageResponse[].class);
        assertThat(messages).hasSize(6);
        assertThat(Arrays.stream(messages).map(MessageResponse::createdAt).toList())
                .isSorted()
                .doesNotHaveDuplicates();
        assertThat(getConversation(conversation.id()).updatedAt()).isEqualTo(messages[5].createdAt());
    }

    private CharacterResponse createCharacter() {
        var result = http.postForEntity(
                "/api/v1/characters",
                new CharacterRequest("Luna", "Calm", "moon", "Kind", "Never executed"),
                CharacterResponse.class);
        assertThat(result.getStatusCode()).isEqualTo(HttpStatus.CREATED);
        assertThat(result.getHeaders().getLocation()).isNotNull();
        return result.getBody();
    }

    private ConversationResponse createConversation(UUID characterId) {
        var result = http.postForEntity(
                "/api/v1/conversations",
                new CreateConversationRequest("Original title", characterId),
                ConversationResponse.class);
        assertThat(result.getStatusCode()).isEqualTo(HttpStatus.CREATED);
        return result.getBody();
    }

    private MessageResponse createMessage(UUID conversationId, MessageRole role, String content) {
        var result = http.postForEntity(
                messagesPath(conversationId), new MessageRequest(role, content), MessageResponse.class);
        assertThat(result.getStatusCode()).isEqualTo(HttpStatus.CREATED);
        return result.getBody();
    }

    private ConversationResponse getConversation(UUID id) {
        return http.getForObject("/api/v1/conversations/" + id, ConversationResponse.class);
    }

    private String messagesPath(UUID id) {
        return "/api/v1/conversations/" + id + "/messages";
    }
}
