package com.mortisai;

import static com.mortisai.lore.Lore.*;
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
class LoreIT {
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
    com.mortisai.lore.LoreService lore;

    @Autowired
    com.mortisai.lore.LoreContextBuilder context;

    @Autowired
    CharacterService characters;

    @Autowired
    ConversationService conversations;

    @Autowired
    GenerationStore generations;

    @Autowired
    JdbcTemplate jdbc;

    Input input(String name, String content, java.util.List<String> keywords, Mode mode, Long version) {
        return new Input(
                name, content, keywords, Category.ORGANIZATION, Canon.ALTERNATE_UNIVERSE, mode, 75, true, version);
    }

    java.util.UUID character() {
        return characters
                .create(new CharacterRequest("Lore persona", "Quiet", null, "Reserved", "Brief"))
                .id();
    }

    @Test
    void crudKeywordsSortingIsolationAndCascadePreserveOtherSystems() {
        var a = character();
        var b = character();
        var entry = lore.create(
                a,
                input(
                        "Band",
                        "An authored band",
                        java.util.List.of("CRYCHIC", " crychic ", "春日影"),
                        Mode.KEYWORD,
                        null));
        assertThat(lore.get(a, entry.id()).keywords()).containsExactly("CRYCHIC", "春日影");
        assertThat(lore.list(b)).isEmpty();
        assertThatThrownBy(() -> lore.get(b, entry.id()))
                .isInstanceOf(com.mortisai.common.exception.ResourceNotFoundException.class);
        assertThatThrownBy(() -> lore.update(b, entry.id(), input("Other", "No", java.util.List.of(), Mode.ALWAYS, 0L)))
                .isInstanceOf(com.mortisai.common.exception.ResourceNotFoundException.class);
        assertThatThrownBy(() -> lore.delete(b, entry.id(), 0))
                .isInstanceOf(com.mortisai.common.exception.ResourceNotFoundException.class);
        var saved =
                lore.update(a, entry.id(), input("Band edited", "Changed", java.util.List.of("春日影"), Mode.KEYWORD, 0L));
        assertThat(saved.version()).isEqualTo(1);
        assertThat(saved.createdAt()).isEqualTo(entry.createdAt());
        assertThat(saved.updatedAt()).isAfter(entry.updatedAt());
        assertThatThrownBy(() -> lore.update(a, entry.id(), input("Stale", "No", java.util.List.of(), Mode.ALWAYS, 0L)))
                .isInstanceOf(com.mortisai.lore.LoreConflict.class);
        assertThatThrownBy(() -> lore.delete(a, entry.id(), 0)).isInstanceOf(com.mortisai.lore.LoreConflict.class);
        lore.delete(a, entry.id(), 1);
        assertThat(context.preview(a, "春日影").included()).isEmpty();
        lore.create(a, input("Keep until deletion", "Background", java.util.List.of(), Mode.ALWAYS, null));
        var conv = conversations.create(new CreateConversationRequest("Keep chat", a));
        var request = java.util.UUID.randomUUID();
        generations.begin(conv.id(), request, "Current");
        generations.complete(conv.id(), request, "Persisted");
        characters.delete(a);
        assertThat(jdbc.queryForObject(
                        "SELECT count(*) FROM character_lore_entries WHERE character_id=?", Integer.class, a))
                .isZero();
        assertThat(conversations.get(conv.id()).characterId()).isNull();
        assertThat(jdbc.queryForObject(
                        "SELECT count(*) FROM messages WHERE conversation_id=?", Integer.class, conv.id()))
                .isEqualTo(2);
        assertThat(characters.get(b)).isNotNull();
    }

    @Test
    void concurrentUpdatesHaveOneWinnerAndVersionCheckedDeletion() {
        var c = character();
        var entry = lore.create(c, input("Band", "Background", java.util.List.of(), Mode.ALWAYS, null));
        try (var executor = java.util.concurrent.Executors.newVirtualThreadPerTaskExecutor()) {
            var results = new java.util.ArrayList<java.util.concurrent.Future<Boolean>>();
            for (int i = 0; i < 4; i++)
                results.add(executor.submit(com.mortisai.security.CurrentUser.callable(() -> {
                    try {
                        lore.update(
                                c, entry.id(), input("Edit", "New background", java.util.List.of(), Mode.ALWAYS, 0L));
                        return true;
                    } catch (com.mortisai.lore.LoreConflict conflict) {
                        return false;
                    }
                })));
            int accepted = 0;
            for (var result : results) if (result.get()) accepted++;
            assertThat(accepted).isEqualTo(1);
        } catch (Exception error) {
            throw new RuntimeException(error);
        }
        assertThat(lore.get(c, entry.id()).version()).isEqualTo(1);
    }

    @Test
    void unavailableLoreTableCannotPoisonGenerationAndCompletedReceiptsNeedNoLoreRead() {
        var c = character();
        var conv = conversations.create(new CreateConversationRequest("Fallback", c));
        var request = java.util.UUID.randomUUID();
        var start = generations.begin(conv.id(), request, "Band");
        jdbc.execute("ALTER TABLE character_lore_entries RENAME TO unavailable_lore");
        try {
            assertThat(context.enrich(c, "Band", start.context(), new com.mortisai.generation.Cancellation()))
                    .isSameAs(start.context());
            generations.complete(conv.id(), request, "Still works");
            assertThat(generations.begin(conv.id(), request, "Band").context()).isNull();
        } finally {
            jdbc.execute("ALTER TABLE unavailable_lore RENAME TO character_lore_entries");
        }
    }

    @Test
    void previewUsesRealStorageAndChecksDisabledPriorityBudgetAndNoMessageWrites() {
        var c = character();
        var low = lore.create(
                c,
                new Input(
                        "Low",
                        "Low fact",
                        java.util.List.of("band"),
                        Category.OTHER,
                        Canon.CANON,
                        Mode.KEYWORD,
                        10,
                        true,
                        null));
        var high = lore.create(
                c,
                new Input(
                        "High",
                        "x".repeat(8000),
                        java.util.List.of(),
                        Category.OTHER,
                        Canon.HEADCANON,
                        Mode.ALWAYS,
                        100,
                        true,
                        null));
        lore.create(
                c,
                new Input(
                        "Disabled",
                        "Private",
                        java.util.List.of(),
                        Category.OTHER,
                        Canon.CANON,
                        Mode.ALWAYS,
                        99,
                        false,
                        null));
        var result = context.preview(c, "Tell me about band");
        assertThat(result.included()).extracting(Activation::id).containsExactly(low.id());
        assertThat(result.excluded()).extracting(Activation::id).containsExactly(high.id());
        assertThat(lore.list(c)).extracting(Entry::priority).containsExactly(100, 99, 10);
        assertThat(jdbc.queryForObject(
                        "SELECT count(*) FROM messages WHERE conversation_id IN (SELECT id FROM conversations WHERE character_id=?)",
                        Integer.class,
                        c))
                .isZero();
    }
}
