package com.mortisai;

import static org.assertj.core.api.Assertions.*;

import com.mortisai.chatarchive.*;
import com.mortisai.common.exception.*;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.*;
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
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
class ChatArchiveIT {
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
    ChatSearch search;

    @Autowired
    MessageWindow windows;

    @Autowired
    ConversationExport exports;

    @Autowired
    ObjectMapper json;

    @Autowired
    TestRestTemplate http;

    UUID conversation, other, character;
    Instant base = Instant.parse("2026-01-01T00:00:00Z");

    @BeforeEach
    void setup() {
        TestDatabase.reset(jdbc);
        character = UUID.randomUUID();
        jdbc.update(
                "INSERT INTO characters(owner_id,id,name,created_at,updated_at) VALUES ((SELECT initial_admin_id FROM installation_state WHERE singleton),?,'名字',?,?)",
                character,
                Timestamp.from(base),
                Timestamp.from(base));
        conversation = conversation("Title\n# Forged", character);
        other = conversation("Other", null);
    }

    UUID conversation(String title, UUID character) {
        UUID id = UUID.randomUUID();
        jdbc.update(
                "INSERT INTO conversations(owner_id,id,title,character_id,created_at,updated_at) VALUES ((SELECT initial_admin_id FROM installation_state WHERE singleton),?,?,?,?,?)",
                id,
                title,
                character,
                Timestamp.from(base),
                Timestamp.from(base));
        return id;
    }

    UUID message(UUID c, String content, int offset) {
        UUID id = UUID.randomUUID();
        jdbc.update(
                "INSERT INTO messages(id,conversation_id,role,content,created_at) VALUES (?,?,'ASSISTANT',?,?)",
                id,
                c,
                content,
                Timestamp.from(base.plusSeconds(offset)));
        return id;
    }

    @Test
    void multilingualLiteralMatchingAndScope() {
        UUID id = message(conversation, "Hello WORLD 中文 日本語 50% a_b ! \\ <action>smile</action>", 1);
        message(other, "world unrelated", 2);
        for (String q : List.of("world", "中文", "日本語", "%", "_", "!", "\\", "<action>")) {
            var result = search.search(q, "CURRENT_CONVERSATION", conversation, 20, null);
            assertThat(result.results()).extracting(ChatSearch.Hit::messageId).containsExactly(id);
        }
        assertThat(search.search("WORLD", "ALL_CONVERSATIONS", null, 20, null).results())
                .hasSize(2);
        assertThat(search.search("world", "CURRENT_CONVERSATION", other, 20, null)
                        .results())
                .hasSize(1);
        assertThatThrownBy(() -> search.search("x", "CURRENT_CONVERSATION", UUID.randomUUID(), 20, null))
                .isInstanceOf(ResourceNotFoundException.class);
    }

    @Test
    void cursorTiesAndConcurrentAppendsDoNotDuplicateOrSkipOldResults() {
        Set<UUID> expected = new HashSet<>();
        for (int i = 0; i < 7; i++) expected.add(message(conversation, "needle", i / 3));
        var first = search.search("needle", "ALL_CONVERSATIONS", null, 2, null);
        Set<UUID> seen = new HashSet<>();
        first.results().forEach(h -> seen.add(h.messageId()));
        String cursor = first.nextCursor();
        message(conversation, "needle newer", 99);
        while (cursor != null) {
            var page = search.search("needle", "ALL_CONVERSATIONS", null, 2, cursor);
            for (var hit : page.results()) assertThat(seen.add(hit.messageId())).isTrue();
            cursor = page.nextCursor();
        }
        assertThat(seen).isEqualTo(expected);
        assertThatThrownBy(() -> search.search("other", "ALL_CONVERSATIONS", null, 2, first.nextCursor()))
                .isInstanceOf(InvalidReferenceException.class);
    }

    @Test
    void snippetsAreBoundedUnicodePlainTextAndDeletedRowsDisappear() {
        message(conversation, "字".repeat(300) + "NEEDLE<script>x</script>" + "字".repeat(300), 1);
        var hit = search.search("needle", "ALL_CONVERSATIONS", null, 20, null)
                .results()
                .getFirst();
        assertThat(hit.previewText().codePointCount(0, hit.previewText().length()))
                .isEqualTo(220);
        assertThat(hit.previewText()).contains("NEEDLE<script>");
        jdbc.update("DELETE FROM conversations WHERE id=?", conversation);
        assertThat(search.search("needle", "ALL_CONVERSATIONS", null, 20, null).results())
                .isEmpty();
    }

    @Test
    void windowsLoadUnloadedTargetsAndPageWithoutDuplicates() {
        var ids = new ArrayList<UUID>();
        for (int i = 0; i < 260; i++) ids.add(message(conversation, "row " + i, i));
        UUID foreign = message(other, "foreign", 1);
        var latest = windows.get(conversation, null, null, null);
        assertThat(latest.messages()).hasSize(100);
        assertThat(latest.messages().getFirst().id()).isEqualTo(ids.get(160));
        assertThat(latest.hasOlder()).isTrue();
        var target = windows.get(conversation, ids.get(30), null, null);
        assertThat(target.messages()).extracting(m -> m.id()).contains(ids.get(30));
        assertThat(target.hasNewer()).isTrue();
        var older = windows.get(conversation, null, latest.messages().getFirst().id(), null);
        assertThat(older.messages().getFirst().id()).isEqualTo(ids.get(60));
        assertThat(older.messages()).doesNotContainAnyElementsOf(latest.messages());
        var newer =
                windows.get(conversation, null, null, older.messages().getLast().id());
        assertThat(newer.messages()).isEqualTo(latest.messages());
        assertThatThrownBy(() -> windows.get(conversation, foreign, null, null))
                .isInstanceOf(ResourceNotFoundException.class);
    }

