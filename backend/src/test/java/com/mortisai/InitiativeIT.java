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
class InitiativeIT {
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
    void persistenceIsolationOldClientCompatibilityAndDeletion() {
        var input = new CharacterRequest("Quiet", "", null, "Reserved", "Brief answers");
        var a = characters.create(input);
        var b = characters.create(input);
        assertThat(a.initiative()).isEqualTo(InitiativeLevel.MEDIUM);
        characters.update(
                a.id(), new CharacterRequest("Quiet", "", null, "Reserved", "Brief answers", InitiativeLevel.HIGH));
        assertThat(characters.update(a.id(), input).initiative()).isEqualTo(InitiativeLevel.HIGH);
        assertThat(characters.get(b.id()).initiative()).isEqualTo(InitiativeLevel.MEDIUM);
        assertThat(jdbc.queryForObject("SELECT initiative FROM characters WHERE id=?", String.class, a.id()))
                .isEqualTo("HIGH");
        assertThatThrownBy(() -> jdbc.update("UPDATE characters SET initiative='INVALID' WHERE id=?", a.id()))
                .isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
        var conv = conversations.create(new CreateConversationRequest("Keep history", a.id()));
        UUID request = UUID.randomUUID();
        generations.begin(conv.id(), request, "Just answer my question.");
        var assistant = generations.complete(conv.id(), request, "A brief answer.");
        characters.update(
                a.id(), new CharacterRequest("Quiet", "", null, "Reserved", "Brief answers", InitiativeLevel.LOW));
        var replay = generations.begin(conv.id(), request, "Just answer my question.");
        assertThat(replay.assistant()).isEqualTo(assistant);
        assertThat(replay.context()).isNull();
        characters.delete(a.id());
        assertThat(conversations.get(conv.id()).characterId()).isNull();
        assertThat(jdbc.queryForObject(
                        "SELECT count(*) FROM messages WHERE conversation_id=?", Integer.class, conv.id()))
                .isEqualTo(2);
        assertThat(characters.get(b.id()).initiative()).isEqualTo(InitiativeLevel.MEDIUM);
    }
}
