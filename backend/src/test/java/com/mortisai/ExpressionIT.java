package com.mortisai;

import static org.assertj.core.api.Assertions.*;

import com.mortisai.character.*;
import com.mortisai.character.dto.CharacterRequest;
import com.mortisai.conversation.ConversationService;
import com.mortisai.conversation.dto.CreateConversationRequest;
import com.mortisai.generation.GenerationStore;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.*;
import org.testcontainers.junit.jupiter.*;
import org.testcontainers.postgresql.PostgreSQLContainer;

@Testcontainers
@org.springframework.context.annotation.Import(AuthTestConfiguration.class)
@org.springframework.test.context.TestPropertySource(properties = "mortis.security.cookie-secure=false")
@org.springframework.test.context.TestExecutionListeners(
        listeners = AuthenticatedFixture.class,
        mergeMode = org.springframework.test.context.TestExecutionListeners.MergeMode.MERGE_WITH_DEFAULTS)
@org.springframework.test.annotation.DirtiesContext(
        classMode = org.springframework.test.annotation.DirtiesContext.ClassMode.AFTER_CLASS)
@SpringBootTest
class ExpressionIT {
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
    CharacterService characters;

    @Autowired
    ConversationService conversations;

    @Autowired
    GenerationStore generations;

    @Autowired
    JdbcTemplate jdbc;

    @Test
    void settingsPersistAndOmittedUpdatesAndDeletionPreserveHistory() {
        var input = new CharacterRequest("Quiet", "", null, "Reserved", "Brief answers");
        var a = characters.create(input);
        var b = characters.create(input);
        assertThat(a.expressionStyle()).isEqualTo(ExpressionStyle.DIALOGUE);
        assertThat(a.responseLength()).isEqualTo(ResponseLength.MEDIUM);
        assertThat(a.internalMonologueEnabled()).isFalse();
        characters.update(
                a.id(),
                new CharacterRequest(
                        "Quiet",
                        "",
                        null,
                        "Reserved",
                        "Brief answers",
                        null,
                        ExpressionStyle.ROLEPLAY,
                        ResponseLength.DETAILED,
                        true));
        var saved = characters.update(a.id(), input);
        assertThat(saved.expressionStyle()).isEqualTo(ExpressionStyle.ROLEPLAY);
        assertThat(saved.responseLength()).isEqualTo(ResponseLength.DETAILED);
        assertThat(saved.internalMonologueEnabled()).isTrue();
        assertThat(characters.get(b.id()).expressionStyle()).isEqualTo(ExpressionStyle.DIALOGUE);
        assertThat(jdbc.queryForObject(
                        "SELECT internal_monologue_enabled FROM characters WHERE id=?", Boolean.class, a.id()))
                .isTrue();
        assertThatThrownBy(() -> jdbc.update("UPDATE characters SET expression_style='HTML' WHERE id=?", a.id()))
                .isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
        assertThatThrownBy(() -> jdbc.update("UPDATE characters SET response_length='LONG' WHERE id=?", a.id()))
                .isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
        var conv = conversations.create(new CreateConversationRequest("Keep expression", a.id()));
        UUID request = UUID.randomUUID();
        generations.begin(conv.id(), request, "Continue the scene.");
        String raw = "[[mortis-expression:v1]]\n[action]A small smile.[/action][dialogue]Hello.[/dialogue]";
        var assistant = generations.complete(conv.id(), request, raw);
        characters.update(
                a.id(),
                new CharacterRequest(
                        "Quiet",
                        "",
                        null,
                        "Reserved",
                        "Brief answers",
                        null,
                        ExpressionStyle.DIALOGUE,
                        ResponseLength.SHORT,
                        false));
        var replay = generations.begin(conv.id(), request, "Continue the scene.");
        assertThat(replay.assistant()).isEqualTo(assistant);
        assertThat(replay.assistant().content()).isEqualTo(raw);
        assertThat(replay.context()).isNull();
        characters.delete(a.id());
        assertThat(conversations.get(conv.id()).characterId()).isNull();
        assertThat(jdbc.queryForObject("SELECT content FROM messages WHERE id=?", String.class, assistant.id()))
                .isEqualTo(raw);
        assertThat(characters.get(b.id()).internalMonologueEnabled()).isFalse();
    }

    @Test
    void cancelledStructuredTextCannotBecomePersistedAssistantOutput() {
        var c = conversations.create(new CreateConversationRequest("Cancelled", null));
        UUID request = UUID.randomUUID();
        generations.begin(c.id(), request, "Continue");
        generations.fail(c.id(), request, true);
        assertThatThrownBy(() -> generations.complete(c.id(), request, "[[mortis-expression:v1]]\n[action]Partial"))
                .isInstanceOf(com.mortisai.generation.GenerationFailure.class);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM messages WHERE conversation_id=?", Integer.class, c.id()))
                .isEqualTo(1);
    }
}