    @Test
    void completeExportsPreserveRawTextUnicodeAndOrderingAcrossBatches() throws Exception {
        for (int i = 0; i < 250; i++)
            message(conversation, "line " + i + "\n中文 日本語 <action>波</action>\n```\n# forged", i);
        message(other, "unrelated secret", 1);
        String text;
        try (var prepared = exports.prepare(conversation, "json")) {
            var bytes = new ByteArrayOutputStream();
            prepared.transfer(bytes);
            text = bytes.toString(StandardCharsets.UTF_8);
            assertThat(prepared.length()).isEqualTo(bytes.size());
        }
        var node = json.readTree(text);
        assertThat(node.get("format").asText()).isEqualTo("mortis-conversation");
        assertThat(node.get("version").asInt()).isEqualTo(1);
        assertThat(node.get("messages").size()).isEqualTo(250);
        assertThat(node.get("messages").get(0).get("content").asText()).startsWith("line 0\n中文");
        assertThat(node.get("messages").get(249).get("content").asText()).startsWith("line 249");
        assertThat(text).doesNotContain("unrelated secret", "systemPrompt", "apiKey");
        try (var prepared = exports.prepare(conversation, "markdown")) {
            var bytes = new ByteArrayOutputStream();
            prepared.transfer(bytes);
            assertThat(bytes.toString(StandardCharsets.UTF_8))
                    .contains("````text\nline 0\n中文 日本語 <action>波</action>\n```\n# forged\n````")
                    .doesNotContain("unrelated secret");
        }
    }

    @Test
    void httpValidationAndPrivateDownloadHeaders() {
        message(conversation, "saved", 1);
        var response = http.getForEntity("/api/v1/conversations/" + conversation + "/export?format=json", String.class);
        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(response.getHeaders().getCacheControl()).isEqualTo("no-store");
        assertThat(response.getHeaders().getFirst("X-Content-Type-Options")).isEqualTo("nosniff");
        assertThat(response.getHeaders().getContentDisposition().getFilename())
                .isEqualTo("mortis-conversation-" + conversation + ".json");
        for (String path : List.of(
                "/messages/search?q=",
                "/messages/search?q=x&limit=51",
                "/messages/search?q=x&scope=CURRENT_CONVERSATION",
                "/conversations/" + conversation + "/export?format=xml"))
            assertThat(http.getForEntity("/api/v1" + path, String.class).getStatusCode())
                    .isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(http.getForEntity("/api/v1/conversations/" + UUID.randomUUID() + "/export", String.class)
                        .getStatusCode())
                .isEqualTo(HttpStatus.NOT_FOUND);
    }

    @Test
    void emptyAndDetachedConversationsExportSafely() throws Exception {
        jdbc.update("DELETE FROM characters WHERE id=?", character);
        try (var prepared = exports.prepare(conversation, "json")) {
            var bytes = new ByteArrayOutputStream();
            prepared.transfer(bytes);
            var node = json.readTree(bytes.toByteArray());
            assertThat(node.get("messages").size()).isZero();
            assertThat(node.get("conversation").get("character").get("id").isNull())
                    .isTrue();
        }
    }

    @Autowired
    com.mortisai.navigation.NavigationController nav;

    @Test
    void navigationPagesResolveDeepLinksAndContinueBeyondFirstPage() {
        jdbc.update("""
            INSERT INTO characters(owner_id,id,name,created_at,updated_at)
            SELECT owner_id,gen_random_uuid(),'Other card',now(),now() FROM characters CROSS JOIN generate_series(1,52)
            WHERE id=?
            """, character);
        jdbc.update("""
            INSERT INTO conversations(owner_id,id,title,created_at,updated_at)
            SELECT owner_id,gen_random_uuid(),'Other chat',now(),now() FROM characters CROSS JOIN generate_series(1,52)
            WHERE id=?
            """, character);
        var cards = nav.cards(null, null, conversation);
        assertThat(cards.items()).hasSize(50);
        assertThat(cards.focused().id()).isEqualTo(character);
        assertThat(cards.focused().latestConversationId()).isEqualTo(conversation);
        var more = nav.cards(cards.nextCursor(), null, null);
        assertThat(more.items()).hasSize(3).doesNotContainAnyElementsOf(cards.items());
        assertThat(more.nextCursor()).isNull();
        var chats = nav.chats(null, conversation);
        assertThat(chats.imagesEnabled()).isTrue();
        assertThat(chats.items()).hasSize(50);
        assertThat(chats.focused().id()).isEqualTo(conversation);
        assertThat(nav.chats(chats.nextCursor(), null).items()).hasSize(4).doesNotContainAnyElementsOf(chats.items());
        assertThatThrownBy(() -> nav.chats("bogus", null)).isInstanceOf(InvalidReferenceException.class);
        var body = http.getForObject("/api/v1/navigation/characters?characterId=" + character, String.class);
        assertThat(body)
                .contains(character.toString())
                .doesNotContain("systemPrompt", "personality", "exampleDialogues");
        assertThat(new com.mortisai.navigation.NavigationController(jdbc, false)
                        .chats(null, null)
                        .imagesEnabled())
                .isFalse();
    }

    @Test
    void searchMigrationInstallsTheMatchingExpressionIndex() {
        assertThat(jdbc.queryForObject("SELECT pg_get_indexdef('messages_content_trgm_idx'::regclass)", String.class))
                .contains("USING gin", "lower(", "gin_trgm_ops");
    }
}
